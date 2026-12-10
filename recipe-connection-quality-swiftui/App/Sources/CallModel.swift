// The call: joins, publishes the camera and the microphone, and keeps a log of
// everyone's connection quality. The bars themselves read
// `participant.connectionQuality`, which the SDK publishes (@Published).
import PurpleumeRTC
import QualityCore
import SwiftUI

@MainActor
final class CallModel: ObservableObject {
    @Published private(set) var room: Room?
    @Published private(set) var busy = false
    @Published var status = ""
    /// Set while the SDK restores a dropped connection.
    @Published private(set) var reconnectAttempt: Int?
    /// Your quality has been weak for 20 seconds: offer to turn the camera off.
    @Published var suggestCameraOff = false
    @Published private(set) var cameraOn = false
    @Published private(set) var logSize = 0

    private var watch = PoorWatch(after: 20)
    private var qualityLog = QualityLog(capacity: 50)
    private var tasks: [Task<Void, Never>] = []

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
            listen(to: room)
            await publish(room)
        } catch {
            status = describe(error)
        }
    }

    /// Publishing apart from joining: the simulator has no camera, and the call goes on without it.
    private func publish(_ room: Room) async {
        do { try await room.localParticipant.publishMicrophone() } catch { status = "Microphone: \(describe(error))" }
        do {
            try await room.localParticipant.publishCamera()
            cameraOn = true
        } catch {
            status = "Camera: \(describe(error))"
        }
    }

    private func listen(to room: Room) {
        tasks.append(Task { [weak self] in
            for await event in room.events {
                self?.handle(event)
            }
        })
        // Quality events come only on a change: a timer ends the 20 seconds.
        tasks.append(Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 1_000_000_000)
                guard let self else { return }
                if self.watch.check(now: Date()) { self.suggestCameraOff = true }
            }
        })
    }

    private func handle(_ event: RoomEvent) {
        switch event {
        // purpleume:excerpt start
        // One case for everyone: the event says whose quality changed.
        case .connectionQuality(let participant, let quality):
            let q = Quality(rawValue: quality.rawValue) ?? .good
            qualityLog.add(at: Date(), who: participant.identity, quality: q)
            logSize = qualityLog.entries.count
            log.info("quality \(participant.identity, privacy: .public) \(q.rawValue, privacy: .public)")
            // Your own weak spell: after 20 s, offer to turn the camera off.
            if participant.isLocal && watch.update(q, now: Date()) { suggestCameraOff = true }
        // The SDK restores a dropped connection by itself (a Wi-Fi to cellular
        // switch is an ICE restart); show it on your tile.
        case .reconnecting(let attempt, _):
            reconnectAttempt = attempt
        case .reconnected:
            reconnectAttempt = nil
        // purpleume:excerpt end
        case .trackSubscribed(let participant, _, let track) where track.kind == .video:
            log.info("video subscribed from \(participant.identity, privacy: .public)")
        case .disconnected(let reason, _):
            ended("Left the call: \(reason.rawValue)")
        default:
            break // new cases are added in minor versions
        }
    }

    func setCamera(on: Bool) async {
        guard let room else { return }
        suggestCameraOff = false
        do {
            // Off: the microphone stays on and keeps the call going.
            if on {
                try await room.localParticipant.publishCamera()
            } else {
                try await room.localParticipant.unpublish(source: .camera)
            }
            cameraOn = on
        } catch {
            status = "Camera: \(describe(error))"
        }
    }

    /// The quality changes so far, for a support ticket.
    func qualityReport() -> String { qualityLog.report(room: room?.name ?? "") }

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
        reconnectAttempt = nil
        suggestCameraOff = false
        cameraOn = false
        watch = PoorWatch(after: 20)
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
