// Video calls between matches in a SwiftUI dating app: ringing, Accept and
// Decline, the call with End and Report. The server in server/ decides who
// may call whom and mints the tokens; purpleUMe checks every video and blurs
// or hides what it flags.
import DatingCore
import SwiftUI

@main
struct DatingCallApp: App {
    @State private var model = PhoneModel()

    var body: some Scene {
        WindowGroup {
            ContentView(model: model)
        }
    }
}

struct ContentView: View {
    let model: PhoneModel
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        if let me = model.me {
            VStack(alignment: .leading, spacing: 8) {
                Text("Signed in as \(me.name)").font(.headline)
                if !model.note.isEmpty { Text(model.note).font(.subheadline) }
                screen
            }
            .padding()
            // Ask the server about calls once a second while the app is active:
            // that is how a call rings here, and how the server knows you are
            // still there. In your app, a push notification from your backend
            // can tell a closed app about the call instead.
            .task(id: scenePhase == .active) {
                guard scenePhase == .active else { return }
                while !Task.isCancelled {
                    await model.poll()
                    try? await Task.sleep(for: .seconds(1))
                }
            }
        } else {
            SignInView(model: model)
        }
    }

    @ViewBuilder private var screen: some View {
        let call = model.call
        switch screenFor(call) {
        case .matches:
            List(model.matches) { match in
                HStack {
                    Text(match.name)
                    Spacer()
                    Button("Video call") { Task { await model.ring(match) } }
                        .buttonStyle(.borderedProminent)
                }
            }
            .listStyle(.plain)
        case .incoming:
            Ringing(title: "\(call!.peer.name) is calling") {
                Button("Accept") { Task { await model.accept(call!) } }.buttonStyle(.borderedProminent)
                Button("Decline", role: .destructive) { Task { await model.end(call!) } }.buttonStyle(.bordered)
            }
        case .outgoing:
            Ringing(title: "Calling \(call!.peer.name)...") {
                Button("Cancel", role: .destructive) { Task { await model.end(call!) } }.buttonStyle(.bordered)
            }
        case .inCall:
            CallView(model: model, call: call!)
        }
    }
}

/// A stand-in for your sign-in: be Alex or Sam (see server/lib/users.ts).
struct SignInView: View {
    let model: PhoneModel

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Dating call").font(.title)
            Text("Sign in as one person here, and as the other on a second device.")
            Button("Sign in as Alex") { Task { await model.signIn("alex") } }
                .buttonStyle(.borderedProminent).frame(maxWidth: .infinity)
            Button("Sign in as Sam") { Task { await model.signIn("sam") } }
                .buttonStyle(.borderedProminent).frame(maxWidth: .infinity)
            if !model.note.isEmpty { Text(model.note).foregroundStyle(.red) }
            Spacer()
        }
        .padding(24)
        .onAppear(perform: signInForTests)
    }

    /// Debug builds only: `xcrun simctl launch` can sign in and accept the next
    /// incoming call, for a test without tapping (SIMCTL_CHILD_CALL_USER=alex,
    /// SIMCTL_CHILD_CALL_AUTOACCEPT=1).
    private func signInForTests() {
        #if DEBUG
        let env = ProcessInfo.processInfo.environment
        guard let user = env["CALL_USER"], model.me == nil else { return }
        model.autoAccept = env["CALL_AUTOACCEPT"] == "1"
        Task { await model.signIn(user) }
        #endif
    }
}

struct Ringing<Actions: View>: View {
    let title: String
    @ViewBuilder let actions: Actions

    var body: some View {
        VStack(spacing: 24) {
            Spacer()
            Text(title).font(.title2)
            HStack(spacing: 12) { actions }
            Spacer()
        }
        .frame(maxWidth: .infinity)
    }
}
