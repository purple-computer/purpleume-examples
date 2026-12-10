import Foundation
import Observation
import os
import PurpleumeRTC
import ScreenShareCore

let log = Logger(subsystem: Bundle.main.bundleIdentifier ?? "recipe-screen-share-ios-in-app", category: "call")

/// Joins with camera and microphone, and shares this app's screen on demand.
@MainActor
@Observable
final class CallModel {
    private(set) var room: Room?
    private(set) var joining = false
    var error: String?
    private(set) var share = ShareState.idle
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
            let room = try await Room.connect(token: token, options: ConnectOptions(tokenProvider: { try await tokens.fetch() }))
            self.room = room
            watch(room)
            log.info("joined \(room.name, privacy: .public) as \(room.localParticipant.identity, privacy: .public)")
            try await room.localParticipant.publishMicrophone()
            do {
                try await room.localParticipant.publishCamera()
            } catch let e as PurpleumeError where e.code == .deviceNotFound {
                notice = "No camera found on this device." // the Simulator
            }
            if UserDefaults.standard.bool(forKey: "autoShare") { await toggleShare() }
        } catch let failure as TokenFailure {
            error = failure.message
        } catch {
            self.error = (error as? PurpleumeError).map { "\($0.code.rawValue): \($0.message)" } ?? error.localizedDescription
            await leave()
        }
    }

    // purpleume:excerpt start
    /// ReplayKit in-app capture through the SDK: iOS asks the first time,
    /// then only this app's own screens are sent, while it is in front.
    func toggleShare() async {
        guard let local = room?.localParticipant else { return }
        notice = nil
        switch share {
        case .idle:
            share = next(share, .tapShare)
            do {
                try await local.publishScreen(ScreenOptions(frameRate: 15))
                share = next(share, .started)
                log.info("sharing the screen")
            } catch let e as PurpleumeError {
                share = next(share, .failed(e.code.rawValue))
                notice = shareProblem(code: e.code.rawValue)
                log.info("screen share failed: \(e.code.rawValue, privacy: .public)")
            } catch {}
        case .sharing:
            share = next(share, .tapStop)
            do {
                // Stops the capture; trackUnpublished below turns the button back.
                try await local.unpublish(source: .screen)
            } catch let e as PurpleumeError {
                share = next(share, .failed(e.code.rawValue))
            } catch {}
        case .starting, .stopping:
            break
        }
    }
    // purpleume:excerpt end

    func leave() async {
        watcher?.cancel()
        watcher = nil
        share = .idle
        let room = self.room
        self.room = nil
        await room?.disconnect()
    }

    private func watch(_ room: Room) {
        watcher = Task { [weak self] in
            for await event in room.events {
                switch event {
                case .trackSubscribed(let participant, let publication, let track):
                    log.info("subscribed \(track.kind.rawValue, privacy: .public) \(publication.source.rawValue, privacy: .public) from \(participant.identity, privacy: .public)")
                case .trackUnpublished(let participant, let publication) where participant.isLocal && publication.source == .screen:
                    // After Stop, or when iOS ended the capture (status bar, Control Center, a call).
                    self?.share = next(self?.share ?? .idle, .unpublished)
                    log.info("screen share ended")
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
