// An anonymous random voice chat in SwiftUI with the purpleUMe iOS SDK. The
// rules come first; once accepted, the call screen. The server in server/
// pairs people and signs voice-only tokens; the API key secret never reaches
// the app.
import SwiftUI

@main
struct RandomVoiceApp: App {
    @State private var model = VoiceModel()
    @AppStorage("acceptedRules") private var acceptedRules = false

    init() {
        #if DEBUG
        // An automated run (SIMCTL_CHILD_VOICE_AUTOSTART=1) skips the rules screen.
        if ProcessInfo.processInfo.environment["VOICE_AUTOSTART"] == "1" {
            UserDefaults.standard.set(true, forKey: "acceptedRules")
        }
        #endif
    }

    var body: some Scene {
        WindowGroup {
            if acceptedRules {
                VoiceView(model: model)
            } else {
                RulesView { acceptedRules = true }
            }
        }
    }
}

/// A placeholder for your terms of use and age check.
struct RulesView: View {
    let onAccept: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Random voice").font(.title.bold())
            Text("You talk with a stranger, by voice only, under a random nickname. Be kind. Tap Report if someone is not.")
            Text("Replace this screen with your terms of use and the age check the law requires where you operate.")
                .foregroundStyle(.secondary)
            Button("I agree", action: onAccept).buttonStyle(.borderedProminent)
            Spacer()
        }
        .padding()
    }
}
