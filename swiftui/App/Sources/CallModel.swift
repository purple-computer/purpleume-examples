// The call lives here, not in a view: SwiftUI rebuilds view structs all the
// time, so the room belongs to a reference type the app creates once
// (SwiftUICallApp.swift). Views read the properties below; @Observable
// redraws them when they change.
import AVFoundation
import CallCore
import Foundation
import Observation
import os
import PurpleumeRTC

/// What the app logs: `log stream --predicate 'subsystem == "com.example.purpleume.swiftui"'`.
let callLog = Logger(subsystem: "com.example.purpleume.swiftui", category: "call")

/// One person on screen. `video` is nil while they send no camera.
struct Tile: Identifiable {
    let id: String
    let name: String
    let isLocal: Bool
    let video: Track?
    let videoMuted: Bool
    let audioMuted: Bool
}

@Observable
@MainActor
final class CallModel {
    enum Phase { case idle, joining, inCall }

    private(set) var phase: Phase = .idle
    /// A sentence for the user: why joining failed, why the call ended, a refused mute.
    private(set) var status: String?
    private(set) var tiles: [Tile] = []
    private(set) var micMuted = false
    private(set) var cameraMuted = false
    private(set) var reconnecting = false
    private(set) var roomName = ""

    @ObservationIgnored private let server: TokenServer
    @ObservationIgnored private var room: Room?
    @ObservationIgnored private var events: Task<Void, Never>?
    @ObservationIgnored private var order: [String] = []

    init() {
        let address = Bundle.main.object(forInfoDictionaryKey: "TokenServerURL") as? String ?? ""
        server = TokenServer(base: URL(string: address) ?? URL(string: "http://127.0.0.1:3001")!, http: URLSessionHTTP())
    }

    // purpleume:excerpt start
    /// Signs in, gets a token for `roomName`, joins, then publishes what the user allowed.
    func join(passcode: String, name: String, roomName: String) async {
        guard phase == .idle else { return }
        phase = .joining
        status = nil
        let camera = await AVCaptureDevice.requestAccess(for: .video)
        let microphone = await AVCaptureDevice.requestAccess(for: .audio)
        do {
            try await server.signIn(passcode: passcode, name: name)
            let token = try await server.token(room: roomName)
            var options = ConnectOptions()
            // The SDK asks the server again when it reconnects after the first token expired.
            options.tokenProvider = { [server] in try await server.token(room: roomName) }
            let joined = try await Room.connect(token: token, options: options)
            room = joined
            self.roomName = joined.name
            events = Task { [weak self] in
                for await event in joined.events { self?.handle(event, in: joined) }
            }
            phase = .inCall
            refresh()
            if camera { await publish { try await joined.localParticipant.publishCamera() } }
            if microphone { await publish { try await joined.localParticipant.publishMicrophone() } }
            if !camera || !microphone { status = "Joined without the camera or the microphone you did not allow." }
        } catch let error as TokenServerError {
            reset(status: error.message)
        } catch let error as PurpleumeError {
            await room?.disconnect()
            reset(status: failureMessage(code: error.code.rawValue, message: error.message))
        } catch {
            reset(status: error.localizedDescription)
        }
    }
    // purpleume:excerpt end

    private func publish(_ run: () async throws -> LocalTrackPublication) async {
        do {
            _ = try await run()
        } catch let error as PurpleumeError {
            // The call goes on without this device. On the iOS Simulator the camera
            // throws device_not_found: it has no camera.
            callLog.notice("publish failed: \(error.code.rawValue, privacy: .public)")
            status = failureMessage(code: error.code.rawValue, message: error.message)
        } catch {
            status = error.localizedDescription
        }
        refresh()
    }

    private func handle(_ event: RoomEvent, in r: Room) {
        guard r === room else { return }
        switch event {
        case .trackSubscribed(let participant, _, let track):
            callLog.info("subscribed to \(track.kind.rawValue, privacy: .public) of \(participant.identity, privacy: .public)")
        case .reconnecting:
            reconnecting = true
        case .reconnected:
            reconnecting = false
        case .disconnected(let reason, let error):
            reset(status: endedMessage(reason: reason.rawValue, errorReason: error?.reason))
            return
        default:
            break // new cases are added in minor versions
        }
        refresh()
    }

    /// Rebuilds the tiles and the buttons from the room. Called after every event.
    private func refresh() {
        guard let r = room else { return }
        let me = r.localParticipant
        let myCamera = me.getPublication(.camera)
        let myMic = me.getPublication(.microphone)
        order = arrivalOrder(previous: order, present: r.remoteParticipants.keys)
        let remotes = order.compactMap { r.remoteParticipants[$0] }.map { p in
            let cam = p.getPublication(.camera)
            return Tile(
                id: p.identity,
                name: p.name ?? p.identity,
                isLocal: false,
                video: cam?.track,
                videoMuted: cam?.muted ?? true,
                audioMuted: p.getPublication(.microphone)?.muted ?? true
            )
        }
        let local = Tile(
            id: me.identity, name: "You", isLocal: true, video: myCamera?.track,
            videoMuted: myCamera?.muted ?? true, audioMuted: myMic?.muted ?? true
        )
        tiles = remotes + [local]
        micMuted = local.audioMuted
        cameraMuted = local.videoMuted
    }

    func toggleMicrophone() async { await setMuted(.microphone, !micMuted) }

    func toggleCamera() async { await setMuted(.camera, !cameraMuted) }

    private func setMuted(_ source: TrackSource, _ muted: Bool) async {
        guard let r = room, r.localParticipant.getPublication(source) != nil else { return }
        do {
            // The track stays published and sends nothing while muted.
            try await r.localParticipant.setMuted(source: source, muted: muted)
        } catch let error as PurpleumeError {
            // forbidden: the server muted this track; only the server can lift it.
            status = error.code == .forbidden ? "The server muted your \(source.rawValue)." : failureMessage(code: error.code.rawValue, message: error.message)
        } catch {
            status = error.localizedDescription
        }
        refresh()
    }

    func switchCamera() async {
        do {
            try await room?.localParticipant.switchCamera()
        } catch let error as PurpleumeError {
            status = failureMessage(code: error.code.rawValue, message: error.message)
        } catch {
            status = error.localizedDescription
        }
    }

    /// Leaves the room and goes back to the join screen.
    func leave() async {
        guard let r = room else { return }
        await r.disconnect()
        reset(status: nil)
    }

    private func reset(status: String?) {
        events?.cancel()
        events = nil
        room = nil
        order = []
        tiles = []
        micMuted = false
        cameraMuted = false
        reconnecting = false
        phase = .idle
        self.status = status
    }
}
