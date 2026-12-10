// The meeting. The room lives in this @Observable model, which the app
// creates once per meeting (GroupCallApp.swift), not in a view: SwiftUI
// rebuilds view structs all the time. After every event the model rebuilds
// its tiles from the room; the views only read them.
import AVFoundation
import Foundation
import MeetingCore
import Observation
import os
import PurpleumeRTC

/// What the app logs: `log stream --predicate 'subsystem == "com.example.purpleume.group-video-call-swiftui"'`.
let meetingLog = Logger(subsystem: "com.example.purpleume.group-video-call-swiftui", category: "meeting")

/// One tile: a person's camera, or their screen share.
struct Tile: Identifiable {
    let id: String
    let name: String
    let kind: TileKind
    let isLocal: Bool
    /// nil while the camera is off or the track has not arrived yet.
    let track: Track?
    let micMuted: Bool
}

@Observable
@MainActor
final class MeetingModel {
    let attendee: Attendee
    private(set) var status = "Connecting..."
    private(set) var connected = false
    private(set) var ended = false
    private(set) var reconnecting = false
    private(set) var tiles: [Tile] = []
    private(set) var spotlight: String?
    private(set) var micMuted = false
    private(set) var cameraOff = false
    private(set) var sharing = false

    @ObservationIgnored private let api: MeetingAPI
    @ObservationIgnored private var room: Room?
    @ObservationIgnored private var events: Task<Void, Never>?
    @ObservationIgnored private var order: [String] = []

    init(api: MeetingAPI, attendee: Attendee) {
        self.api = api
        self.attendee = attendee
    }

    // purpleume:excerpt start
    /// Joins the meeting's room, then publishes the camera and the microphone the user allowed.
    func join() async {
        let camera = await AVCaptureDevice.requestAccess(for: .video)
        let microphone = await AVCaptureDevice.requestAccess(for: .audio)
        let joined: Room
        do {
            // The server checks the session and decides the room and the identity.
            var options = ConnectOptions()
            // The SDK fetches a fresh token the same way when it reconnects.
            options.tokenProvider = { [api, attendee] in try await api.token(attendee) }
            joined = try await Room.connect(token: try await api.token(attendee), options: options)
        } catch {
            status = describe(error)
            ended = true
            return
        }
        room = joined
        events = Task { [weak self] in
            for await event in joined.events { self?.handle(event, in: joined) }
        }
        connected = true
        status = ""
        // Without a camera (the iOS Simulator has none) you stay in the meeting with your voice.
        if camera { await publish { try await joined.localParticipant.publishCamera() } }
        if microphone { await publish { try await joined.localParticipant.publishMicrophone() } }
        if !camera || !microphone { status = "Allow the camera and the microphone in Settings to be seen and heard." }
        refresh()
    }
    // purpleume:excerpt end

    private func publish(_ run: () async throws -> LocalTrackPublication) async {
        do {
            _ = try await run()
        } catch {
            meetingLog.notice("publish failed: \(self.describe(error), privacy: .public)")
            status = describe(error)
        }
    }

    private func handle(_ event: RoomEvent, in r: Room) {
        guard r === room else { return }
        var newShare: String?
        switch event {
        case .participantJoined(let participant):
            meetingLog.info("joined \(participant.identity, privacy: .public)")
        case .trackSubscribed(let participant, let publication, let track):
            meetingLog.info("subscribed to \(track.kind.rawValue, privacy: .public) of \(participant.identity, privacy: .public) (\(publication.source.rawValue, privacy: .public))")
            if publication.source == .screen { newShare = tileKey(participant.identity, .screen) }
        case .reconnecting:
            reconnecting = true
        case .reconnected:
            reconnecting = false
        case .limitExceeded(let limit, _):
            status = "A limit of the plan stopped this: \(limit)"
        case .disconnected(let reason, _):
            finish(status: leftMessage(reason: reason.rawValue))
            return
        default:
            break // new cases are added in minor versions
        }
        refresh(newShare: newShare)
    }

    private func refresh(newShare: String? = nil) {
        guard let r = room else { return }
        let me = r.localParticipant
        order = arrivalOrder(previous: order, present: r.remoteParticipants.keys)
        let all: [(Participant, LocalOrRemote)] = [(me, .local(me))]
            + order.compactMap { r.remoteParticipants[$0] }.map { ($0, .remote($0)) }
        var built: [Tile] = []
        for (p, which) in all {
            let isLocal = p === me
            let name = isLocal ? "You" : (p.name ?? p.identity)
            let micMuted = which.muted(.microphone) ?? true
            let camera = which.track(.camera)
            built.append(Tile(id: tileKey(p.identity, .camera), name: name, kind: .camera, isLocal: isLocal,
                              track: (which.muted(.camera) ?? true) ? nil : camera, micMuted: micMuted))
            if let screen = which.track(.screen) {
                built.append(Tile(id: tileKey(p.identity, .screen), name: "\(name) (screen)", kind: .screen, isLocal: isLocal, track: screen, micMuted: micMuted))
            }
        }
        tiles = orderTiles(built, kind: \.kind, isLocal: \.isLocal)
        spotlight = nextSpotlight(spotlight, present: tiles.map(\.id), newShare: newShare)
        // Your own mute, not the server's: the buttons say what you chose.
        micMuted = me.getPublication(.microphone)?.mutedByPublisher ?? false
        cameraOff = me.getPublication(.camera)?.mutedByPublisher ?? false
        sharing = me.getPublication(.screen) != nil
    }

    func tap(_ key: String) {
        spotlight = toggleSpotlight(spotlight, tapped: key)
    }

    /// Mute and Camera off: the track stays published and sends nothing.
    func toggle(_ source: TrackSource) async {
        guard let r = room, r.localParticipant.getPublication(source) != nil else { return }
        let muted = source == .camera ? cameraOff : micMuted
        do {
            try await r.localParticipant.setMuted(source: source, muted: !muted)
        } catch {
            // forbidden while the server mutes this track.
            status = describe(error)
        }
        refresh()
    }

    func switchCamera() async {
        try? await room?.localParticipant.switchCamera()
    }

    /// This app's own screen (ReplayKit in-app capture): iOS asks the user first.
    func toggleScreenShare() async {
        guard let r = room else { return }
        do {
            if sharing {
                try await r.localParticipant.unpublish(source: .screen)
            } else {
                _ = try await r.localParticipant.publishScreen()
            }
        } catch {
            status = describe(error)
        }
        refresh()
    }

    func leave() async {
        guard let r = room else { return }
        room = nil
        await r.disconnect()
        finish(status: leftMessage(reason: "client_initiated"))
    }

    private func finish(status: String) {
        events?.cancel()
        events = nil
        room = nil
        connected = false
        reconnecting = false
        tiles = []
        ended = true
        self.status = status
    }

    private func describe(_ error: Error) -> String {
        switch error {
        case let e as PurpleumeError: return "\(e.code.rawValue): \(e.message)"
        case let e as APIError: return e.message
        default: return error.localizedDescription
        }
    }
}

/// Your own participant or someone else's: their publications are of different types.
private enum LocalOrRemote {
    case local(LocalParticipant)
    case remote(RemoteParticipant)

    @MainActor func muted(_ source: TrackSource) -> Bool? {
        switch self {
        case .local(let p): return p.getPublication(source)?.muted
        case .remote(let p): return p.getPublication(source)?.muted
        }
    }

    @MainActor func track(_ source: TrackSource) -> Track? {
        switch self {
        case .local(let p): return p.getPublication(source)?.track
        case .remote(let p): return p.getPublication(source)?.track
        }
    }
}
