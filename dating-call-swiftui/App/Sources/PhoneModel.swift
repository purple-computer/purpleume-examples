// The phone's state: who you are, your matches, the latest call as the
// server has it, and the room of an answered call. The app creates it once
// (DatingCallApp.swift), so views can be rebuilt without touching the call.
// The screen asks the server once a second while the app is active (poll),
// which is how a call rings here.
import AVFoundation
import DatingCore
import Foundation
import Observation
import os
import PurpleumeRTC

/// What the app logs: `log stream --predicate 'subsystem == "com.example.purpleume.dating-call-swiftui"'`.
let callLog = Logger(subsystem: "com.example.purpleume.dating-call-swiftui", category: "call")

@Observable
@MainActor
final class PhoneModel {
    private(set) var me: User?
    private(set) var matches: [User] = []
    private(set) var call: CallInfo?
    /// A sentence on top: why a call ended, a refusal, a failure.
    private(set) var note = ""

    /// In the call's room: the videos and the buttons.
    private(set) var inRoom = false
    private(set) var callStatus = "Connecting..."
    private(set) var peerVideo: Track?
    private(set) var peerNotice: String?
    private(set) var myVideo: Track?
    private(set) var myNotice: String?
    private(set) var micMuted = false
    private(set) var cameraMuted = false

    /// Debug builds: accept an incoming call by itself (CALL_AUTOACCEPT=1 in the launch environment).
    @ObservationIgnored var autoAccept = false

    @ObservationIgnored private let server: DatingServer
    @ObservationIgnored private var room: Room?
    @ObservationIgnored private var roomCallId: String?
    @ObservationIgnored private var events: Task<Void, Never>?

    init() {
        let address = Bundle.main.object(forInfoDictionaryKey: "TokenServerURL") as? String ?? ""
        server = DatingServer(base: URL(string: address) ?? URL(string: "http://127.0.0.1:3001")!, http: URLSessionHTTP())
    }

    func signIn(_ userId: String) async {
        do {
            let (me, matches) = try await server.signIn(user: userId)
            self.me = me
            self.matches = matches
            note = ""
        } catch {
            note = "\(error)"
        }
    }

    /// Your latest call. The screen calls this once a second while the app is active.
    func poll() async {
        guard me != nil else { return }
        do {
            show(try await server.poll())
        } catch {
            note = "\(error)"
        }
    }

    func ring(_ peer: User) async {
        await askForCameraAndMicrophone()
        do {
            note = ""
            show(try await server.call(to: peer.id))
        } catch let error as ServerError {
            note = callError(error.message, name: peer.name)
        } catch {
            note = "\(error)"
        }
    }

    func accept(_ call: CallInfo) async {
        await askForCameraAndMicrophone()
        await act { try await self.server.accept(id: call.id) }
    }

    /// Cancel, decline or hang up.
    func end(_ call: CallInfo) async { await act { try await self.server.end(id: call.id) } }

    func report(_ call: CallInfo) async {
        await act {
            try await self.server.report(id: call.id)
            return try await self.server.poll()
        }
    }

    /// Asks for the camera and the microphone before the call starts, so the
    /// call can publish at once. The SDK would otherwise ask on publish.
    private func askForCameraAndMicrophone() async {
        _ = await AVCaptureDevice.requestAccess(for: .video)
        _ = await AVCaptureDevice.requestAccess(for: .audio)
    }

    /// Runs a request; a refusal or a failure becomes the note on top.
    private func act(_ run: @escaping () async throws -> CallInfo?) async {
        do {
            show(try await run())
        } catch {
            note = "\(error)"
        }
    }

    /// Shows the call as the server has it now, and joins or leaves its room to match.
    private func show(_ now: CallInfo?) {
        let before = call
        call = now
        if justEnded(before: before, now: now), let now { note = endedMessage(now) ?? "" }
        if let now, now.state == "active", roomCallId != now.id { join(now) }
        if now?.state != "active", roomCallId != nil { leaveRoom() }
        if autoAccept, let now, now.state == "ringing", now.incoming {
            autoAccept = false
            Task { await accept(now) }
        }
    }

