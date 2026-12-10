// The join form, a strip of video, and the List of members with their
// microphone, camera and connection.
import PurpleumeRTC
import RosterCore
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
    @State private var room = UserDefaults.standard.string(forKey: "room") ?? "list-demo"
    @State private var name = UserDefaults.standard.string(forKey: "name") ?? "iPhone"

    var body: some View {
        Form {
            Section("Participant list") {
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

    var body: some View {
        VStack(spacing: 8) {
            HStack {
                Text(room.name).font(.headline)
                Spacer()
                Button(model.micMuted ? "Unmute" : "Mute") { Task { await model.toggleMicrophone() } }.buttonStyle(.bordered)
                Button("Leave", role: .destructive) { Task { await model.leave() } }
            }
            ScrollView(.horizontal) {
                HStack(spacing: 8) {
                    VideoBox(label: "You", track: local.getPublication(.camera)?.track)
                    ForEach(room.remoteParticipants.values.sorted { $0.identity < $1.identity }, id: \.identity) { participant in
                        RemoteBox(participant: participant)
                    }
                }
            }
            .frame(height: 160)
            if !model.status.isEmpty { Text(model.status).font(.footnote).foregroundStyle(.secondary) }
            List {
                // purpleume:excerpt start
                // Rows are values keyed by identity: only the rows that changed are redrawn.
                Section("In the call (\(model.members.count))") {
                    ForEach(model.members) { member in
                        MemberRow(member: member)
                    }
                }
                // purpleume:excerpt end
                if !model.leaves.isEmpty {
                    Section("Left") {
                        ForEach(Array(model.leaves.prefix(20).enumerated()), id: \.offset) { _, line in
                            Text(line).font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                }
            }
            .opacity(model.reconnecting ? 0.4 : 1)
            .overlay { if model.reconnecting { ProgressView("Reconnecting...") } }
        }
        .padding()
    }
}

struct MemberRow: View {
    let member: Member

    var body: some View {
        HStack {
            Text(member.name + (member.isLocal ? " (you)" : ""))
            Spacer()
            Image(systemName: icon(member.microphone, on: "mic.fill", muted: "mic.slash.fill"))
            Image(systemName: icon(member.camera, on: "video.fill", muted: "video.slash.fill"))
            Circle().fill(color(member.quality)).frame(width: 10, height: 10)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(rowLabel(member))
    }

    private func icon(_ media: Media, on: String, muted: String) -> String {
        switch media {
        case .on: return on
        case .muted: return muted
        case .off: return "minus"
        }
    }

    private func color(_ quality: String) -> Color {
        switch quality {
        case "excellent", "good": return .green
        case "poor": return .orange
        default: return .red
        }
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
            .frame(width: 120, height: 160)
            .background(Color.gray.opacity(0.3))
            .clipShape(RoundedRectangle(cornerRadius: 8))
            .overlay(alignment: .bottomLeading) {
                Text(label).font(.caption).padding(4).background(.black.opacity(0.5)).foregroundStyle(.white).padding(6)
            }
    }
}
