import Foundation
import Observation
import os
import PermissionsCore
import PurpleumeRTC

let log = Logger(subsystem: Bundle.main.bundleIdentifier ?? "recipe-camera-mic-permissions-swiftui", category: "call")

/// Joins the room with what the gate allowed and publishes it.
@MainActor
@Observable
final class CallModel {
    private(set) var room: Room?
    private(set) var joining = false
    /// Why joining failed, for the join screen.
    var error: String?
    /// A camera that could not be published after joining, for the call screen.
    private(set) var cameraNotice: String?
    private var watcher: Task<Void, Never>?

    func join(passcode: String, room roomText: String, name: String, gate: Gate) async {
        error = nil
        cameraNotice = nil
        guard gate.canJoin else { return }
        guard let endpoint = TokenClient.configuredEndpoint else {
            error = "TOKEN_SERVER in the build settings is not an http(s) address."
            return
        }
        guard let roomName = RoomName.normalize(roomText) else {
            error = "Room: 3 to 64 lowercase letters, digits or dashes."
            return
        }
        // purpleume:excerpt start
        // The token allows exactly the sources the person allowed (gate.sources).
        let tokens = TokenClient(endpoint: endpoint, passcode: passcode, room: roomName,
                                 name: name.isEmpty ? "iPhone" : name, sources: gate.sources)
        joining = true
        defer { joining = false }
        do {
            let token = try await tokens.fetch()
            let room = try await Room.connect(token: token, options: ConnectOptions(tokenProvider: { try await tokens.fetch() }))
            self.room = room
            watch(room)
            log.info("joined \(room.name, privacy: .public) as \(room.localParticipant.identity, privacy: .public)")
            try await room.localParticipant.publishMicrophone()
            if gate.sources.contains("camera") {
                do {
                    try await room.localParticipant.publishCamera()
                } catch let e as PurpleumeError {
                    // The Simulator and some iPads have no camera: say so and stay in the call.
                    cameraNotice = cameraProblem(code: e.code.rawValue) ?? e.message
                    log.info("camera not published: \(e.code.rawValue, privacy: .public)")
                }
            }
        // purpleume:excerpt end
        } catch let failure as TokenFailure {
            error = failure.message
        } catch let e as PurpleumeError {
            error = "\(e.code.rawValue): \(e.message)"
            await leave()
        } catch {
            self.error = error.localizedDescription
            await leave()
        }
    }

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
                case .disconnected(let reason, _):
                    log.info("disconnected: \(reason.rawValue, privacy: .public)")
                    self?.room = nil
                default:
                    break
                }
            }
        }
    }
}
