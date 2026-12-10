// One talk: the stage and the audience, the invitation, and the buttons of
// your role. Everything shown comes from TalkModel. There is no video: the
// SDK plays the audio of everyone on the stage as soon as it is subscribed.
import AVFoundation
import StageCore
import SwiftUI

struct TalkView: View {
    let model: TalkModel
    let onClose: () -> Void

    var body: some View {
        NavigationStack {
            List {
                if model.connected {
                    Section {
                        Text(model.role == .host ? "You are the host." : "You are a \(model.role.rawValue).")
                    }
                }
                if model.invite != nil {
                    Section {
                        Text("The host invites you to the stage.")
                        Button("Join the stage") { Task { await joinStage() } }
                            .buttonStyle(.borderedProminent)
                    }
                }
                Section {
                    HStack {
                        if model.connected, model.role != .listener {
                            Button(model.micMuted ? "Unmute" : "Mute") { Task { await model.toggleMute() } }
                        }
                        if model.connected, model.role == .listener {
                            Button(model.handUp ? "Lower hand" : "Raise hand") { Task { await model.toggleHand() } }
                                .disabled(!model.canMessage)
                        }
                        Spacer()
                        Button(model.ended ? "Back" : "Leave", role: .destructive) {
                            Task {
                                await model.leave()
                                onClose()
                            }
                        }
                    }
                    .buttonStyle(.bordered)
                    if model.micMutedByServer { Text("The host muted your microphone.") }
                    if !model.status.isEmpty { Text(model.status).foregroundStyle(.secondary) }
                }
                Section("On the stage") {
                    ForEach(model.stage) { person in
                        HStack {
                            Label(person.name, systemImage: person.micMuted ? "mic.slash" : "waveform")
                            Spacer()
                            if model.args.isHost, !person.isLocal {
                                Button(person.micMuted ? "Unmute" : "Mute") {
                                    Task { await model.hostAction("mute", person.identity, muted: !person.micMuted) }
                                }
                                Button("To audience") { Task { await model.hostAction("audience", person.identity) } }
                            }
                        }
                        .buttonStyle(.borderless)
                    }
                }
                Section("In the audience (\(model.audience.count))") {
                    if model.args.isHost, !model.hands.isEmpty { Text("Raised hands: \(model.hands.count)") }
                    ForEach(audienceInHandOrder) { person in
                        HStack {
                            VStack(alignment: .leading) {
                                Text(person.name)
                                if model.hands.contains(where: { $0.identity == person.identity }) {
                                    Label("Hand raised", systemImage: "hand.raised.fill").font(.caption).foregroundStyle(.orange)
                                }
                            }
                            Spacer()
                            if model.args.isHost, !person.isLocal {
                                Button("Invite") { Task { await model.hostAction("invite", person.identity) } }
                                Menu("More") {
                                    Button("Remove") { Task { await model.hostAction("remove", person.identity, ban: false) } }
                                    Button("Ban", role: .destructive) { Task { await model.hostAction("remove", person.identity, ban: true) } }
                                }
                            }
                        }
                        .buttonStyle(.borderless)
                    }
                }
            }
            .navigationTitle(model.args.topic ?? (model.topic.isEmpty ? "Talk" : model.topic))
        }
    }

    /// The host sees the raised hands first, oldest first.
    private var audienceInHandOrder: [Person] {
        let raised = model.hands.map(\.identity)
        return model.audience.enumerated().sorted { a, b in
            let ia = raised.firstIndex(of: a.element.identity) ?? Int.max
            let ib = raised.firstIndex(of: b.element.identity) ?? Int.max
            return (ia, a.offset) < (ib, b.offset)
        }.map(\.element)
    }

    /// Listeners are asked for the microphone only when they go on the stage.
    private func joinStage() async {
        if await AVAudioApplication.requestRecordPermission() {
            await model.joinStage()
        } else {
            model.microphoneDenied()
        }
    }
}
