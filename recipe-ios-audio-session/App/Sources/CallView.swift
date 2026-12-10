import PurpleumeRTC
import SwiftUI

struct CallView: View {
    let call: CallModel
    let session: AudioSessionManager
    @ObservedObject var room: Room
    @ObservedObject var local: LocalParticipant

    var body: some View {
        VStack(spacing: 12) {
            Text(room.name).font(.headline)
            Label("Audio: \(session.output)", systemImage: "speaker.wave.2").font(.subheadline)
            if session.paused {
                Text("Paused by a phone call or another app.").font(.footnote).foregroundStyle(.orange)
            }
            if session.canResume {
                Button("Resume audio") { session.resume() }.buttonStyle(.borderedProminent)
            }
            if let notice = call.notice ?? session.problem {
                Text(notice).font(.footnote).foregroundStyle(.orange)
            }
            ScrollView {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 8)], spacing: 8) {
                    Tile(label: "You", publication: local.getPublication(.camera))
                    ForEach(Array(room.remoteParticipants.values)) { participant in
                        RemoteTile(participant: participant)
                    }
                }
            }
            Toggle("Speaker", isOn: Binding(get: { session.speakerOverride }, set: { session.setSpeaker($0) }))
                .fixedSize()
            Button("Leave", role: .destructive) { Task { await call.leave(session: session) } }
                .buttonStyle(.borderedProminent)
        }
        .padding()
    }
}
