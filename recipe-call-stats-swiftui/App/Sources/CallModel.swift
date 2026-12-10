// The call: joins, publishes the camera and the microphone, and takes one
// `room.stats()` sample when the stats sheet asks for it.
import PurpleumeRTC
import StatsCore
import SwiftUI

@MainActor
final class CallModel: ObservableObject {
    @Published private(set) var room: Room?
    @Published private(set) var busy = false
    @Published var status = ""
    @Published private(set) var history = StatsHistory(capacity: 30)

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
            // tokenProvider: the SDK asks for a fresh token when it reconnects.
            let room = try await Room.connect(
                token: try await tokens.fetch(),
                options: ConnectOptions(tokenProvider: { try await tokens.fetch() }))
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

    /// Publishing apart from joining: the simulator has no camera, and the call goes on without it.
    private func publish(_ room: Room) async {
        do { try await room.localParticipant.publishMicrophone() } catch { status = "Microphone: \(describe(error))" }
        do { try await room.localParticipant.publishCamera() } catch { status = "Camera: \(describe(error))" }
    }

    // purpleume:excerpt start
    /// One sample. The stats sheet calls this every two seconds from its `.task`,
    /// which SwiftUI cancels when the sheet closes.
    func sample() async {
        // stats() needs a connected room: skip while reconnecting, keep the last values.
        guard let room, room.state == .connected else { return }
        do {
            let s = try await room.stats()
            history.add(StatsPoint(
                rttMs: s.rttMs, packetLoss: s.packetLoss,
                bitrateUp: s.bitrateUp, bitrateDown: s.bitrateDown,
                connectionType: s.connectionType?.rawValue, timestamp: s.timestamp))
            log.info("stats rtt=\(formatRtt(s.rttMs), privacy: .public) loss=\(formatLoss(s.packetLoss), privacy: .public) up=\(formatKbps(s.bitrateUp), privacy: .public) down=\(formatKbps(s.bitrateDown), privacy: .public)")
        } catch {
            // The room left `connected` between the check and the call; the next tick tries again.
        }
    }
    // purpleume:excerpt end

    private func handle(_ event: RoomEvent) {
        switch event {
        case .reconnected:
            // Rates from before the reconnect would mislead.
            history.clear()
        case .trackSubscribed(let participant, _, let track) where track.kind == .video:
            log.info("video subscribed from \(participant.identity, privacy: .public)")
        case .disconnected(let reason, _):
            ended("Left the call: \(reason.rawValue)")
        default:
            break // new cases are added in minor versions
        }
    }

    /// JSON for a support ticket: the room, the node, your quality and the last minute of samples.
    func diagnostics() -> String {
        guard let room else { return "" }
        return diagnosticsReport(
            room: room.name, roomSid: room.sid,
            via: room.connectionInfo.via.rawValue, url: room.connectionInfo.url.absoluteString,
            quality: room.localParticipant.connectionQuality.rawValue, points: history.points)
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
        history.clear()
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
