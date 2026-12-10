import PurpleumeRTC
import ScreenShareCore
import SwiftUI

struct CallView: View {
    let call: CallModel
    @ObservedObject var room: Room
    @ObservedObject var local: LocalParticipant

    var body: some View {
        VStack(spacing: 12) {
            if let banner = sharingBanner(call.share) {
                // Always visible while sharing: it is also in what the others see.
                Label(banner, systemImage: "rectangle.on.rectangle")
                    .font(.footnote.bold()).padding(8).frame(maxWidth: .infinity)
                    .background(.red).foregroundStyle(.white).clipShape(RoundedRectangle(cornerRadius: 8))
            }
            Text(room.name).font(.headline)
            if let notice = call.notice {
                Text(notice).font(.footnote).foregroundStyle(.orange)
            }
            ScrollView {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 8)], spacing: 8) {
                    Tile(label: "You", publication: local.getPublication(.camera))
                    ForEach(Array(room.remoteParticipants.values)) { participant in
                        RemoteTiles(participant: participant)
                    }
                }
            }
            let button = shareButtonTitle(call.share)
            Button(button.title, systemImage: call.share == .sharing ? "stop.circle" : "rectangle.on.rectangle") {
                Task { await call.toggleShare() }
            }
            .buttonStyle(.bordered)
            .disabled(!button.enabled)
            Button("Leave", role: .destructive) { Task { await call.leave() } }
                .buttonStyle(.borderedProminent)
        }
        .padding()
    }
}

/// A remote participant's camera, and their screen when they share one.
private struct RemoteTiles: View {
    @ObservedObject var participant: RemoteParticipant

    var body: some View {
        let name = participant.name ?? participant.identity
        Tile(label: name, publication: participant.getPublication(.camera))
        if let screen = participant.getPublication(.screen) {
            Tile(label: "\(name)'s screen", publication: screen)
        }
    }
}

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
        TrackVideoView(track: publication.track, fit: publication.source == .screen ? .fit : .fill)
    }
}
