import Foundation
import MuteUnmuteCore
import Observation
import os
import PurpleumeRTC

let log = Logger(subsystem: Bundle.main.bundleIdentifier ?? "recipe-mute-unmute-swiftui", category: "call")

/// A tile for the screen: the Core's state plus the video track to draw.
struct CallTile: Identifiable {
    let state: TileState
    let video: Track?
    var id: String { state.identity }
}

@MainActor
@Observable
final class CallModel {
    private(set) var room: Room?
    private(set) var joining = false
    private(set) var isHost = false
    var error: String?
    /// A mute that failed, or the host's request that failed.
    private(set) var notice: String?

    // Rebuilt from the SDK after every room event (refresh()).
    private(set) var tiles: [CallTile] = []
    private(set) var microphone = buttonState(.microphone, mutedByPublisher: false, mutedByServer: false)
    /// nil while no camera is published (the Simulator has none).
    private(set) var camera: ButtonState?
    private(set) var hostMuted: String?

    private var tokens: TokenClient?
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
        self.tokens = tokens
        joining = true
        defer { joining = false }
        do {
            let token = try await tokens.fetch()
            isHost = await tokens.isHost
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
            refresh()
        } catch let failure as TokenFailure {
            error = failure.message
        } catch {
            self.error = (error as? PurpleumeError).map { "\($0.code.rawValue): \($0.message)" } ?? error.localizedDescription
            await leave()
        }
    }

    // purpleume:excerpt start
    /// Your own button. A muted track stays published and sends nothing.
    func toggle(_ source: Source) async {
        guard let room, let publication = room.localParticipant.getPublication(source == .camera ? .camera : .microphone) else { return }
        notice = nil
        do {
            try await room.localParticipant.setMuted(publication, muted: !publication.mutedByPublisher)
        } catch let e as PurpleumeError {
            // forbidden: the host holds a mute on it, and nothing changed.
            notice = muteProblem(code: e.code.rawValue, source: source)
        } catch {}
        refresh()
    }

    /// Host only: mute or allow someone else's microphone or camera.
    func hostMute(_ identity: String, _ source: Source, muted: Bool) async {
        notice = nil
        do {
            try await tokens?.mute(identity, source, muted: muted)
            log.info("asked to \(muted ? "mute" : "unmute", privacy: .public) \(source.rawValue, privacy: .public) of \(identity, privacy: .public)")
        } catch let failure as TokenFailure {
            notice = failure.message
        } catch {}
    }
    // purpleume:excerpt end

    func leave() async {
        watcher?.cancel()
        watcher = nil
        let room = self.room
        self.room = nil
        tiles = []
        await room?.disconnect()
    }

    private func watch(_ room: Room) {
        watcher = Task { [weak self] in
            for await event in room.events {
                switch event {
                case .trackSubscribed(let participant, _, let track):
                    log.info("subscribed \(track.kind.rawValue, privacy: .public) from \(participant.identity, privacy: .public)")
                case .trackMuted(let participant, let publication, let muted):
                    log.info("\(participant.identity, privacy: .public) \(publication.source.rawValue, privacy: .public) muted=\(muted)")
                case .disconnected(let reason, _):
                    log.info("disconnected: \(reason.rawValue, privacy: .public)")
                    self?.room = nil
                default:
                    break
                }
                self?.refresh()
            }
        }
    }

    /// Reads the SDK's participants and publications into plain values.
    private func refresh() {
        guard let room else { return }
        let local = room.localParticipant
        let mic = local.getPublication(.microphone)
        let cam = local.getPublication(.camera)
        microphone = buttonState(.microphone, mutedByPublisher: mic?.mutedByPublisher ?? false, mutedByServer: mic?.mutedByServer ?? false)
        camera = cam.map { buttonState(.camera, mutedByPublisher: $0.mutedByPublisher, mutedByServer: $0.mutedByServer) }
        hostMuted = hostNotice(microphoneByServer: mic?.mutedByServer ?? false, cameraByServer: cam?.mutedByServer ?? false)

        var videos: [String: Track] = [:]
        var people = [TileInput(identity: local.identity, name: local.name, isLocal: true, microphoneMuted: mic?.muted, cameraMuted: cam?.muted)]
        if let track = cam?.track { videos[local.identity] = track }
        for p in room.remoteParticipants.values {
            let m = p.getPublication(.microphone)
            let c = p.getPublication(.camera)
            people.append(TileInput(identity: p.identity, name: p.name, microphoneMuted: m?.muted, cameraMuted: c?.muted))
            if let track = c?.track { videos[p.identity] = track }
        }
        tiles = MuteUnmuteCore.tiles(people).map { CallTile(state: $0, video: $0.showsVideo ? videos[$0.identity] : nil) }
    }
}
