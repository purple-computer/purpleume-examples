// The call: the other person large and you small in a corner, the notices
// moderation needs, and Mute, Video off, Report and End.
import DatingCore
import PurpleumeRTC
import SwiftUI

struct CallView: View {
    let model: PhoneModel
    let call: CallInfo
    @State private var confirmReport = false

    var body: some View {
        VStack(spacing: 8) {
            Text(model.callStatus).font(.footnote).foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
            ZStack(alignment: .topTrailing) {
                VideoTile(track: model.peerVideo, label: call.peer.name, notice: model.peerNotice)
                // Your own video is moderated too; the SDK blurs or covers your preview the same way.
                VideoTile(track: model.myVideo, label: "You", notice: model.myNotice)
                    .frame(width: 110, height: 160)
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(.white, lineWidth: 2))
                    .padding(10)
            }
            HStack(spacing: 12) {
                Button { Task { await model.toggle(.microphone) } } label: {
                    Label(model.micMuted ? "Unmute" : "Mute", systemImage: model.micMuted ? "mic.slash.fill" : "mic.fill")
                }
                Button { Task { await model.toggle(.camera) } } label: {
                    Label(model.cameraMuted ? "Video on" : "Video off", systemImage: model.cameraMuted ? "video.slash.fill" : "video.fill")
                }
                Button { confirmReport = true } label: {
                    Label("Report", systemImage: "exclamationmark.bubble.fill")
                }
                .tint(.orange)
                Button(role: .destructive) { Task { await model.end(call) } } label: {
                    Label("End", systemImage: "phone.down.fill")
                }
                .tint(.red)
            }
            .labelStyle(.iconOnly).font(.title2).buttonStyle(.bordered)
        }
        .confirmationDialog("Report \(call.peer.name)?", isPresented: $confirmReport, titleVisibility: .visible) {
            Button("Report and end the call", role: .destructive) { Task { await model.report(call) } }
        } message: {
            Text("The call ends and \(call.peer.name) cannot call you again.")
        }
    }
}

struct VideoTile: View {
    let track: Track?
    let label: String
    let notice: String?

    var body: some View {
        ZStack(alignment: .bottomLeading) {
            if let track {
                TrackVideoView(track: track, fit: .fill)
            } else {
                Color(white: 0.2)
            }
            VStack(alignment: .leading, spacing: 4) {
                if let notice { Text(notice).font(.caption).bold() }
                Text(label).font(.caption)
            }
            .padding(6).background(.black.opacity(0.5)).foregroundStyle(.white)
            .clipShape(RoundedRectangle(cornerRadius: 6)).padding(6)
        }
        .clipShape(RoundedRectangle(cornerRadius: 12))
    }
}
