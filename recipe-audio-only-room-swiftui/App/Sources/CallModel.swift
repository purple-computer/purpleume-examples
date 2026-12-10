import AudioOnlyRoomCore
import Foundation
import Observation
import os
import PurpleumeRTC

let log = Logger(subsystem: Bundle.main.bundleIdentifier ?? "recipe-audio-only-room-swiftui", category: "call")

/// A voice room: the microphone only, in a room whose token says `audio`.
@MainActor
@Observable
final class CallModel {
    private(set) var room: Room?
    private(set) var joining = false
    var error: String?
    private(set) var notice: String?

    // Rebuilt after every room event.
    private(set) var rows: [MemberRow] = []
    private(set) var status = ""
    private(set) var muted = false
    private(set) var interrupted = false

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
            // purpleume:excerpt start
            let token = try await tokens.fetch()
            // voiceChat: the mode iOS tunes for voice. defaultToSpeaker: a room
            // is listened to like a speakerphone; AirPods take over when connected.
            let options = ConnectOptions(
                tokenProvider: { try await tokens.fetch() },
                audio: AudioOptions(mode: .voiceChat, defaultToSpeaker: true, allowBluetooth: true))
            let room = try await Room.connect(token: token, options: options)
            self.room = room
            watch(room)
            log.info("joined \(room.name, privacy: .public) (maxResolution \(room.limits.maxResolution, privacy: .public)) as \(room.localParticipant.identity, privacy: .public)")
            if !isVoiceRoom(maxResolution: room.limits.maxResolution) {
                notice = "This room was opened for video (\(room.limits.maxResolution)); this app sends sound only."
            }
            try await room.localParticipant.publishMicrophone()
            refresh()
            // purpleume:excerpt end
        } catch let failure as TokenFailure {
            error = failure.message
        } catch {
            self.error = (error as? PurpleumeError).map { "\($0.code.rawValue): \($0.message)" } ?? error.localizedDescription
            await leave()
        }
    }

    func toggleMute() async {
        guard let room, let mic = room.localParticipant.getPublication(.microphone) else { return }
        notice = nil
        do {
            try await room.localParticipant.setMuted(mic, muted: !mic.mutedByPublisher)
        } catch let e as PurpleumeError where e.code == .forbidden {
            notice = "The host muted you. Only the host can allow it again."
        } catch {}
        refresh()
    }

    func setOutput(_ output: Output) {
        notice = nil
        do {
            switch output {
            case .speaker: try room?.audio.setOutput(.speaker)
            case .receiver: try room?.audio.setOutput(.receiver)
            case .bluetooth: try room?.audio.setOutput(.bluetooth)
            }
        } catch let e as PurpleumeError {
            notice = e.code == .deviceNotFound ? "No Bluetooth headset is connected." : e.message
        } catch {}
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
                guard let self else { return }
                switch event {
                case .trackSubscribed(let participant, _, let track):
                    // Remote audio plays by itself: no view needed.
                    log.info("subscribed \(track.kind.rawValue, privacy: .public) from \(participant.identity, privacy: .public)")
                case .audioInterruption(let began):
                    // A phone call, Siri, an alarm. The SDK's session resumes when it ends.
                    interrupted = began
                    log.info("audio interruption began=\(began)")
                case .audioRouteChanged(let route):
                    log.info("audio route: \(String(describing: route), privacy: .public)")
                case .disconnected(let reason, let error):
                    log.info("disconnected: \(reason.rawValue, privacy: .public)")
                    self.error = endedLine(reason: reason.rawValue, serverReason: error?.reason)
                    self.room = nil
                default:
                    break
                }
                refresh()
            }
        }
    }

    private func refresh() {
        guard let room else { return }
        let local = room.localParticipant
        let mic = local.getPublication(.microphone)
        muted = mic?.muted ?? false
        var members = [MemberInput(identity: local.identity, name: local.name, isLocal: true, microphoneMuted: mic?.muted)]
        for p in room.remoteParticipants.values {
            members.append(MemberInput(identity: p.identity, name: p.name, microphoneMuted: p.getPublication(.microphone)?.muted))
        }
        rows = memberRows(members)
        status = statusLine(state: room.state.rawValue, interrupted: interrupted, count: members.count)
    }
}
