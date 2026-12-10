import AudioSessionCore
import Foundation
import Observation
import os
import PurpleumeRTC

let log = Logger(subsystem: Bundle.main.bundleIdentifier ?? "recipe-ios-audio-session", category: "call")

@MainActor
@Observable
final class CallModel {
    private(set) var room: Room?
    private(set) var joining = false
    var error: String?
    private(set) var notice: String?
    private var watcher: Task<Void, Never>?
    private var session: AudioSessionManager?
    private var style = CallStyle.video

    func join(passcode: String, room roomText: String, name: String, style: CallStyle, session: AudioSessionManager) async {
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
        // purpleume:excerpt start
        // The app's session first, then the room, which leaves it alone.
        self.session = session
        self.style = style
        session.start(style)
        do {
            let token = try await tokens.fetch()
            let options = ConnectOptions(
                tokenProvider: { try await tokens.fetch() },
                audio: AudioOptions(manageSession: false))
            let room = try await Room.connect(token: token, options: options)
            self.room = room
            watch(room)
            log.info("joined \(room.name, privacy: .public) as \(room.localParticipant.identity, privacy: .public)")
            try await room.localParticipant.publishMicrophone()
            do {
                try await room.localParticipant.publishCamera()
            } catch let e as PurpleumeError where e.code == .deviceNotFound {
                notice = "No camera found on this device." // the Simulator
            }
            // WebRTC's audio unit applies its own category options when the
            // microphone starts (defaultToSpeaker and A2DP are dropped), even with
            // manageSession: false. Set the app's plan again once it runs.
            log.info("session after publishing: \(session.describe(), privacy: .public)")
            session.start(style)
        // purpleume:excerpt end
        } catch let failure as TokenFailure {
            error = failure.message
            session.stop()
        } catch {
            self.error = (error as? PurpleumeError).map { "\($0.code.rawValue): \($0.message)" } ?? error.localizedDescription
            await leave(session: session)
        }
    }

    func leave(session: AudioSessionManager) async {
        watcher?.cancel()
        watcher = nil
        let room = self.room
        self.room = nil
        await room?.disconnect()
        // After the room has stopped its audio, deactivate the session.
        session.stop()
    }

    private func watch(_ room: Room) {
        watcher = Task { [weak self] in
            for await event in room.events {
                switch event {
                case .trackSubscribed(let participant, _, let track):
                    log.info("subscribed \(track.kind.rawValue, privacy: .public) from \(participant.identity, privacy: .public)")
                case .reconnected:
                    // A rejoin can restart the audio unit: set the plan again.
                    if let self, let session = self.session { session.start(self.style) }
                case .disconnected(let reason, _):
                    log.info("disconnected: \(reason.rawValue, privacy: .public)")
                    self?.room = nil
                    self?.session?.stop()
                default:
                    break
                }
            }
        }
    }
}
