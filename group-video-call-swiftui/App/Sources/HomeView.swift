// The meeting id and your name; for the host, the passcode and New meeting.
import MeetingCore
import SwiftUI
import UIKit

struct HomeView: View {
    let api: MeetingAPI
    let onJoined: (Attendee) -> Void

    @State private var meetingId = ""
    @AppStorage("name") private var name = ""
    @State private var passcode = ""
    @State private var status = ""
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Join a meeting") {
                    TextField("Meeting id", text: $meetingId)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    TextField("Your name", text: $name)
                        .textContentType(.name)
                    Button("Join") { Task { await join(meetingId, name) } }
                        .disabled(busy || meetingId.trimmingCharacters(in: .whitespaces).isEmpty || name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
                Section("Host") {
                    SecureField("Host passcode", text: $passcode)
                    Button("New meeting") { Task { await newMeeting() } }
                        .disabled(busy || passcode.isEmpty)
                }
                if !status.isEmpty {
                    Section { Text(status) }
                }
            }
            .navigationTitle("Meetings")
        }
        .onAppear(perform: prefillForTests)
    }

    private func newMeeting() async {
        busy = true
        defer { busy = false }
        do {
            meetingId = try await api.newMeeting(passcode: passcode)
            UIPasteboard.general.string = meetingId
            status = "New meeting. The id is copied: send it around, then join."
        } catch {
            status = (error as? APIError)?.message ?? error.localizedDescription
        }
    }

    private func join(_ id: String, _ name: String) async {
        busy = true
        defer { busy = false }
        status = ""
        do {
            onJoined(try await api.join(meetingId: id, name: name.trimmingCharacters(in: .whitespaces)))
        } catch {
            status = (error as? APIError)?.message ?? error.localizedDescription
        }
    }

    /// Debug builds only: `xcrun simctl launch` can fill the form and join, for a
    /// test without tapping (SIMCTL_CHILD_MEETING_ID, _CALL_NAME, _CALL_AUTOJOIN=1).
    private func prefillForTests() {
        #if DEBUG
        guard !TestLaunch.used else { return }
        TestLaunch.used = true
        let env = ProcessInfo.processInfo.environment
        let given = (env["MEETING_ID"] ?? meetingId, env["CALL_NAME"] ?? name)
        (meetingId, name) = given
        if env["CALL_AUTOJOIN"] == "1", !given.0.isEmpty, !given.1.isEmpty {
            Task { await join(given.0, given.1) }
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
