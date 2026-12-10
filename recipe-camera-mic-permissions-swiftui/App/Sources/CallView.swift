import PurpleumeRTC
import SwiftUI

/// The call: your camera (or a note that it is off) and everyone else.
struct CallView: View {
    let call: CallModel
    @ObservedObject var room: Room
    @ObservedObject var local: LocalParticipant

    var body: some View {
        VStack(spacing: 12) {
            Text(room.name).font(.headline)
            if let notice = call.cameraNotice {
                Text(notice).font(.footnote).foregroundStyle(.orange)
            }
            ScrollView {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 8)], spacing: 8) {
                    let camera = local.getPublication(.camera)
                    Tile(label: camera == nil ? "You (microphone only)" : "You", publication: camera)
                    ForEach(Array(room.remoteParticipants.values)) { participant in
                        RemoteTile(participant: participant)
                    }
                }
            }
            Button("Leave", role: .destructive) { Task { await call.leave() } }
                .buttonStyle(.borderedProminent)
        }
        .padding()
    }
}

private struct RemoteTile: View {
    @ObservedObject var participant: RemoteParticipant

    var body: some View {
        Tile(label: participant.name ?? participant.identity, publication: participant.getPublication(.camera))
    }
}

/// A camera publication's video, or the name alone while there is none.
private struct Tile: View {
    let label: String
    let publication: TrackPublication?

    var body: some View {
        ZStack(alignment: .bottomLeading) {
            Rectangle().fill(.black)
            if let publication {
                PublicationVideo(publication: publication)
            }
            Text(label).font(.caption).padding(4).background(.black.opacity(0.6)).foregroundStyle(.white)
        }
        .aspectRatio(3 / 4, contentMode: .fit)
        .clipShape(RoundedRectangle(cornerRadius: 8))
    }
}

private struct PublicationVideo: View {
    @ObservedObject var publication: TrackPublication

    var body: some View {
        TrackVideoView(track: publication.track)
    }
}
