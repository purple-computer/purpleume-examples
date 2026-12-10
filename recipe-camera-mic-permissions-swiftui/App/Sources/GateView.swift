import PermissionsCore
import SwiftUI

/// The screen before the call: one line from the gate state and the buttons
/// that fit it. It reads the answers again whenever the app becomes active,
/// so coming back from Settings updates it without a prompt.
struct GateView: View {
    let permissions: PermissionModel
    let call: CallModel
    @Environment(\.scenePhase) private var scenePhase

    // Launch arguments (-passcode, -room, -name, -autoJoin YES) fill the form
    // for a run from the terminal; see "Test" in the README.
    @State private var passcode = UserDefaults.standard.string(forKey: "passcode") ?? ""
    @State private var room = UserDefaults.standard.string(forKey: "room") ?? "demo"
    @State private var name = UserDefaults.standard.string(forKey: "name") ?? ""

    var body: some View {
        let gate = permissions.gate
        Form {
            Section("Call") {
                SecureField("Passcode", text: $passcode)
                TextField("Room", text: $room).textInputAutocapitalization(.never).autocorrectionDisabled()
                TextField("Your name", text: $name)
            }
            Section("Camera and microphone") {
                Text(gate.message)
                LabeledContent("Camera", value: permissions.camera.rawValue)
                LabeledContent("Microphone", value: permissions.microphone.rawValue)
                if gate == .ask {
                    Button("Continue") { Task { await permissions.request() } }
                }
                if gate.offersSettings {
                    Button("Open Settings") { permissions.openSettings() }
                }
                if gate.canJoin {
                    Button(gate == .ready ? "Join" : "Join with microphone only") { join(gate) }
                        .disabled(call.joining || passcode.isEmpty)
                }
            }
            if let error = call.error {
                Text(error).foregroundStyle(.red)
            }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { permissions.refresh() }
        }
        .task {
            if UserDefaults.standard.bool(forKey: "autoJoin"), gate.canJoin { join(gate) }
        }
    }

    private func join(_ gate: Gate) {
        Task { await call.join(passcode: passcode, room: room, name: name, gate: gate) }
    }
}
