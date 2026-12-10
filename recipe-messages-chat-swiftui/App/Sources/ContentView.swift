// The join form, a strip of video, the list of lines and the composer.
import ChatCore
import PurpleumeRTC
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
    @State private var room = UserDefaults.standard.string(forKey: "room") ?? "chat-demo"
    @State private var name = UserDefaults.standard.string(forKey: "name") ?? "iPhone"

    var body: some View {
        Form {
            Section("Text chat") {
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
    @State private var draft = ""
    @State private var autoSent = false

    var body: some View {
        // purpleume:excerpt start
        // messagesState is @Published: the composer follows it.
        let state = ChatState(rawValue: room.messagesState.rawValue) ?? .off
        let allowed = local.permissions.canSendMessages
        // purpleume:excerpt end
        VStack(spacing: 8) {
            HStack {
                Text(room.name).font(.headline)
                Spacer()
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
            ScrollViewReader { proxy in
                List(model.lines) { line in
                    LineRow(line: line).id(line.id)
                }
                .listStyle(.plain)
                // Follow the newest line.
                .onChange(of: model.lines.last?.id) { _, id in
                    if let id { withAnimation { proxy.scrollTo(id, anchor: .bottom) } }
                }
            }
            HStack {
                TextField(composerHint(state, allowed: allowed), text: $draft)
                    .textFieldStyle(.roundedBorder)
                    .submitLabel(.send)
                    .onSubmit(send)
                Button("Send", action: send)
                    .disabled(!canSend(state, allowed: allowed) || draftError(draft) != nil)
            }
            .disabled(!canSend(state, allowed: allowed))
        }
        .padding()
        .task(id: room.messagesState) {
            // For scripted runs: -autoSend "text" sends one line once the chat is open.
            if room.messagesState == .open, !autoSent, let text = UserDefaults.standard.string(forKey: "autoSend") {
                autoSent = true
                await model.send(text)
            }
        }
    }

    private func send() {
        let text = draft
        guard draftError(text) == nil else { return }
        draft = ""
        Task { await model.send(text) }
    }
}

struct LineRow: View {
    let line: ChatLine

    var body: some View {
        VStack(alignment: line.mine ? .trailing : .leading, spacing: 2) {
            Text("\(line.from) · \(timeOf(line.at))\(statusText)").font(.caption2).foregroundStyle(.secondary)
            Text(line.text)
                .padding(8)
                .background(line.mine ? Color.accentColor.opacity(0.2) : Color.gray.opacity(0.15), in: RoundedRectangle(cornerRadius: 10))
        }
        .frame(maxWidth: .infinity, alignment: line.mine ? .trailing : .leading)
        .listRowSeparator(.hidden)
    }

    private var statusText: String {
        switch line.status {
        case .sending: return " · sending"
        case .failed: return " · not sent"
        case .sent, .received: return ""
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
