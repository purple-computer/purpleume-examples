// The chat screen: the other person large, you in a corner, the moderation
// notices, the text chat, and Start, Next, Report and Stop. Everything shown
// comes from ChatModel.
import PurpleumeRTC
import SwiftUI
import UIKit

struct ChatView: View {
    let model: ChatModel
    @State private var typed = ""

    var body: some View {
        VStack(spacing: 8) {
            ZStack(alignment: .topTrailing) {
                ZStack(alignment: .bottomLeading) {
                    if let video = model.peerVideo {
                        // The SDK blurs or covers a flagged video by itself.
                        TrackVideoView(track: video, fit: .fill)
                    } else {
                        Color(white: 0.15)
                    }
                    if let notice = model.peerNotice { Notice(text: notice) }
                }
                if let mine = model.myVideo {
                    ZStack(alignment: .bottomLeading) {
                        TrackVideoView(track: mine, fit: .fill)
                        if let notice = model.myNotice { Notice(text: notice) }
                    }
                    .frame(width: 110, height: 150)
                    .clipShape(RoundedRectangle(cornerRadius: 10))
                    .padding(8)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 12))
            .frame(maxHeight: .infinity)

            Text(model.status).font(.footnote).frame(maxWidth: .infinity, alignment: .leading)
            if model.status.contains("Settings") {
                Button("Open Settings") {
                    if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                }
            }

            HStack {
                switch model.phase {
                case .idle, .banned:
                    Button("Start") { Task { await model.start() } }
                        .buttonStyle(.borderedProminent)
                        .disabled(model.phase == .banned)
                case .searching:
                    Button("Stop") { model.stop() }.buttonStyle(.bordered)
                case .connecting, .talking:
                    Button("Next") { model.next() }.buttonStyle(.borderedProminent)
                    Button("Report") { model.report() }.buttonStyle(.bordered).disabled(model.phase != .talking)
                    Button("Stop") { model.stop() }.buttonStyle(.bordered)
                }
            }

            ScrollViewReader { proxy in
                List(model.lines) { line in
                    Text((line.mine ? "You: " : "Them: ") + line.text).font(.callout).id(line.id)
                }
                .listStyle(.plain)
                .frame(height: 110)
                .onChange(of: model.lines.count) {
                    if let last = model.lines.last { proxy.scrollTo(last.id) }
                }
            }
            HStack {
                TextField("Type a message", text: $typed)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit(send)
                Button("Send", action: send)
                    .disabled(!model.canSend || typed.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        .padding()
        .onAppear(perform: startForTests)
    }

    private func send() {
        guard model.canSend else { return }
        let text = typed
        typed = ""
        Task { await model.send(text) }
    }

    /// Debug builds only: `xcrun simctl launch` with SIMCTL_CHILD_CHAT_AUTOSTART=1
    /// taps Start once, for a test without tapping.
    private func startForTests() {
        #if DEBUG
        guard !TestLaunch.used else { return }
        TestLaunch.used = true
        if ProcessInfo.processInfo.environment["CHAT_AUTOSTART"] == "1" { Task { await model.start() } }
        #endif
    }
}

private struct Notice: View {
    let text: String

    var body: some View {
        Text(text).font(.caption).foregroundStyle(.white)
            .padding(6).background(.black.opacity(0.8)).padding(8)
    }
}

#if DEBUG
/// The launch environment starts the search once, not again after Stop.
@MainActor private enum TestLaunch {
    static var used = false
}
#endif