    // purpleume:excerpt start
    private func join(_ call: CallInfo) {
        roomCallId = call.id
        inRoom = true
        callStatus = "Connecting..."
        Task {
            // The server gives a token only to the two people in this call,
            // only once it was answered, for the call's room and your identity.
            let server = self.server
            let id = call.id
            do {
                var options = ConnectOptions()
                options.tokenProvider = { try await server.token(id: id) }
                let r = try await Room.connect(token: try await server.token(id: id), options: options)
                guard roomCallId == call.id else { return await r.disconnect() }
                room = r
                events = Task { [weak self] in
                    for await event in r.events { self?.handle(event, in: r) }
                }
                callStatus = "In a call with \(call.peer.name)"
                await publish { try await r.localParticipant.publishCamera() }
                await publish { try await r.localParticipant.publishMicrophone() }
            } catch let error as ServerError {
                callStatus = error.message
            } catch let error as PurpleumeError {
                callStatus = "\(error.code.rawValue): \(error.message)"
            } catch {
                callStatus = "\(error)"
            }
            refresh()
        }
    }
    // purpleume:excerpt end

    private func publish(_ run: () async throws -> LocalTrackPublication) async {
        do {
            _ = try await run()
        } catch let error as PurpleumeError {
            // The call goes on without this device. The iOS Simulator has no camera: device_not_found.
            callLog.notice("publish failed: \(error.code.rawValue, privacy: .public)")
            if error.code == .deviceNotFound { callStatus = "No camera here (the iOS Simulator has none). \(callStatus)" }
        } catch {}
        refresh()
    }

    private func handle(_ event: RoomEvent, in r: Room) {
        guard r === room else { return }
        let peer = call?.peer.name ?? "The other person"
        switch event {
        case .trackSubscribed(let participant, _, let track):
            callLog.info("subscribed to \(track.kind.rawValue, privacy: .public) of \(participant.identity, privacy: .public)")
        case .participantLeft(_, let reason):
            // The server's answer to the next poll says why the call ended.
            callStatus = reason == "kicked" || reason == "banned" ? "\(peer) was removed from the call." : "\(peer) left the call."
        case .disconnected(let reason, _):
            if reason == .kicked { callStatus = "You were removed from the call." }
        default:
            break // new cases are added in minor versions
        }
        refresh()
    }

    private func refresh() {
        guard let r = room else { return }
        let peerCam = r.remoteParticipants.values.first?.getPublication(.camera)
        let myCam = r.localParticipant.getPublication(.camera)
        let myMic = r.localParticipant.getPublication(.microphone)
        peerVideo = peerCam?.muted == false ? peerCam?.track : nil
        peerNotice = moderationNotice(peerCam?.moderation.rawValue)
        myVideo = myCam?.muted == false ? myCam?.track : nil
        myNotice = moderationNotice(myCam?.moderation.rawValue)
        micMuted = myMic?.muted ?? true
        cameraMuted = myCam?.muted ?? true
    }

    func toggle(_ source: TrackSource) async {
        guard let r = room, let pub = r.localParticipant.getPublication(source) else { return }
        do {
            try await r.localParticipant.setMuted(source: source, muted: !pub.muted)
        } catch let error as PurpleumeError {
            // forbidden: the server muted this track; only the server can lift it.
            callStatus = error.code == .forbidden ? "The server muted your \(source.rawValue)." : error.code.rawValue
        } catch {}
        refresh()
    }

    private func leaveRoom() {
        let r = room
        room = nil
        roomCallId = nil
        events?.cancel()
        events = nil
        inRoom = false
        peerVideo = nil
        myVideo = nil
        peerNotice = nil
        myNotice = nil
        if let r { Task { await r.disconnect() } }
    }
}
