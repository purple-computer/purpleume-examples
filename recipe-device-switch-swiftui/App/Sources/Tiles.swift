import PurpleumeRTC
import SwiftUI

struct RemoteTile: View {
    @ObservedObject var participant: RemoteParticipant

    var body: some View {
        Tile(label: participant.name ?? participant.identity, publication: participant.getPublication(.camera))
    }
}

/// A camera publication's video, or the name alone while there is none.
struct Tile: View {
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
        // mirrored: nil mirrors your own front camera only.
        TrackVideoView(track: publication.track)
    }
}
