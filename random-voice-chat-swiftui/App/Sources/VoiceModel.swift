// Searching, the call, Mute, Next, Report and Stop. The room lives here, not
// in a view: the app creates one VoiceModel (RandomVoiceApp.swift) and the
// views only read it. With the `audio` background mode in Info.plist the
// call goes on with the screen locked.
import AVFAudio
import Foundation
import Observation
import os
import PurpleumeRTC
import VoiceCore

/// What the app logs: `log stream --predicate 'subsystem == "com.example.purpleume.random-voice-chat-swiftui"'`.
let voiceLog = Logger(subsystem: "com.example.purpleume.random-voice-chat-swiftui", category: "voice")

/// One side of the call as the screen shows it.
struct Voice: Equatable {
    let name: String
    let colour: String?
    let muted: Bool
    var hearing = true
}

@Observable
@MainActor
final class VoiceModel {
    enum Phase { case idle, searching, talking }

    private(set) var phase: Phase = .idle
    private(set) var me: Voice?
    /// nil while the stranger is still connecting.
    private(set) var stranger: Voice?
    private(set) var mutedByMe = false
    private(set) var note = ""

    @ObservationIgnored private let api: VoiceAPI
    @ObservationIgnored private var room: Room?
    @ObservationIgnored private var match: MatchResult?
    @ObservationIgnored private var search: Task<Void, Never>?
    @ObservationIgnored private var events: Task<Void, Never>?
    @ObservationIgnored private var waitForReturn: Task<Void, Never>?

    init() {
        let address = Bundle.main.object(forInfoDictionaryKey: "TokenServerURL") as? String ?? ""
        api = VoiceAPI(
            base: URL(string: address) ?? URL(string: "http://127.0.0.1:3001")!,
            devices: UserDefaultsDevices(),
            transport: URLSessionTransport()
        )
    }

    /// Talk: asks for the microphone the first time, then looks for someone.
    func talk() async {
        guard await AVAudioApplication.requestRecordPermission() else {
            note = "Allow the microphone in Settings to talk."
            return
        }
        searchAgain()
    }

    private func searchAgain() {
        search?.cancel()
        phase = .searching
        me = nil
        stranger = nil
        search = Task {
            while phase == .searching, !Task.isCancelled {
                await ask()
                try? await Task.sleep(for: searchEvery)
            }
        }
    }

    // purpleume:excerpt start
    /// Asks to be paired. Once the server pairs you, the answer carries a token
    /// for a new room made for voice only: `maxResolution: 'audio'` and the
    /// microphone as the only source.
    private func ask() async {
        do {
            let m = try await api.match()
            if m.status == "banned" { return stop("You cannot be matched right now.") }
            guard m.matched, let token = m.token else { return }
            var options = ConnectOptions()
            // The SDK asks for a fresh token when it reconnects.
            options.tokenProvider = { [api] in try await api.token() }
            // Voice only: the audio session tuned for voice, still on the speaker.
            options.audio = AudioOptions(mode: .voiceChat)
            let room = try await Room.connect(token: token, options: options)
            if Task.isCancelled { return await room.disconnect() }
            self.room = room
            match = m
            events = Task { [weak self] in
                for await event in room.events { self?.handle(event, in: room) }
            }
            try await room.localParticipant.publishMicrophone()
            voiceLog.info("joined \(room.name, privacy: .public) as \(m.nickname ?? "-", privacy: .public)")
            phase = .talking
            note = ""
            refresh(room)
        } catch let error as APIError {
            note = error.message
        } catch let error as PurpleumeError {
            note = "\(error.code.rawValue): \(error.message)"
            next()
        } catch {
            note = error.localizedDescription
        }
    }
    // purpleume:excerpt end

    private func handle(_ event: RoomEvent, in room: Room) {
        guard self.room === room else { return }
        switch event {
        case .participantJoined:
            // The stranger came back after a dropped connection.
            waitForReturn?.cancel()
            note = ""
        case .participantLeft(_, let reason):
            if afterLeft(reason) == .waitForReturn {
                note = "Their connection dropped. Waiting for them..."
                waitForReturn?.cancel()
                waitForReturn = Task { [weak self] in
                    try? await Task.sleep(for: returnWindow)
                    if !Task.isCancelled { self?.next() }
                }
            } else {
                note = "The stranger left."
                return next()
            }
        case .trackSubscribed(let participant, _, let track):
            voiceLog.info("subscribed to \(track.kind.rawValue, privacy: .public) of \(participant.identity, privacy: .public)")
        case .reconnecting:
            note = "Your connection dropped. Reconnecting..."
        case .reconnected:
            note = ""
        case .disconnected(let reason, _):
            // Removed from the room, for example after being reported.
            if reason != .clientInitiated { stop("The call ended: \(reason.rawValue).") }
            return
        default:
            break // new cases are added in minor versions
        }
        refresh(room)
    }

    /// You and the stranger: nicknames, colours, and who is muted.
    private func refresh(_ room: Room) {
        guard let m = match else { return }
        let peer = room.remoteParticipants.values.first
        let theirMic = peer?.getPublication(.microphone)
        let myMic = room.localParticipant.getPublication(.microphone)
        me = Voice(name: "\(m.nickname ?? "You") (you)", colour: m.colour, muted: myMic?.muted ?? false)
        // A muted microphone is not a dropped call: the screen says so.
        stranger = peer.map { p in
            Voice(name: p.name ?? "Stranger", colour: colourOfMetadata(p.metadata), muted: theirMic?.muted ?? false, hearing: theirMic?.track != nil)
        }
        mutedByMe = myMic?.mutedByPublisher ?? false
    }

    func toggleMute() async {
        guard let room else { return }
        // forbidden while the server mutes you: only the server lifts its mute.
        try? await room.localParticipant.setMuted(source: .microphone, muted: !mutedByMe)
        refresh(room)
    }

    private func hangUp() async {
        waitForReturn?.cancel()
        events?.cancel()
        let old = room
        room = nil
        match = nil
        await old?.disconnect()
        try? await api.leave()
    }

    /// Next: leave this stranger and look for someone new.
    func next() {
        search?.cancel()
        Task {
            await hangUp()
            searchAgain()
        }
    }

    /// Leaves first, then reports: the server still knows who the stranger was.
    func report() {
        search?.cancel()
        Task {
            let old = room
            room = nil
            events?.cancel()
            await old?.disconnect()
            do {
                try await api.report()
                note = "Reported. They are out of the call."
            } catch let error as APIError {
                note = error.message
            } catch {
                note = error.localizedDescription
            }
            await hangUp()
            searchAgain()
        }
    }

    func stop(_ note: String = "") {
        search?.cancel()
        phase = .idle
        me = nil
        stranger = nil
        self.note = note
        Task { await hangUp() }
    }
}
