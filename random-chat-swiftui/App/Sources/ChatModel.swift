// The matching and the call live here, not in a view: the app creates one
// ChatModel (RandomChatApp.swift), and SwiftUI views only read it. The search
// and the call it leads to are one Task, `attempt`: Next, Report and Stop
// cancel it and start the next one.
import AVFoundation
import Combine
import Foundation
import Observation
import os
import PurpleumeRTC
import RandomChatCore

/// What the app logs: `log stream --predicate 'subsystem == "com.example.purpleume.random-chat-swiftui"'`.
let chatLog = Logger(subsystem: "com.example.purpleume.random-chat-swiftui", category: "chat")

/// How long to wait for the other person to arrive in the room before looking again.
private let peerTimeout: Duration = .seconds(15)

struct ChatLine: Identifiable {
    let id = UUID()
    let mine: Bool
    let text: String
}

@Observable
@MainActor
final class ChatModel {
    enum Phase { case idle, searching, connecting, talking, banned }

    private(set) var phase: Phase = .idle
    private(set) var status = "Press Start to meet someone."
    private(set) var peerVideo: Track?
    private(set) var peerNotice: String?
    private(set) var myVideo: Track?
    private(set) var myNotice: String?
    private(set) var lines: [ChatLine] = []
    private(set) var canSend = false

    @ObservationIgnored private let server: ChatServer
    @ObservationIgnored private var room: Room?
    /// The search, then the call it led to. Next, Report and Stop cancel it.
    @ObservationIgnored private var attempt: Task<Void, Never>?
    /// The readers of the current room's events, messages and messages state.
    @ObservationIgnored private var roomTasks: [Task<Void, Never>] = []

    init() {
        let address = Bundle.main.object(forInfoDictionaryKey: "TokenServerURL") as? String ?? ""
        server = ChatServer(base: URL(string: address) ?? URL(string: "http://127.0.0.1:3001")!, http: URLSessionHTTP())
    }

    func start() async {
        let camera = await AVCaptureDevice.requestAccess(for: .video)
        let microphone = await AVCaptureDevice.requestAccess(for: .audio)
        guard camera, microphone else {
            status = "Allow the camera and the microphone in Settings to meet someone."
            return
        }
        restart("Looking for someone...")
    }

    /// Leaves the room and the match, and looks for the next person.
    func next(_ status: String = "Looking for someone new...") {
        restart(status)
    }

    private func restart(_ status: String) {
        attempt?.cancel()
        attempt = Task {
            await hangUp()
            await search(status)
        }
    }

    /// Asks the server once a second until it pairs us, then joins the room it
    /// made for the two. The token is all the app gets: the server picked the
    /// room and the identity.
    private func search(_ status: String) async {
        reset(phase: .searching, status: status)
        while !Task.isCancelled {
            let answer: MatchAnswer
            do {
                answer = try await server.match()
            } catch {
                reset(phase: .idle, status: (error as? ServerError)?.message ?? "The server failed.")
                return
            }
            switch answer {
            case .waiting: try? await Task.sleep(for: .seconds(1))
            case .slow: try? await Task.sleep(for: .seconds(5))
            case .banned:
                reset(phase: .banned, status: "You cannot be matched right now.")
                return
            case .matched(let token):
                await join(token)
                return
            }
        }
    }

    // purpleume:excerpt start
    private func join(_ token: String) async {
        phase = .connecting
        status = "Connecting..."
        var options = ConnectOptions()
        // A fresh token for the same match when the SDK reconnects.
        options.tokenProvider = { [server] in try await server.token() }
        // The text chat on the topic "chat".
        options.messages = true
        let r: Room
        do {
            r = try await Room.connect(token: token, options: options)
        } catch let error as PurpleumeError {
            return next("Could not connect (\(error.code.rawValue)). Looking for someone new...")
        } catch {
            return next("Could not connect. Looking for someone new...")
        }
        if Task.isCancelled { return await r.disconnect() }
        room = r
        roomTasks.append(Task { [weak self] in
            for await event in r.events { self?.handle(event, in: r) }
        })
        roomTasks.append(Task { [weak self] in
            for await message in r.messages where message.topic == "chat" && message.from != nil {
                chatLog.info("message on chat from \(message.from?.identity ?? "-", privacy: .public)")
                self?.add(ChatLine(mine: false, text: message.payload))
            }
        })
        roomTasks.append(Task { [weak self] in
            for await _ in r.$messagesState.values { self?.refresh() }
        })
        // Each on its own: the iOS Simulator has no camera, and the microphone still goes out.
        await publish { try await r.localParticipant.publishCamera() }
        await publish { try await r.localParticipant.publishMicrophone() }
        refresh()
        // The other person may have closed the app just after the match.
        try? await Task.sleep(for: peerTimeout)
        if !Task.isCancelled, room === r, r.remoteParticipants.isEmpty {
            next("The other person did not connect. Looking for someone new...")
        }
    }
    // purpleume:excerpt end

