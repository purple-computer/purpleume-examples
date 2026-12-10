import DeviceSwitchCore
import Foundation
import Observation
import os
import PurpleumeRTC

let log = Logger(subsystem: Bundle.main.bundleIdentifier ?? "recipe-device-switch-swiftui", category: "call")

/// Joins, publishes the camera and microphone, and does the two switches.
@MainActor
@Observable
final class CallModel {
    private(set) var room: Room?
    private(set) var joining = false
    var error: String?
    /// The last switch that failed, for the call screen.
    private(set) var notice: String?
    private var watcher: Task<Void, Never>?

    func join(passcode: String, room roomText: String, name: String) async {
        error = nil
        guard let endpoint = TokenClient.configuredEndpoint else {
            error = "TOKEN_SERVER in the build settings is not an http(s) address."
            return
        }
        guard let roomName = RoomName.normalize(roomText) else {
            error = "Room: 3 to 64 lowercase letters, digits or dashes."
            return
        }
        let tokens = TokenClient(endpoint: endpoint, passcode: passcode, room: roomName, name: name.isEmpty ? "iPhone" : name)
        joining = true
        defer { joining = false }
        do {
            let token = try await tokens.fetch()
            // The SDK sets up AVAudioSession (playAndRecord, videoChat, Bluetooth allowed) and drives room.audio.
            let room = try await Room.connect(token: token, options: ConnectOptions(tokenProvider: { try await tokens.fetch() }))
            self.room = room
            watch(room)
            log.info("joined \(room.name, privacy: .public) as \(room.localParticipant.identity, privacy: .public)")
            try await room.localParticipant.publishMicrophone()
            do {
                try await room.localParticipant.publishCamera(CameraOptions(position: .front))
            } catch let e as PurpleumeError {
                notice = e.code == .deviceNotFound ? "No camera found on this device." : e.message
            }
        } catch let failure as TokenFailure {
            error = failure.message
        } catch {
            self.error = (error as? PurpleumeError).map { "\($0.code.rawValue): \($0.message)" } ?? error.localizedDescription
            await leave()
        }
    }

    // purpleume:excerpt start
    /// Front to back and back: the same publication and the same track sid,
    /// so the others keep the same tile.
    func switchCamera() async {
        notice = nil
        do {
            try await room?.localParticipant.switchCamera()
            log.info("camera now \(String(describing: self.room?.localParticipant.cameraPosition), privacy: .public)")
        } catch let e as PurpleumeError {
            notice = switchProblem(code: e.code.rawValue, camera: true)
        } catch {}
    }

    /// Moves call audio. The SDK does the AVAudioSession work: an output
    /// override for the speaker, the preferred input for Bluetooth.
    func setOutput(_ output: Output) {
        notice = nil
        guard let audio = room?.audio else { return }
        do {
            try audio.setOutput(Self.sdkOutput(output))
        } catch let e as PurpleumeError {
            notice = switchProblem(code: e.code.rawValue, camera: false)
        } catch {}
    }
    // purpleume:excerpt end

    func leave() async {
        watcher?.cancel()
        watcher = nil
        let room = self.room
        self.room = nil
        await room?.disconnect()
    }

    private func watch(_ room: Room) {
        watcher = Task { [weak self] in
            for await event in room.events {
                switch event {
                case .trackSubscribed(let participant, _, let track):
                    log.info("subscribed \(track.kind.rawValue, privacy: .public) from \(participant.identity, privacy: .public)")
                case .audioRouteChanged(let route):
                    // AirPods connected or taken out, a cable plugged in: the SDK follows by itself.
                    log.info("audio route: \(routeLabel(Self.route(route)), privacy: .public)")
                case .disconnected(let reason, _):
                    log.info("disconnected: \(reason.rawValue, privacy: .public)")
                    self?.room = nil
                default:
                    break
                }
            }
        }
    }

    // The SDK's types to the Core's, and back.
    static func route(_ route: AudioRoute) -> Route {
        switch route {
        case .speaker: return .speaker
        case .receiver: return .receiver
        case .headphones: return .headphones
        case .bluetooth: return .bluetooth
        case .other(let port): return .other(port)
        }
    }

    static func outputs(_ outputs: [AudioOutput]) -> [Output] {
        outputs.map { output in
            switch output {
            case .automatic: return .automatic
            case .speaker: return .speaker
            case .receiver: return .receiver
            case .bluetooth: return .bluetooth
            }
        }
    }

    static func sdkOutput(_ output: Output) -> AudioOutput {
        switch output {
        case .automatic: return .automatic
        case .speaker: return .speaker
        case .receiver: return .receiver
        case .bluetooth: return .bluetooth
        }
    }

    static func lens(_ position: CameraPosition?) -> Lens? {
        switch position {
        case .front: return .front
        case .back: return .back
        case nil: return nil
        }
    }
}
