// The join form, the grid of tiles with their bars, the Reconnecting overlay
// and the camera suggestion.
import PurpleumeRTC
import QualityCore
import SwiftUI
import UIKit

struct ContentView: View {
    @ObservedObject var model: CallModel

    var body: some View {
        if let room = model.room {
            CallScreen(model: model, room: room, local: room.localParticipant)
        } else {
            JoinForm(model: model)
        }
    }
}

struct JoinForm: View {
    @ObservedObject var model: CallModel
    // Launch arguments (-passcode, -room, -name, -autoJoin YES) fill the form for scripted runs.
    @State private var passcode = UserDefaults.standard.string(forKey: "passcode") ?? ""
    @State private var room = UserDefaults.standard.string(forKey: "room") ?? "quality-demo"
    @State private var name = UserDefaults.standard.string(forKey: "name") ?? "iPhone"

    var body: some View {
        Form {
            Section("Connection quality") {
                SecureField("Passcode", text: $passcode)
                TextField("Room", text: $room).textInputAutocapitalization(.never).autocorrectionDisabled()
                TextField("Your name", text: $name)
                Button(model.busy ? "Joining..." : "Join") { Task { await model.join(passcode: passcode, roomName: room, name: name) } }
                    .disabled(model.busy || passcode.isEmpty || room.isEmpty || name.isEmpty)
            }
            if !model.status.isEmpty { Text(model.status).foregroundStyle(.secondary) }
        }
        .task {
            if UserDefaults.standard.bool(forKey: "autoJoin") { await model.join(passcode: passcode, roomName: room, name: name) }
        }
    }
}

struct CallScreen: View {
    @ObservedObject var model: CallModel
    @ObservedObject var room: Room
    @ObservedObject var local: LocalParticipant

    private let columns = [GridItem(.adaptive(minimum: 160), spacing: 8)]

    var body: some View {
        VStack(spacing: 8) {
            HStack {
                Text(room.name).font(.headline)
                // Your own bars next to the room's name.
                QualityBars(quality: Quality(rawValue: local.connectionQuality.rawValue) ?? .good)
                Spacer()
                Button("Leave", role: .destructive) { Task { await model.leave() } }
            }
            if model.suggestCameraOff {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Your connection has been weak for 20 seconds. Turn your camera off so your voice keeps going?")
                    HStack {
                        Button("Turn camera off") { Task { await model.setCamera(on: false) } }.buttonStyle(.borderedProminent)
                        Button("Not now") { model.suggestCameraOff = false }
                    }
                }
                .padding(10)
                .background(.yellow.opacity(0.25), in: RoundedRectangle(cornerRadius: 8))
            }
            if !model.status.isEmpty { Text(model.status).font(.footnote).foregroundStyle(.secondary) }
            ScrollView {
                LazyVGrid(columns: columns, spacing: 8) {
                    LocalTile(local: local, reconnectAttempt: model.reconnectAttempt)
                    // Keyed by identity: a quality change redraws the bars, not the video views.
                    ForEach(room.remoteParticipants.values.sorted { $0.identity < $1.identity }, id: \.identity) { participant in
                        RemoteTile(participant: participant)
                    }
                }
            }
            HStack {
                Button(model.cameraOn ? "Camera off" : "Camera on") { Task { await model.setCamera(on: !model.cameraOn) } }
                Button("Copy log (\(model.logSize))") { UIPasteboard.general.string = model.qualityReport() }
            }
            .buttonStyle(.bordered)
        }
        .padding()
    }
}

/// Three signal bars as an SF Symbol, filled to match the quality, with words for VoiceOver.
struct QualityBars: View {
    let quality: Quality

    var body: some View {
        Image(systemName: "cellularbars", variableValue: quality.symbolValue)
            .foregroundStyle(quality.isWeak ? .red : .green)
            .accessibilityLabel(quality.accessibilityLabel)
    }
}

/// A tile: the video, the name and the bars on top, whose link it is underneath.
struct Tile<Video: View>: View {
    let name: String
    let quality: Quality
    let isYou: Bool
    @ViewBuilder let video: () -> Video

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ZStack(alignment: .topTrailing) {
                video()
                    .frame(maxWidth: .infinity)
                    .aspectRatio(3 / 4, contentMode: .fit)
                    .background(Color.gray.opacity(0.3))
                    .clipShape(RoundedRectangle(cornerRadius: 8))
                QualityBars(quality: quality)
                    .padding(6)
                    .background(.black.opacity(0.5), in: RoundedRectangle(cornerRadius: 6))
                    .padding(6)
            }
            .overlay(alignment: .bottomLeading) {
                Text(name).font(.caption).padding(4).background(.black.opacity(0.5)).foregroundStyle(.white).padding(6)
            }
            Text(quality.describe(isYou: isYou)).font(.caption2).foregroundStyle(quality.isWeak ? .red : .secondary)
        }
        .accessibilityElement(children: .combine)
    }
}

struct LocalTile: View {
    @ObservedObject var local: LocalParticipant
    let reconnectAttempt: Int?

    var body: some View {
        Tile(name: "You", quality: Quality(rawValue: local.connectionQuality.rawValue) ?? .good, isYou: true) {
            ZStack {
                TrackVideoView(track: local.getPublication(.camera)?.track)
                if let attempt = reconnectAttempt {
                    Color.black.opacity(0.6)
                    Text("Reconnecting, attempt \(attempt)...").foregroundStyle(.white).font(.callout)
                }
            }
        }
    }
}

struct RemoteTile: View {
    @ObservedObject var participant: RemoteParticipant

    var body: some View {
        Tile(name: participant.name ?? participant.identity, quality: Quality(rawValue: participant.connectionQuality.rawValue) ?? .good, isYou: false) {
            if let camera = participant.getPublication(.camera) {
                RemoteVideo(publication: camera)
            }
        }
    }
}

struct RemoteVideo: View {
    @ObservedObject var publication: RemoteTrackPublication

    var body: some View {
        ZStack {
            TrackVideoView(track: publication.track)
            if publication.paused {
                // The server holds the video back while your downlink cannot carry it.
                Color.black.opacity(0.6)
                Text("Video paused: your connection is short of bandwidth").foregroundStyle(.white).font(.caption).padding()
            }
        }
    }
}
