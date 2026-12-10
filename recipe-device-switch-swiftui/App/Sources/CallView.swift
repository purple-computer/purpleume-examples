import DeviceSwitchCore
import PurpleumeRTC
import SwiftUI

/// The call with its two controls: the camera button and the audio menu.
struct CallView: View {
    let call: CallModel
    @ObservedObject var room: Room
    @ObservedObject var local: LocalParticipant
    /// `room.audio`: `route` is @Published, so the menu follows AirPods coming and going.
    @ObservedObject var audio: AudioSessionController

    var body: some View {
        VStack(spacing: 12) {
            Text(room.name).font(.headline)
            if let notice = call.notice {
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
            HStack {
                if let title = cameraButtonTitle(CallModel.lens(local.cameraPosition)) {
                    Button(title, systemImage: "arrow.triangle.2.circlepath.camera") { Task { await call.switchCamera() } }
                }
                Menu {
                    ForEach(audioMenu(route: CallModel.route(audio.route), available: CallModel.outputs(audio.availableOutputs)), id: \.title) { item in
                        Button { call.setOutput(item.output) } label: {
                            if item.checked { Label(item.title, systemImage: "checkmark") } else { Text(item.title) }
                        }
                    }
                } label: {
                    Label(routeLabel(CallModel.route(audio.route)), systemImage: "speaker.wave.2")
                }
            }
            .buttonStyle(.bordered)
            Button("Leave", role: .destructive) { Task { await call.leave() } }
                .buttonStyle(.borderedProminent)
        }
        .padding()
    }
}
