import AudioSessionCore
import SwiftUI

struct JoinView: View {
    let call: CallModel
    let session: AudioSessionManager

    // Launch arguments (-passcode, -room, -name, -style voice, -autoJoin YES)
    // fill the form for a run from the terminal; see "Test" in the README.
    @State private var passcode = UserDefaults.standard.string(forKey: "passcode") ?? ""
    @State private var room = UserDefaults.standard.string(forKey: "room") ?? "demo"
    @State private var name = UserDefaults.standard.string(forKey: "name") ?? ""
    @State private var style = CallStyle(rawValue: UserDefaults.standard.string(forKey: "style") ?? "") ?? .video

    var body: some View {
        Form {
            Section("Call") {
                SecureField("Passcode", text: $passcode)
                TextField("Room", text: $room).textInputAutocapitalization(.never).autocorrectionDisabled()
                TextField("Your name", text: $name)
            }
            Section("Audio session") {
                Picker("Style", selection: $style) {
                    Text("Video call (speaker)").tag(CallStyle.video)
                    Text("Voice call (earpiece)").tag(CallStyle.voice)
                }
                let plan = sessionPlan(style)
                Text("\(plan.category), \(plan.mode), \(plan.options.joined(separator: ", "))")
                    .font(.footnote).foregroundStyle(.secondary)
            }
            Button(call.joining ? "Joining..." : "Join") { join() }
                .disabled(call.joining || passcode.isEmpty)
            if let error = call.error ?? session.problem {
                Text(error).foregroundStyle(.red)
            }
        }
        .task {
            if UserDefaults.standard.bool(forKey: "autoJoin") { join() }
        }
    }

    private func join() {
        Task { await call.join(passcode: passcode, room: room, name: name, style: style, session: session) }
    }
}
