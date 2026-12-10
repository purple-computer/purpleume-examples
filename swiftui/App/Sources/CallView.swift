// The call: a tile per person in a LazyVGrid, and Mute, Video off, Flip and
// End at the bottom. Everything shown comes from CallModel.
import CallCore
import PurpleumeRTC
import SwiftUI

struct CallView: View {
    let model: CallModel

    var body: some View {
        VStack(spacing: 8) {
            HStack {
                Text(model.roomName).font(.headline)
                Spacer()
                if model.reconnecting {
                    Label("Reconnecting...", systemImage: "wifi.exclamationmark")
                        .font(.caption).foregroundStyle(.orange)
                }
            }
            if let status = model.status {
                Text(status).font(.footnote).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            GeometryReader { geo in
                let columns = gridColumns(tiles: model.tiles.count)
                let rows = (model.tiles.count + columns - 1) / columns
                // Two people share the screen; from three on, two columns and up to three rows in view.
                let height = max((geo.size.height - 8 * CGFloat(max(min(rows, 3) - 1, 0))) / CGFloat(max(min(rows, 3), 1)), 120)
                ScrollView {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: columns), spacing: 8) {
                        // Keyed by identity: a tile keeps its video view when someone else joins.
                        ForEach(model.tiles) { tile in
                            TileView(tile: tile).frame(height: height)
                        }
                    }
                }
            }
            HStack(spacing: 12) {
                CallButton(model.micMuted ? "Unmute" : "Mute", systemImage: model.micMuted ? "mic.slash.fill" : "mic.fill") {
                    await model.toggleMicrophone()
                }
                CallButton(model.cameraMuted ? "Video on" : "Video off", systemImage: model.cameraMuted ? "video.slash.fill" : "video.fill") {
                    await model.toggleCamera()
                }
                CallButton("Flip", systemImage: "arrow.triangle.2.circlepath.camera") {
                    await model.switchCamera()
                }
                CallButton("End", systemImage: "phone.down.fill", role: .destructive) {
                    await model.leave()
                }
            }
        }
        .padding()
    }
}

struct TileView: View {
    let tile: Tile

    var body: some View {
        ZStack(alignment: .bottomLeading) {
            if let video = tile.video, !tile.videoMuted {
                // The SDK's VideoView in a UIViewRepresentable. Your own camera is mirrored by itself.
                TrackVideoView(track: video, fit: .fill)
            } else {
                Color(white: 0.2)
                Text(String(tile.name.prefix(1)).uppercased())
                    .font(.system(size: 44, weight: .semibold)).foregroundStyle(.white)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            HStack(spacing: 4) {
                if tile.audioMuted { Image(systemName: "mic.slash.fill") }
                Text(tile.name)
            }
            .font(.caption).padding(6)
            .background(.black.opacity(0.5)).foregroundStyle(.white)
            .clipShape(RoundedRectangle(cornerRadius: 6)).padding(6)
        }
        .clipShape(RoundedRectangle(cornerRadius: 12))
        .accessibilityElement(children: .combine)
        .accessibilityLabel(tile.name)
    }
}

struct CallButton: View {
    let title: String
    let systemImage: String
    let role: ButtonRole?
    let action: () async -> Void

    init(_ title: String, systemImage: String, role: ButtonRole? = nil, action: @escaping () async -> Void) {
        self.title = title
        self.systemImage = systemImage
        self.role = role
        self.action = action
    }

    var body: some View {
        Button(role: role) {
            Task { await action() }
        } label: {
            Label(title, systemImage: systemImage)
                .labelStyle(.iconOnly).font(.title2).frame(maxWidth: .infinity, minHeight: 44)
        }
        .buttonStyle(.bordered)
        .tint(role == .destructive ? .red : nil)
        .accessibilityLabel(title)
    }
}
