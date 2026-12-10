import AudioOnlyRoomCore
import PurpleumeRTC
import SwiftUI

struct CallView: View {
    let call: CallModel
    @ObservedObject var room: Room
    /// `room.audio`: its `route` is @Published, so the chips follow AirPods.
    @ObservedObject var audio: AudioSessionController

    var body: some View {
        VStack(spacing: 12) {
            Text(room.name).font(.headline)
            Text(call.status).font(.subheadline).foregroundStyle(call.interrupted ? .orange : .secondary)
            if let notice = call.notice {
                Text(notice).font(.footnote).foregroundStyle(.orange)
            }
            List(call.rows, id: \.identity) { row in
                HStack {
                    Image(systemName: row.muted ? "mic.slash" : "mic.fill")
                    Text(row.title)
                    Spacer()
                    Text(row.status).foregroundStyle(.secondary)
                }
                .accessibilityElement(children: .combine)
            }
            HStack {
                ForEach(outputChips(available: outputs, route: routeName), id: \.title) { chip in
                    Button(chip.title) { call.setOutput(chip.output) }
                        .buttonStyle(.bordered)
                        .tint(chip.selected ? .accentColor : .gray)
                }
            }
            HStack {
                Button(call.muted ? "Unmute" : "Mute", systemImage: call.muted ? "mic.slash" : "mic") { Task { await call.toggleMute() } }
                    .buttonStyle(.bordered)
                Button("Leave", role: .destructive) { Task { await call.leave() } }
                    .buttonStyle(.borderedProminent)
            }
        }
        .padding()
    }

    private var outputs: [Output] {
        audio.availableOutputs.compactMap { output in
            switch output {
            case .speaker: return .speaker
            case .receiver: return .receiver
            case .bluetooth: return .bluetooth
            case .automatic: return nil
            }
        }
    }

    private var routeName: String {
        switch audio.route {
        case .speaker: return "speaker"
        case .receiver: return "receiver"
        case .headphones: return "headphones"
        case .bluetooth: return "bluetooth"
        case .other(let port): return port
        }
    }
}
