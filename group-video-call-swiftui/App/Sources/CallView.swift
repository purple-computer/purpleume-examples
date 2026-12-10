// The meeting: a LazyVGrid of tiles, a tap to put one on the whole screen,
// and the buttons. Everything shown comes from MeetingModel.
import MeetingCore
import PurpleumeRTC
import SwiftUI

struct CallView: View {
    let model: MeetingModel
    let onClose: () -> Void

    var body: some View {
        VStack(spacing: 8) {
            HStack {
                Text(model.attendee.meetingId).font(.subheadline.monospaced()).textSelection(.enabled)
                Spacer()
                if model.reconnecting {
                    Label("Reconnecting...", systemImage: "wifi.exclamationmark").font(.caption).foregroundStyle(.orange)
                }
            }
            if !model.connected {
                Text(model.status).frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if let key = model.spotlight, let tile = model.tiles.first(where: { $0.id == key }) {
                TileView(tile: tile, fit: .fit)
                    .onTapGesture { model.tap(tile.id) }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                grid
            }
            if model.connected, !model.status.isEmpty {
                Text(model.status).font(.footnote).foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading)
            }
            buttons
        }
        .padding()
    }

    private var grid: some View {
        let cameras = model.tiles.filter { $0.kind == .camera }
        let screens = model.tiles.filter { $0.kind == .screen }
        let columns = Array(repeating: GridItem(.flexible(), spacing: 6), count: columnsFor(cameras.count))
        return ScrollView {
            // A screen share spans the whole row, above the grid of cameras.
            ForEach(screens) { tile in
                TileView(tile: tile, fit: .fit)
                    .aspectRatio(16 / 9, contentMode: .fit)
                    .onTapGesture { model.tap(tile.id) }
            }
            // Keyed by tile id: a tile keeps its video view when someone else joins.
            LazyVGrid(columns: columns, spacing: 6) {
                ForEach(cameras) { tile in
                    TileView(tile: tile, fit: .fill)
                        .aspectRatio(3 / 4, contentMode: .fit)
                        .onTapGesture { model.tap(tile.id) }
                }
            }
        }
    }

    @ViewBuilder private var buttons: some View {
        HStack(spacing: 8) {
            if model.connected {
                Button { Task { await model.toggle(.microphone) } } label: {
                    Label(model.micMuted ? "Unmute" : "Mute", systemImage: model.micMuted ? "mic.slash.fill" : "mic.fill")
                }
                Button { Task { await model.toggle(.camera) } } label: {
                    Label(model.cameraOff ? "Camera on" : "Camera off", systemImage: model.cameraOff ? "video.slash.fill" : "video.fill")
                }
                Button { Task { await model.switchCamera() } } label: {
                    Label("Switch", systemImage: "arrow.triangle.2.circlepath.camera")
                }
                Button { Task { await model.toggleScreenShare() } } label: {
                    Label(model.sharing ? "Stop sharing" : "Share screen", systemImage: model.sharing ? "rectangle.on.rectangle.slash" : "rectangle.on.rectangle")
                }
            }
            Button(role: .destructive) {
                Task {
                    await model.leave()
                    onClose()
                }
            } label: {
                Label(model.ended ? "Back" : "Leave", systemImage: model.ended ? "chevron.backward" : "phone.down.fill")
            }
        }
        .labelStyle(.iconOnly)
        .font(.title3)
        .buttonStyle(.bordered)
    }
}

struct TileView: View {
    let tile: Tile
    let fit: VideoView.Fit

    var body: some View {
        ZStack(alignment: .bottomLeading) {
            if let track = tile.track {
                // The SDK's VideoView in a UIViewRepresentable. Your own camera is mirrored by itself.
                TrackVideoView(track: track, fit: fit)
            } else {
                Color(white: 0.2)
                Text(String(tile.name.prefix(1)).uppercased())
                    .font(.system(size: 36, weight: .semibold)).foregroundStyle(.white)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            Text(tile.micMuted ? "\(tile.name) (muted)" : tile.name)
                .font(.caption).padding(4)
                .background(.black.opacity(0.5)).foregroundStyle(.white)
                .clipShape(RoundedRectangle(cornerRadius: 4)).padding(4)
        }
        .background(Color.black)
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityLabel(tile.name)
    }
}