    private func publish(_ run: () async throws -> LocalTrackPublication) async {
        do {
            _ = try await run()
        } catch let error as PurpleumeError {
            chatLog.notice("publish failed: \(error.code.rawValue, privacy: .public)")
            status = "Camera or microphone: \(error.code.rawValue)"
        } catch {
            status = "Camera or microphone: \(error.localizedDescription)"
        }
    }

    private func handle(_ event: RoomEvent, in r: Room) {
        guard r === room else { return }
        switch event {
        case .trackSubscribed(let participant, _, let track):
            chatLog.info("subscribed to \(track.kind.rawValue, privacy: .public) of \(participant.identity, privacy: .public)")
        case .participantLeft(_, let reason):
            // The other person pressed Next, closed the app, or was removed.
            return next(peerLeftMessage(reason))
        case .disconnected(let reason, let error):
            guard let why = endedMessage(reason: reason.rawValue, errorReason: error?.reason) else { return }
            if endsSearching(reason: reason.rawValue, errorReason: error?.reason) {
                stop(why)
            } else {
                next("\(why) Looking for someone new...")
            }
            return
        default:
            break // new cases are added in minor versions
        }
        refresh()
    }

    /// The tiles and the chat box, from the room.
    private func refresh() {
        guard let r = room else { return }
        let peer = r.remoteParticipants.values.first
        let peerCam = peer?.getPublication(.camera)
        let myCam = r.localParticipant.getPublication(.camera)
        phase = peer != nil ? .talking : .connecting
        if peer != nil { status = "Connected. Say hello." }
        peerVideo = peerCam?.muted == false ? peerCam?.track : nil
        // Your own video is moderated too.
        peerNotice = moderationNotice(peerCam?.moderation.rawValue)
        myVideo = myCam?.track
        myNotice = moderationNotice(myCam?.moderation.rawValue)
        canSend = peer != nil && r.messagesState == .open && r.localParticipant.permissions.canSendMessages
    }

    private func add(_ line: ChatLine) {
        lines.append(line)
        if lines.count > 100 { lines.removeFirst(lines.count - 100) }
    }

    func send(_ typed: String) async {
        guard let r = room, let text = chatLine(typed) else { return }
        // Right after the channel opens, a send can still fail with
        // notConnected: try a few more times before giving up.
        for attemptNo in 1...3 {
            do {
                _ = try await r.sendMessage(text, topic: "chat")
                add(ChatLine(mine: true, text: text))
                return
            } catch let error as PurpleumeError {
                if error.code != .notConnected || attemptNo == 3 || room !== r {
                    status = "The message was not sent: \(error.code.rawValue)"
                    return
                }
                try? await Task.sleep(for: .milliseconds(500 * attemptNo))
            } catch {
                status = "The message was not sent."
                return
            }
        }
    }

    func report() {
        attempt?.cancel()
        attempt = Task {
            let ok = (try? await server.report()) ?? false
            await hangUp()
            await search(ok ? "Reported. Looking for someone new..." : "The report did not go through. Looking for someone new...")
        }
    }

    func stop(_ status: String = "Press Start to meet someone.") {
        attempt?.cancel()
        attempt = Task {
            await hangUp()
            reset(phase: .idle, status: status)
        }
    }

    private func hangUp() async {
        let r = room
        room = nil
        roomTasks.forEach { $0.cancel() }
        roomTasks.removeAll()
        await r?.disconnect()
        do {
            try await server.leave()
        } catch {
            chatLog.notice("leave: \(String(describing: error), privacy: .public)")
        }
    }

    private func reset(phase: Phase, status: String) {
        self.phase = phase
        self.status = status
        peerVideo = nil
        peerNotice = nil
        myVideo = nil
        myNotice = nil
        lines = []
        canSend = false
    }
}
