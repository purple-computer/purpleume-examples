// The live talks with a name to listen with; for the host, a topic and the passcode.
import AVFoundation
import StageCore
import SwiftUI

struct HomeView: View {
    let api: TalksAPI
    let onOpen: (TalkArgs) -> Void

    @State private var talks: [LiveTalk] = []
    @AppStorage("name") private var name = ""
    @State private var topic = ""
    @State private var passcode = ""
    @State private var status = ""

    var body: some View {
        NavigationStack {
            List {
                Section {
                    TextField("Your name", text: $name).textContentType(.name)
                }
                Section("Live talks") {
                    if talks.isEmpty { Text("No live talks right now.").foregroundStyle(.secondary) }
                    ForEach(talks) { talk in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(talk.topic).font(.headline)
                            Text("On the stage: \(talk.speakers.joined(separator: ", "))").font(.subheadline)
                            Text("\(talk.listeners) listening").font(.caption).foregroundStyle(.secondary)
                            Button("Listen") { Task { await listen(talk.id, name) } }
                                .buttonStyle(.borderedProminent)
                                .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
                        }
                    }
                }
                Section("Host a talk") {
                    TextField("Topic", text: $topic)
                    SecureField("Host passcode", text: $passcode)
                    Button("Start a talk") { Task { await host() } }
                        .disabled(topic.trimmingCharacters(in: .whitespaces).isEmpty || passcode.isEmpty)
                }
                if !status.isEmpty {
                    Section { Text(status).foregroundStyle(.red) }
                }
            }
            .navigationTitle("Live talks")
            .refreshable { await load() }
            .toolbar { Button("Refresh") { Task { await load() } } }
        }
        .task {
            await load()
            prefillForTests()
        }
    }

    private func load() async {
        status = ""
        do {
            talks = try await api.liveTalks()
        } catch {
            status = (error as? APIError)?.message ?? error.localizedDescription
        }
    }

    private func listen(_ talkId: String, _ name: String) async {
        do {
            onOpen(TalkArgs(talkId: talkId, session: try await api.listen(talkId: talkId, name: name.trimmingCharacters(in: .whitespaces))))
        } catch {
            status = (error as? APIError)?.message ?? error.localizedDescription
        }
    }

    private func host() async {
        // The host speaks from the start: ask for the microphone first.
        guard await AVAudioApplication.requestRecordPermission() else {
            status = "Allow the microphone in Settings to host a talk."
            return
        }
        do {
            let session = try await api.hostSignIn(passcode: passcode)
            onOpen(TalkArgs(talkId: try await api.newTalk(hostSession: session), session: session, topic: topic.trimmingCharacters(in: .whitespaces)))
        } catch {
            status = (error as? APIError)?.message ?? error.localizedDescription
        }
    }

    /// Debug builds only: `xcrun simctl launch` can open a talk as a listener, for
    /// a test without tapping (SIMCTL_CHILD_TALK_ID, _CALL_NAME, _CALL_AUTOJOIN=1).
    private func prefillForTests() {
        #if DEBUG
        guard !TestLaunch.used else { return }
        TestLaunch.used = true
        let env = ProcessInfo.processInfo.environment
        if let given = env["CALL_NAME"] { name = given }
        if env["CALL_AUTOJOIN"] == "1", let talkId = env["TALK_ID"], let given = env["CALL_NAME"] {
            Task { await listen(talkId, given) }
        }
        #endif
    }
}

#if DEBUG
/// The launch environment opens a talk once, not again after leaving.
@MainActor private enum TestLaunch {
    static var used = false
}
#endif
