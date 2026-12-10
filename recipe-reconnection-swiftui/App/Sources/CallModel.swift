// The call: Room.connect with a tokenProvider and the reconnection policy
// written out, and the reconnect events turned into published state.
import PurpleumeRTC
import ReconnectCore
import SwiftUI

@MainActor
final class CallModel: ObservableObject {
    @Published private(set) var room: Room?
    @Published private(set) var busy = false
    @Published var status = ""
    /// The banner while the SDK retries.
    @Published private(set) var banner: String?
    /// The line after `reconnected`, for a few seconds.
    @Published private(set) var backLine: String?
    /// The end of the last call, shown on the join form.
    @Published private(set) var end: EndScreen?

    private var events: Task<Void, Never>?
    private var last: (passcode: String, room: String, name: String)?

    func join(passcode: String, roomName: String, name: String) async {
        guard room == nil, !busy else { return }
        busy = true
        status = "Connecting..."
        end = nil
        defer { busy = false }
        last = (passcode, roomName, name)
        let tokens = TokenClient(
            server: tokenServer, passcode: passcode,
            room: roomName.trimmingCharacters(in: .whitespaces).lowercased(),
            name: name.trimmingCharacters(in: .whitespaces))
        do {
            // purpleume:excerpt start
            let options = ConnectOptions(
                // The token is valid for two minutes. When the SDK needs one again after
                // that (no resume, a rejected token, a server restart), it calls this.
                tokenProvider: { try await tokens.fetch() },
                // The defaults, written out to show where to tune them.
                reconnect: ReconnectPolicy(maxAttempts: 10, initialDelayMs: 300, maxDelayMs: 5000))
            let room = try await Room.connect(token: try await tokens.fetch(), options: options)
            // purpleume:excerpt end
            self.room = room
            status = ""
            events = Task { [weak self] in
                for await event in room.events { self?.handle(event) }
            }
            await publish(room)
        } catch {
            status = describe(error)
        }
    }

    /// Rejoin with what the last call used: a room object is single-use once disconnected.
    func rejoin() async {
        guard let last else { return }
        await join(passcode: last.passcode, roomName: last.room, name: last.name)
    }

    /// Publishing apart from joining: a drop meanwhile, or the simulator's missing camera,
    /// shows a line instead of ending a call that the SDK can still bring back.
    private func publish(_ room: Room) async {
        do { try await room.localParticipant.publishMicrophone() } catch { status = "Microphone: \(describe(error))" }
        do { try await room.localParticipant.publishCamera() } catch { status = "Camera: \(describe(error))" }
    }

    private func handle(_ event: RoomEvent) {
        switch event {
        // purpleume:excerpt start
        case .reconnecting(let attempt, let delayMs):
            banner = reconnectingText(attempt: attempt, delayMs: delayMs)
            log.info("reconnecting attempt \(attempt) after \(delayMs) ms")
        case .reconnected(let resumed):
            banner = nil
            backLine = reconnectedText(resumed: resumed)
            log.info("reconnected resumed=\(resumed)")
            Task { [weak self] in
                try? await Task.sleep(nanoseconds: 5_000_000_000)
                self?.backLine = nil
            }
        case .disconnected(let reason, let error):
            ended(endScreen(reason: reason.rawValue, errorReason: error?.reason))
        // purpleume:excerpt end
        case .trackSubscribed(let participant, _, let track) where track.kind == .video:
            log.info("video subscribed from \(participant.identity, privacy: .public)")
        default:
            break // new cases are added in minor versions
        }
    }

    func leave() async {
        guard let room else { return }
        await room.disconnect()
        ended(endScreen(reason: "client_initiated"))
    }

    private func ended(_ screen: EndScreen) {
        guard room != nil else { return }
        events?.cancel()
        events = nil
        room = nil
        banner = nil
        backLine = nil
        status = ""
        end = screen
    }
}

func describe(_ error: Error) -> String {
    if let e = error as? PurpleumeError {
        return [e.code.rawValue, e.reason].compactMap { $0 }.joined(separator: " / ") + ": \(e.message)"
    }
    if let e = error as? TokenError { return e.message }
    return error.localizedDescription
}
