// The join screen: the passcode (a stand-in for your sign-in), a name and a
// room name. Two people who type the same room name meet there.
import CallCore
import SwiftUI
import UIKit

struct JoinView: View {
    let model: CallModel

    @State private var passcode = ""
    @AppStorage("name") private var name = ""
    @AppStorage("room") private var room = "standup"

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    SecureField("Passcode", text: $passcode)
                        .textContentType(.password)
                    TextField("Your name", text: $name)
                        .textContentType(.name)
                    TextField("Room", text: $room)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                } footer: {
                    Text("Letters, digits, - and _. Whoever types the same room name joins the same call.")
                }

                Section {
                    Button(model.phase == .joining ? "Joining..." : "Join") { join() }
                        .disabled(!canJoin)
                }

                if let status = model.status {
                    Section {
                        Text(status).foregroundStyle(.red)
                        if status.contains("Settings") {
                            Button("Open Settings") {
                                if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                            }
                        }
                    }
                }
            }
            .navigationTitle("Video call")
        }
        .onAppear(perform: prefillForTests)
    }

    private var canJoin: Bool {
        model.phase == .idle && !passcode.isEmpty
            && !name.trimmingCharacters(in: .whitespaces).isEmpty && isValidRoomName(room)
    }

    private func join() {
        let (passcode, name, room) = (passcode, name.trimmingCharacters(in: .whitespaces), room)
        Task { await model.join(passcode: passcode, name: name, roomName: room) }
    }

    /// Debug builds only: `xcrun simctl launch` can fill the form and join, for a
    /// test without tapping (SIMCTL_CHILD_CALL_PASSCODE, _CALL_NAME, _CALL_ROOM,
    /// _CALL_AUTOJOIN=1).
    private func prefillForTests() {
        #if DEBUG
        guard !TestLaunch.used else { return }
        TestLaunch.used = true
        let env = ProcessInfo.processInfo.environment
        let given = (env["CALL_PASSCODE"] ?? passcode, env["CALL_NAME"] ?? name, env["CALL_ROOM"] ?? room)
        (passcode, name, room) = given
        if env["CALL_AUTOJOIN"] == "1", isValidRoomName(given.2) {
            Task { await model.join(passcode: given.0, name: given.1, roomName: given.2) }
        }
        #endif
    }
}

#if DEBUG
/// The launch environment fills the form once, not again after leaving.
@MainActor private enum TestLaunch {
    static var used = false
}
#endif
