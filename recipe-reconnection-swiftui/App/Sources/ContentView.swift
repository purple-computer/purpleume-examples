// The join form with the end of the last call and Rejoin, and the call with
// the reconnecting banner and the dimmed video.
import PurpleumeRTC
import ReconnectCore
import SwiftUI

struct ContentView: View {
    @ObservedObject var model: CallModel

    var body: some View {
        if let room = model.room {
            CallScreen(model: model, room: room, local: room.localParticipant)
        } else {
            JoinForm(model: model)
        }
    }
}

struct JoinForm: View {
    @ObservedObject var model: CallModel
    // Launch arguments (-passcode, -room, -name, -autoJoin YES) fill the form for scripted runs.
    @State private var passcode = UserDefaults.standard.string(forKey: "passcode") ?? ""
    @State private var room = UserDefaults.standard.string(forKey: "room") ?? "reconnect-demo"
    @State private var name = UserDefaults.standard.string(forKey: "name") ?? "iPhone"

    var body: some View {
        Form {
            if let end = model.end {
                Section(end.title) {
                    if !end.body.isEmpty { Text(end.body) }
                    if end.canRejoin { Button("Rejoin") { Task { await model.rejoin() } }.disabled(model.busy) }
                    if end.networkTest, let url = URL(string: "https://purpleume.com/network-test/") {
                        Link("Run the network test", destination: url)
                    }
                }
            }
            Section("Reconnection") {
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
    @ObservedObject var local: LocalParticipant

    private let columns = [GridItem(.adaptive(minimum: 160), spacing: 8)]

    var body: some View {
        VStack(spacing: 8) {
            HStack {
                Text(room.name).font(.headline)
                Text(room.state.rawValue).font(.caption).foregroundStyle(.secondary)
                Spacer()
                Button("Leave", role: .destructive) { Task { await model.leave() } }
            }
            if let banner = model.banner {
                Label(banner, systemImage: "wifi.exclamationmark")
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(10)
                    .background(.orange.opacity(0.25), in: RoundedRectangle(cornerRadius: 8))
            }
            if let back = model.backLine {
                Label(back, systemImage: "checkmark.circle").frame(maxWidth: .infinity, alignment: .leading)
            }
            if !model.status.isEmpty { Text(model.status).font(.footnote).foregroundStyle(.secondary) }
            ScrollView {
                LazyVGrid(columns: columns, spacing: 8) {
                    VideoBox(label: "You", track: local.getPublication(.camera)?.track)
                    ForEach(room.remoteParticipants.values.sorted { $0.identity < $1.identity }, id: \.identity) { participant in
                        RemoteBox(participant: participant)
                    }
                }
                // Dim the video while the SDK reconnects: the last frames are stale.
                .overlay { if room.state == .reconnecting { Color.black.opacity(0.5).allowsHitTesting(false) } }
            }
        }
        .padding()
    }
}

struct RemoteBox: View {
    @ObservedObject var participant: RemoteParticipant

    var body: some View {
        if let camera = participant.getPublication(.camera) {
            RemoteVideo(label: participant.name ?? participant.identity, publication: camera)
        } else {
            VideoBox(label: participant.name ?? participant.identity, track: nil)
        }
    }
}

struct RemoteVideo: View {
    let label: String
    @ObservedObject var publication: RemoteTrackPublication

    var body: some View { VideoBox(label: label, track: publication.track) }
}

struct VideoBox: View {
    let label: String
    let track: Track?

    var body: some View {
        TrackVideoView(track: track)
            // After a new session the track sids change: a new view for the new track.
            .id(track?.sid)
            .frame(maxWidth: .infinity)
            .aspectRatio(3 / 4, contentMode: .fit)
            .background(Color.gray.opacity(0.3))
            .clipShape(RoundedRectangle(cornerRadius: 8))
            .overlay(alignment: .bottomLeading) {
                Text(label).font(.caption).padding(4).background(.black.opacity(0.5)).foregroundStyle(.white).padding(6)
            }
    }
}
