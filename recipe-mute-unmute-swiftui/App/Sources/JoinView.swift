import SwiftUI

struct JoinView: View {
    let call: CallModel

    // Launch arguments (-passcode, -room, -name, -autoJoin YES) fill the form
    // for a run from the terminal; see "Test" in the README.
    @State private var passcode = UserDefaults.standard.string(forKey: "passcode") ?? ""
    @State private var room = UserDefaults.standard.string(forKey: "room") ?? "demo"
    @State private var name = UserDefaults.standard.string(forKey: "name") ?? ""

    var body: some View {
        Form {
            Section("Call") {
                SecureField("Passcode (guest or host)", text: $passcode)
                TextField("Room", text: $room).textInputAutocapitalization(.never).autocorrectionDisabled()
                TextField("Your name", text: $name)
                Button(call.joining ? "Joining..." : "Join") { join() }
                    .disabled(call.joining || passcode.isEmpty)
            }
            if let error = call.error {
                Text(error).foregroundStyle(.red)
            }
        }
        .task {
            if UserDefaults.standard.bool(forKey: "autoJoin") { join() }
        }
    }

    private func join() {
        Task { await call.join(passcode: passcode, room: room, name: name) }
    }
}
