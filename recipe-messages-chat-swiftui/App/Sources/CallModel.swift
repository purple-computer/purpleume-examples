// The call with a chat: joins with messages on, reads `room.messages` on the
// chat topic into a list of lines, and sends with `room.sendMessage`.
import ChatCore
import PurpleumeRTC
import SwiftUI

@MainActor
final class CallModel: ObservableObject {
    @Published private(set) var room: Room?
    @Published private(set) var busy = false
    @Published var status = ""
    @Published private(set) var lines: [ChatLine] = []

    private var tasks: [Task<Void, Never>] = []
    private var nextId = 0

    func join(passcode: String, roomName: String, name: String) async {
        guard room == nil, !busy else { return }
        busy = true
        status = "Connecting..."
        defer { busy = false }
        let tokens = TokenClient(
            server: tokenServer, passcode: passcode,
            room: roomName.trimmingCharacters(in: .whitespaces).lowercased(),
            name: name.trimmingCharacters(in: .whitespaces))
        do {
            // purpleume:excerpt start
            // messages: true opens a second connection for messages next to the call.
            let room = try await Room.connect(
                token: try await tokens.fetch(),
                options: ConnectOptions(tokenProvider: { try await tokens.fetch() }, messages: true))
            // purpleume:excerpt end
            self.room = room
            status = ""
            listen(to: room)
            await publish(room)
        } catch {
            status = describe(error)
        }
    }

    /// Publishing apart from joining: the simulator has no camera, and the call goes on without it.
    private func publish(_ room: Room) async {
        do { try await room.localParticipant.publishMicrophone() } catch { status = "Microphone: \(describe(error))" }
        do { try await room.localParticipant.publishCamera() } catch { status = "Camera: \(describe(error))" }
    }

    private func listen(to room: Room) {
        // purpleume:excerpt start
        // Messages are a stream of their own, apart from room.events.
        tasks.append(Task { [weak self] in
            for await message in room.messages where message.topic == chatTopic {
                guard let self else { return }
                // from == nil: your server sent it through the REST API.
                let from = message.from == nil ? "Server" : (message.participant?.name ?? message.from?.identity ?? "?")
                self.add(ChatLine(id: self.newId(), from: from, text: message.payload, at: message.sentAt, mine: false, status: .received))
                log.info("message from \(message.from?.identity ?? "server", privacy: .public)")
            }
        })
        // purpleume:excerpt end
        tasks.append(Task { [weak self] in
            for await event in room.events {
                guard let self else { return }
                switch event {
                case .trackSubscribed(let participant, _, let track) where track.kind == .video:
                    log.info("video subscribed from \(participant.identity, privacy: .public)")
                case .disconnected(let reason, _):
                    self.ended("Left the call: \(reason.rawValue)")
                default:
                    break // new cases are added in minor versions
                }
            }
        })
    }

    // purpleume:excerpt start
    /// Adds the line as sending, then sent or not sent. Your own lines do not come back through room.messages.
    func send(_ text: String) async {
        guard let room, draftError(text) == nil else { return }
        let id = newId()
        add(ChatLine(id: id, from: "You", text: text, at: Date(), mine: true, status: .sending))
        do {
            let sent = try await room.sendMessage(text, topic: chatTopic)
            lines = markLine(lines, id: id, .sent)
            log.info("message sent to \(sent.recipients) participants")
        } catch {
            lines = markLine(lines, id: id, .failed)
            status = describe(error)
        }
    }
    // purpleume:excerpt end

    private func add(_ line: ChatLine) { lines = appendLine(lines, line) }

    private func newId() -> Int {
        nextId += 1
        return nextId
    }

    func leave() async {
        guard let room else { return }
        await room.disconnect()
        ended("You left the call")
    }

    private func ended(_ text: String) {
        guard room != nil else { return }
        tasks.forEach { $0.cancel() }
        tasks = []
        room = nil
        lines = []
        status = text
    }
}

func describe(_ error: Error) -> String {
    if let e = error as? PurpleumeError {
        return [e.code.rawValue, e.reason].compactMap { $0 }.joined(separator: " / ") + ": \(e.message)"
    }
    if let e = error as? TokenError { return e.message }
    return error.localizedDescription
}
