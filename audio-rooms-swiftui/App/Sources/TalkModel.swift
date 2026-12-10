// One talk, for the host, a speaker or a listener. The room lives in this
// @Observable model, which the app creates once per talk (AudioRoomsApp.swift),
// not in a view. A change of role is a new token: the model leaves and joins
// again with it.
import Foundation
import Observation
import os
import PurpleumeRTC
import StageCore

/// What the app logs: `log stream --predicate 'subsystem == "com.example.purpleume.audio-rooms-swiftui"'`.
let talkLog = Logger(subsystem: "com.example.purpleume.audio-rooms-swiftui", category: "talk")

/// Which talk, and as whom: the host's session with a topic, or a listener's session.
struct TalkArgs: Equatable {
    let talkId: String
    let session: String
    var topic: String?

    var isHost: Bool { topic != nil }
}

@Observable
@MainActor
final class TalkModel {
    let args: TalkArgs
    private(set) var status = "Connecting..."
    private(set) var connected = false
    private(set) var ended = false
    private(set) var role: Role = .listener
    private(set) var stage: [Person] = []
    private(set) var audience: [Person] = []
    /// The host's queue of raised hands, oldest first.
    private(set) var hands: [Hand] = []
    /// An invitation of the host to the stage, waiting for "Join the stage".
    private(set) var invite: String?
    private(set) var handUp = false
    /// Messages are open: a hand can be raised.
    private(set) var canMessage = false
    private(set) var micMuted = false
    private(set) var micMutedByServer = false
    /// The topic, from the host's metadata (a listener does not know it before joining).
    private(set) var topic = ""

    @ObservationIgnored private let api: TalksAPI
    @ObservationIgnored private var room: Room?
    @ObservationIgnored private var tasks: [Task<Void, Never>] = []

    init(api: TalksAPI, args: TalkArgs) {
        self.api = api
        self.args = args
    }

    func start() async {
        await connect(invite: nil)
    }

    // purpleume:excerpt start
    /// Joins with a token for the role the server decides: with an invitation of the host, a speaker.
    private func connect(invite: String?) async {
        await leaveRoom()
        status = "Connecting..."
        connected = false
        self.invite = nil
        handUp = false
        do {
            let first = try await api.token(talkId: args.talkId, session: args.session, invite: invite, topic: args.topic)
            var options = ConnectOptions()
            // Raised hands and the server's word about the stage are room messages.
            options.messages = true
            options.audio = AudioOptions(mode: .voiceChat)
            // On a reconnection the SDK asks for a fresh token the same way.
            options.tokenProvider = { [api, args] in
                try await api.token(talkId: args.talkId, session: args.session, invite: invite, topic: args.topic).token
            }
            let joined = try await Room.connect(token: first.token, options: options)
            room = joined
            tasks = [
                Task { [weak self] in for await event in joined.events { self?.handle(event, in: joined) } },
                Task { [weak self] in for await message in joined.messages { await self?.handle(message, in: joined) } },
                Task { [weak self] in for await state in joined.$messagesState.values { await self?.messages(state, in: joined) } },
            ]
            role = roleOf(joined.localParticipant.metadata)
            // A listener's token allows no publishing: only the host and speakers send their microphone.
            if role != .listener { try await joined.localParticipant.publishMicrophone() }
            talkLog.info("joined \(joined.name, privacy: .public) as \(self.role.rawValue, privacy: .public)")
            status = ""
            connected = true
            refresh()
        } catch {
            let text = describe(error)
            talkLog.notice("join failed: \(text, privacy: .public)")
            await leaveRoom()
            status = text
        }
    }
    // purpleume:excerpt end

    private func handle(_ event: RoomEvent, in r: Room) {
        guard r === room else { return }
        switch event {
        case .trackSubscribed(let participant, _, let track):
            talkLog.info("subscribed to \(track.kind.rawValue, privacy: .public) of \(participant.identity, privacy: .public)")
            refresh()
        case .participantJoined, .participantLeft, .trackPublished, .trackUnpublished, .trackMuted:
            refresh()
        case .disconnected(let reason, _):
            // Our own disconnect when the role changes never gets here: the room was replaced first.
            room = nil
            tasks.forEach { $0.cancel() }
            connected = false
            ended = true
            status = endedMessage(reason: reason.rawValue)
        default:
            break // new cases are added in minor versions
        }
    }

