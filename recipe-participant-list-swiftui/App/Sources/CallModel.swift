// The call: joins, and rebuilds the rows of the participant list from the
// room after every event, on the main actor.
import PurpleumeRTC
import RosterCore
import SwiftUI

@MainActor
final class CallModel: ObservableObject {
    @Published private(set) var room: Room?
    @Published private(set) var busy = false
    @Published var status = ""
    @Published private(set) var members: [Member] = []
    /// Who left and why, newest first.
    @Published private(set) var leaves: [String] = []
    @Published private(set) var reconnecting = false
    @Published private(set) var micMuted = false

    private var events: Task<Void, Never>?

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
            let room = try await Room.connect(
                token: try await tokens.fetch(),
                options: ConnectOptions(tokenProvider: { try await tokens.fetch() }))
            self.room = room
            status = ""
            // Room.connect returns with remoteParticipants already filled;
            // participantJoined comes only for people who join later.
            sync(room)
            events = Task { [weak self] in
                for await event in room.events { self?.handle(event, room) }
            }
            await publish(room)
        } catch {
            status = describe(error)
        }
    }

    /// Publishing apart from joining: the simulator has no camera, and the call goes on without it.
    private func publish(_ room: Room) async {
        do { try await room.localParticipant.publishMicrophone() } catch { status = "Microphone: \(describe(error))" }
        do { try await room.localParticipant.publishCamera() } catch { status = "Camera: \(describe(error))" }
        sync(room)
    }

    // purpleume:excerpt start
    private func handle(_ event: RoomEvent, _ room: Room) {
        switch event {
        case .participantLeft(let participant, let reason):
            leaves.insert(leftLine(name: participant.name ?? participant.identity, reason: reason), at: 0)
        case .reconnecting:
            reconnecting = true
        case .reconnected:
            reconnecting = false
            // The SDK has caught up with the room: who is gone left while we were away.
            let before = members
            sync(room)
            for m in droppedFrom(previous: before, current: members) { leaves.insert(leftLine(name: m.name, reason: nil), at: 0) }
            return
        case .trackSubscribed(let participant, _, let track) where track.kind == .video:
            log.info("video subscribed from \(participant.identity, privacy: .public)")
        case .disconnected(let reason, _):
            return ended("Left the call: \(reason.rawValue)")
        default:
            break
        }
        // One sync after every event: joins, leaves, mutes, quality.
        sync(room)
    }

    /// The rows from the room's state: you first, everyone else in their place.
    private func sync(_ room: Room) {
        let me = room.localParticipant
        var current = [Member(
            identity: me.identity, name: me.name ?? "You", isLocal: true,
            microphone: mediaOf(published: me.getPublication(.microphone) != nil, muted: me.getPublication(.microphone)?.muted ?? false),
            camera: mediaOf(published: me.getPublication(.camera) != nil, muted: me.getPublication(.camera)?.muted ?? false),
            quality: me.connectionQuality.rawValue)]
        for p in room.remoteParticipants.values {
            current.append(Member(
                identity: p.identity, name: p.name ?? p.identity, isLocal: false,
                microphone: mediaOf(published: p.getPublication(.microphone) != nil, muted: p.getPublication(.microphone)?.muted ?? false),
                camera: mediaOf(published: p.getPublication(.camera) != nil, muted: p.getPublication(.camera)?.muted ?? false),
                quality: p.connectionQuality.rawValue))
        }
        let next = orderRoster(previous: members, current: current)
        if next != members {
            members = next
            log.info("list \(next.map(\.name).joined(separator: ", "), privacy: .public)")
        }
    }
    // purpleume:excerpt end

    /// Mute keeps the track published, so the others see "muted", not "off".
    func toggleMicrophone() async {
        guard let room else { return }
        do {
            try await room.localParticipant.setMuted(source: .microphone, muted: !micMuted)
            micMuted.toggle()
        } catch {
            status = "Microphone: \(describe(error))"
        }
        sync(room)
    }

    func leave() async {
        guard let room else { return }
        await room.disconnect()
        ended("You left the call")
    }

    private func ended(_ text: String) {
        guard room != nil else { return }
        events?.cancel()
        events = nil
        room = nil
        members = []
        leaves = []
        reconnecting = false
        micMuted = false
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
