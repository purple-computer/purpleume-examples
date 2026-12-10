// The join form, the tiles with their caption, card or badge, your own
// status line and the list of moderation events.
import ModerationCore
import PurpleumeRTC
import SwiftUI

struct ContentView: View {
    @ObservedObject var model: CallModel

    var body: some View {
        if let room = model.room {
            CallScreen(model: model, room: room)
        } else {
            JoinForm(model: model)
        }
    }
}

struct JoinForm: View {
    @ObservedObject var model: CallModel
    // Launch arguments (-passcode, -room, -name, -autoJoin YES) fill the form for scripted runs.
    @State private var passcode = UserDefaults.standard.string(forKey: "passcode") ?? ""
    @State private var room = UserDefaults.standard.string(forKey: "room") ?? "moderation-demo"
    @State private var name = UserDefaults.standard.string(forKey: "name") ?? "iPhone"

    var body: some View {
        Form {
            Section("Moderation on tiles") {
                SecureField("Passcode", text: $passcode)
                TextField("Room", text: $room).textInputAutocapitalization(.never).autocorrectionDisabled()
                TextField("Your name", text: $name)
                Button(model.busy ? "Joining..." : "Join") { Task { await model.join(passcode: passcode, roomName: room, name: name) } }
                    .disabled(model.busy || passcode.isEmpty || room.isEmpty || name.isEmpty)
            }
            if !model.status.isEmpty { Text(model.status).foregroundStyle(.secondary) }
        }
        .task {
            if UserDefaults.standard.bool(forKey: "autoJoin") { await model.join(passcode: passcode, roomName: room, name: name) }
        }
    }
}

struct CallScreen: View {
    @ObservedObject var model: CallModel
    @ObservedObject var room: Room

    private let columns = [GridItem(.adaptive(minimum: 160), spacing: 8)]

    var body: some View {
        VStack(spacing: 8) {
            HStack {
                Text(room.name).font(.headline)
                Spacer()
                Button("Leave", role: .destructive) { Task { await model.leave() } }
            }
            Text(model.ownStatus).font(.footnote).frame(maxWidth: .infinity, alignment: .leading)
            if !model.status.isEmpty { Text(model.status).font(.footnote).foregroundStyle(.secondary) }
            ScrollView {
                LazyVGrid(columns: columns, spacing: 8) {
                    ForEach(model.tiles) { tile in
                        ModeratedTile(tile: tile)
                    }
                }
            }
            List(Array(model.lines.enumerated()), id: \.offset) { _, line in
                Text(line).font(.caption)
            }
            .listStyle(.plain)
            .frame(height: 140)
            .overlay { if model.lines.isEmpty { Text("Moderation events appear here").font(.caption).foregroundStyle(.secondary) } }
        }
        .padding()
    }
}

struct ModeratedTile: View {
    let tile: VideoTileState

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ZStack {
                // The SDK blurs this view for `blur` and shows its placeholder for `block`.
                TrackVideoView(track: tile.track)
                switch tile.overlay {
                case .caption(let text):
                    // Words on top of the SDK's blur stay sharp.
                    Label(text, systemImage: "eye.slash").font(.caption).padding(6)
                        .background(.black.opacity(0.6), in: Capsule()).foregroundStyle(.white)
                case .card(let title, let detail):
                    VStack(spacing: 4) {
                        Image(systemName: "hand.raised.fill").font(.title2)
                        Text(title).font(.headline)
                        Text(detail).font(.caption).multilineTextAlignment(.center)
                    }
                    .padding()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background(Color.black.opacity(0.85))
                    .foregroundStyle(.white)
                case .badge, .none:
                    EmptyView()
                }
            }
            .frame(maxWidth: .infinity)
            .aspectRatio(3 / 4, contentMode: .fit)
            .background(Color.gray.opacity(0.3))
            .clipShape(RoundedRectangle(cornerRadius: 8))
            .overlay(alignment: .bottomLeading) {
                Text(tile.name).font(.caption).padding(4).background(.black.opacity(0.5)).foregroundStyle(.white).padding(6)
            }
            if case .badge(let text) = tile.overlay {
                Label(text, systemImage: text == "Checked" ? "checkmark.shield" : "shield.slash").font(.caption2).foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
    }
}