    private func handle(_ message: RoomMessage, in r: Room) async {
        guard r === room else { return }
        let from = message.from?.identity
        switch message.topic {
        case Topics.hand where args.isHost:
            hands = afterHandMessage(hands, from: from, payload: message.payload, sentAt: message.sentAt)
            refresh()
        case Topics.handAsk:
            // The host's messages opened again: send a raised hand once more.
            if from == hostIdentity, handUp { _ = await sendHand(r, up: true) }
        case Topics.stage:
            switch parseStage(from: from, payload: message.payload) {
            case .invite(let value) where role == .listener:
                talkLog.info("invited to the stage")
                invite = value
            case .audience where role == .speaker:
                await connect(invite: nil)
            default:
                break
            }
        default:
            break
        }
    }

    private func messages(_ state: MessagesState, in r: Room) async {
        guard r === room else { return }
        talkLog.info("messages \(state.rawValue, privacy: .public)")
        canMessage = state == .open
        // Hands are not stored anywhere: when the host's messages open (also
        // after a reconnect), it asks the listeners to raise them again.
        if state == .open, args.isHost { _ = try? await r.sendMessage("{}", topic: Topics.handAsk) }
    }

    /// Draws the stage and the audience again from the room's participants.
    private func refresh() {
        guard let r = room else { return }
        let me = r.localParticipant
        var people = [Person(identity: me.identity, name: "You", role: roleOf(me.metadata), isLocal: true,
                             micMuted: me.getPublication(.microphone)?.muted ?? true)]
        for p in r.remoteParticipants.values.sorted(by: { $0.identity < $1.identity }) {
            people.append(Person(identity: p.identity, name: p.name ?? p.identity, role: roleOf(p.metadata), isLocal: false,
                                 micMuted: p.getPublication(.microphone)?.muted ?? true))
        }
        let hostMetadata = me.identity == hostIdentity ? me.metadata : r.remoteParticipants[hostIdentity]?.metadata
        if let hostMetadata { topic = topicOf(hostMetadata) }
        let split = splitStage(people)
        stage = split.stage
        audience = split.audience
        hands = onlyAudience(hands, audience: Set(split.audience.map(\.identity)))
        let mic = me.getPublication(.microphone)
        micMuted = mic?.mutedByPublisher ?? false
        micMutedByServer = mic?.mutedByServer ?? false
    }

    func toggleHand() async {
        guard let r = room else { return }
        let up = !handUp
        if await sendHand(r, up: up) { handUp = up }
    }

    private func sendHand(_ r: Room, up: Bool) async -> Bool {
        do {
            let sent = try await r.sendMessage(handPayload(raised: up), topic: Topics.hand, to: [hostIdentity])
            talkLog.info("hand \(up ? "raised" : "lowered", privacy: .public), recipients=\(sent.recipients)")
            return true
        } catch let e as PurpleumeError where e.code == .notFound {
            // notFound: the host is not in the room right now.
            status = "The host is not here right now."
            return false
        } catch {
            status = describe(error)
            return false
        }
    }

    /// "Join the stage", after the microphone permission was granted.
    func joinStage() async {
        guard let invite else { return }
        await connect(invite: invite)
    }

    func toggleMute() async {
        guard let r = room else { return }
        do {
            try await r.localParticipant.setMuted(source: .microphone, muted: !micMuted)
            refresh()
        } catch {
            // forbidden: the server holds the mute.
            status = "The host muted your microphone. Only the host can unmute it."
        }
    }

    /// The host's buttons: Invite, To audience, Mute, Unmute, Remove, Ban.
    func hostAction(_ action: String, _ identity: String, muted: Bool? = nil, ban: Bool? = nil) async {
        do {
            try await api.act(talkId: args.talkId, hostSession: args.session, action: action, identity: identity, muted: muted, ban: ban)
            if action == "invite" { hands.removeAll { $0.identity == identity } }
        } catch {
            status = describe(error)
        }
    }

    func microphoneDenied() {
        status = "Allow the microphone in Settings to speak. You stay in the audience."
    }

    func leave() async {
        await leaveRoom()
    }

    private func leaveRoom() async {
        guard let old = room else { return }
        room = nil
        tasks.forEach { $0.cancel() }
        tasks = []
        await old.disconnect()
    }

    private func describe(_ error: Error) -> String {
        switch error {
        case let e as PurpleumeError: return "\(e.code.rawValue): \(e.message)"
        case let e as APIError: return e.message
        default: return error.localizedDescription
        }
    }
}
