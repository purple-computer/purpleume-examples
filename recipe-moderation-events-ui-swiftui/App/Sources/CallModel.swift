// The call: joins, turns the SDK's moderation events into published state,
// and rebuilds the tiles after every event.
import ModerationCore
import PurpleumeRTC
import SwiftUI

/// One camera tile: the track and what to draw over it.
struct VideoTileState: Identifiable {
    let id: String  // the publication sid
    let name: String
    let track: Track?
    let overlay: TileOverlay
}

@MainActor
final class CallModel: ObservableObject {
    @Published private(set) var room: Room?
    @Published private(set) var busy = false
    @Published var status = ""
    @Published private(set) var tiles: [VideoTileState] = []
    /// Every moderation event of the call, newest first.
    @Published private(set) var lines: [String] = []
    @Published private(set) var ownStatus = ""

    private var flags: [String: Flag] = [:]
    private var events: Task<Void, Never>?

    func join(passcode: String, roomName: String, name: String) async {
        guard room == nil, !busy else { return }
        busy = true
        status = "Connecting..."
        defer { busy = false }
        let tokens = TokenClient(
            server: tokenServer, passcode: passcode,
            room: roomName.trimmingCharacters(in: .whitespaces).lowercased(),
            name: name.trimmingCharacters(in: .whitespaces))
        do {
            // autoBlur (the default) blurs the views of a track flagged with `blur`.
            let room = try await Room.connect(
                token: try await tokens.fetch(),
                options: ConnectOptions(tokenProvider: { try await tokens.fetch() }, moderation: ModerationOptions(autoBlur: true)))
            self.room = room
            status = ""
            rebuild(room)
            events = Task { [weak self] in
                for await event in room.events { self?.handle(event, room) }
            }
            await publish(room)
        } catch {
            status = describe(error)
        }
    }

    /// Publishing apart from joining: the simulator has no camera, and the call goes on without it.
    private func publish(_ room: Room) async {
        do { try await room.localParticipant.publishMicrophone() } catch { status = "Microphone: \(describe(error))" }
        do { try await room.localParticipant.publishCamera() } catch { status = "Camera: \(describe(error))" }
        rebuild(room)
    }

    private func handle(_ event: RoomEvent, _ room: Room) {
        switch event {
        // purpleume:excerpt start
        // The category and the action of a flag come only with this event: keep them per publication.
        case .moderation(let participant, let publication, let state, let category, let action, _, let reason, _):
            let flag = Flag(category: category.rawValue, action: action.rawValue)
            flags = applyModeration(flags, publicationSid: publication.sid, state: state.rawValue, flag: flag)
            note(moderationLine(name: displayName(participant), state: state.rawValue, flag: flag, reason: reason))
        // One track not analysed (with a reason), or analysed again.
        case .trackModerationStatus(let participant, _, let moderation, let reason, _):
            note("\(displayName(participant)): \(moderation.rawValue)" + (reason.map { " (\($0))" } ?? ""))
        // Moderation down or back for the room; a new processedIn is a fail-over.
        case .moderationStatus(let s):
            note(s.available ? "Moderation available" + (s.processedIn.map { ", processed in \($0)" } ?? "") : "Moderation unavailable (fail mode \(s.failMode.rawValue))")
        // purpleume:excerpt end
        case .trackSubscribed(let participant, _, let track) where track.kind == .video:
            log.info("video subscribed from \(participant.identity, privacy: .public)")
        case .disconnected(let reason, _):
            return ended("Left the call: \(reason.rawValue)")
        default:
            break
        }
        rebuild(room)
    }

    // purpleume:excerpt start
    /// One tile per camera publication, you first, each with its overlay.
    private func rebuild(_ room: Room) {
        let failMode = room.moderationStatus.failMode.rawValue
        var next: [VideoTileState] = []
        if let mine = room.localParticipant.getPublication(.camera) {
            next.append(tile(mine, name: "You", track: mine.track, failMode: failMode))
        }
        for p in room.remoteParticipants.values.sorted(by: { $0.identity < $1.identity }) {
            if let camera = p.getPublication(.camera) {
                next.append(tile(camera, name: displayName(p), track: camera.track, failMode: failMode))
            }
        }
        tiles = next
        let me = room.localParticipant
        ownStatus = statusLine(available: room.moderationStatus.available, videoModerated: me.videoModerated, unmoderatedReason: me.unmoderatedReason)
    }

    private func tile(_ publication: TrackPublication, name: String, track: Track?, failMode: String) -> VideoTileState {
        VideoTileState(id: publication.sid, name: name, track: track,
                       overlay: overlayFor(state: publication.moderation.rawValue, flag: flags[publication.sid], failMode: failMode, name: name))
    }
    // purpleume:excerpt end

    private func displayName(_ participant: Participant) -> String {
        participant.isLocal ? "You" : (participant.name ?? participant.identity)
    }

    private func note(_ line: String) {
        lines.insert(line, at: 0)
        if lines.count > 100 { lines.removeLast(lines.count - 100) }
        log.info("moderation \(line, privacy: .public)")
    }

    func leave() async {
        guard let room else { return }
        await room.disconnect()
        ended("You left the call")
    }

    private func ended(_ text: String) {
        guard room != nil else { return }
        events?.cancel()
        events = nil
        room = nil
        tiles = []
        lines = []
        flags = [:]
        status = text
    }
}

func describe(_ error: Error) -> String {
    if let e = error as? PurpleumeError {
        return [e.code.rawValue, e.reason].compactMap { $0 }.joined(separator: " / ") + ": \(e.message)"
    }
    if let e = error as? TokenError { return e.message }
    return error.localizedDescription
}
