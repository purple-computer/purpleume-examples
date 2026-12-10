import MuteUnmuteCore
import PurpleumeRTC
import SwiftUI

struct CallView: View {
    let call: CallModel
    @ObservedObject var room: Room
    @ObservedObject var local: LocalParticipant

    var body: some View {
        VStack(spacing: 12) {
            Text(room.name + (call.isHost ? " (host)" : "")).font(.headline)
            if let line = call.hostMuted {
                Label(line, systemImage: "hand.raised").font(.footnote).foregroundStyle(.orange)
            }
            if let notice = call.notice {
                Text(notice).font(.footnote).foregroundStyle(.secondary)
            }
            ScrollView {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 8)], spacing: 8) {
                    ForEach(call.tiles) { tile in
                        TileView(tile: tile)
                            .contextMenu {
                                // The host's long press on a guest's tile.
                                if call.isHost, !tile.state.isLocal, hostCanMute(identity: tile.id) {
                                    hostMenu(tile.id)
                                }
                            }
                    }
                }
            }
            HStack {
                ControlButton(state: call.microphone, on: "mic", off: "mic.slash") { Task { await call.toggle(.microphone) } }
                if let camera = call.camera {
                    ControlButton(state: camera, on: "video", off: "video.slash") { Task { await call.toggle(.camera) } }
                }
            }
            Button("Leave", role: .destructive) { Task { await call.leave() } }
                .buttonStyle(.borderedProminent)
        }
        .padding()
    }

    @ViewBuilder
    private func hostMenu(_ identity: String) -> some View {
        Button("Mute microphone") { Task { await call.hostMute(identity, .microphone, muted: true) } }
        Button("Allow microphone") { Task { await call.hostMute(identity, .microphone, muted: false) } }
        Button("Turn camera off") { Task { await call.hostMute(identity, .camera, muted: true) } }
        Button("Allow camera") { Task { await call.hostMute(identity, .camera, muted: false) } }
    }
}

private struct ControlButton: View {
    let state: ButtonState
    let on: String
    let off: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Label(state.label, systemImage: state.muted ? off : on)
        }
        .buttonStyle(.bordered)
        .tint(state.byHost ? .orange : nil)
    }
}

private struct TileView: View {
    let tile: CallTile

    var body: some View {
        ZStack(alignment: .bottomLeading) {
            Rectangle().fill(.black)
            if let video = tile.video {
                TrackVideoView(track: video)
            } else {
                Text(tile.state.initials).font(.largeTitle).foregroundStyle(.white)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            HStack(spacing: 4) {
                if tile.state.microphoneOff { Image(systemName: "mic.slash.fill") }
                Text(tile.state.name + (tile.state.isLocal ? " (you)" : ""))
            }
            .font(.caption).padding(4).background(.black.opacity(0.6)).foregroundStyle(.white)
        }
        .aspectRatio(3 / 4, contentMode: .fit)
        .clipShape(RoundedRectangle(cornerRadius: 8))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(tile.state.accessibilityLabel)
    }
}
