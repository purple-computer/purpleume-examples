// A random video chat in SwiftUI with the purpleUMe iOS SDK. The rules come
// first; once accepted, the chat screen. The server in server/ keeps the
// queue and signs the tokens; the API key secret never reaches the app.
import SwiftUI

@main
struct RandomChatApp: App {
    @State private var model = ChatModel()
    @AppStorage("acceptedRules") private var acceptedRules = false

    init() {
        #if DEBUG
        // An automated run (SIMCTL_CHILD_CHAT_AUTOSTART=1) skips the rules screen.
        if ProcessInfo.processInfo.environment["CHAT_AUTOSTART"] == "1" {
            UserDefaults.standard.set(true, forKey: "acceptedRules")
        }
        #endif
    }

    var body: some Scene {
        WindowGroup {
            if acceptedRules {
                ChatView(model: model)
            } else {
                RulesView { acceptedRules = true }
            }
        }
    }
}

/// A placeholder for your age check and rules.
struct RulesView: View {
    let onContinue: () -> Void
    @State private var adult = false

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("Random chat").font(.title.bold())
            Text("You will be connected by video with a stranger. Be respectful. Nudity, harassment and anything illegal are not allowed. Video is checked by moderation, and people you meet can report you.")
            Toggle("I am an adult and I accept the rules", isOn: $adult)
            Button("Continue", action: onContinue)
                .buttonStyle(.borderedProminent)
                .disabled(!adult)
            Spacer()
        }
        .padding()
    }
}
