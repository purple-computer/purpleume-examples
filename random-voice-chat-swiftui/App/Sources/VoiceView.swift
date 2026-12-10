// The call: both nicknames in their colours, who is muted, and Talk, Mute,
// Next, Report and Stop. Everything shown comes from VoiceModel. There is no
// video view: the stranger's voice plays as soon as its track is subscribed.
import SwiftUI
import UIKit
import VoiceCore

struct VoiceView: View {
    let model: VoiceModel

    var body: some View {
        VStack(spacing: 20) {
            Spacer()
            switch model.phase {
            case .idle:
                Button("Talk") { Task { await model.talk() } }
                    .buttonStyle(.borderedProminent).controlSize(.large)
            case .searching:
                ProgressView()
                Text("Looking for someone...")
            case .talking:
                if let me = model.me { Person(voice: me) }
                if let stranger = model.stranger { Person(voice: stranger) } else { Text("Connecting to the stranger...") }
                HStack {
                    Button(model.mutedByMe ? "Unmute" : "Mute") { Task { await model.toggleMute() } }
                        .buttonStyle(.bordered)
                    Button("Next") { model.next() }.buttonStyle(.borderedProminent)
                    Button("Report") { model.report() }.buttonStyle(.bordered)
                }
            }
            if model.phase != .idle {
                Button("Stop") { model.stop() }
            }
            if !model.note.isEmpty {
                Text(model.note).multilineTextAlignment(.center)
                if model.note.contains("Settings") {
                    Button("Open Settings") {
                        if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                    }
                }
            }
            Spacer()
        }
        .padding()
        .onAppear(perform: talkForTests)
    }

    /// Debug builds only: `xcrun simctl launch` with SIMCTL_CHILD_VOICE_AUTOSTART=1
    /// taps Talk once, for a test without tapping.
    private func talkForTests() {
        #if DEBUG
        guard !TestLaunch.used else { return }
        TestLaunch.used = true
        if ProcessInfo.processInfo.environment["VOICE_AUTOSTART"] == "1" { Task { await model.talk() } }
        #endif
    }
}

/// A coloured circle with the first letter, the nickname, and whether they are heard.
private struct Person: View {
    let voice: Voice

    var body: some View {
        HStack(spacing: 12) {
            Circle()
                .fill(color(colourValue(voice.colour)))
                .frame(width: 48, height: 48)
                .overlay(Text(String(voice.name.prefix(1))).foregroundStyle(.white).font(.title3.bold()))
            VStack(alignment: .leading) {
                Text(voice.name).font(.headline)
                Text(voice.muted ? "(muted)" : voice.hearing ? "On the call" : "Joining...")
                    .font(.subheadline).foregroundStyle(.secondary)
            }
            Spacer()
        }
        .accessibilityElement(children: .combine)
    }

    private func color(_ rgb: UInt32) -> Color {
        Color(red: Double((rgb >> 16) & 0xff) / 255, green: Double((rgb >> 8) & 0xff) / 255, blue: Double(rgb & 0xff) / 255)
    }
}

#if DEBUG
/// The launch environment taps Talk once, not again after Stop.
@MainActor private enum TestLaunch {
    static var used = false
}
#endif
