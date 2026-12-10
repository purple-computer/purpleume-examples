// The join form, the video, and the stats sheet with its two-second loop.
import Charts
import PurpleumeRTC
import StatsCore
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
    @State private var room = UserDefaults.standard.string(forKey: "room") ?? "stats-demo"
    @State private var name = UserDefaults.standard.string(forKey: "name") ?? "iPhone"

    var body: some View {
        Form {
            Section("Call stats") {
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
    @State private var showStats = UserDefaults.standard.bool(forKey: "showStats")

    private let columns = [GridItem(.adaptive(minimum: 160), spacing: 8)]

    var body: some View {
        VStack(spacing: 8) {
            HStack {
                Text(room.name).font(.headline)
                Spacer()
                Button("Stats") { showStats = true }.buttonStyle(.borderedProminent)
                Button("Leave", role: .destructive) { Task { await model.leave() } }
            }
            if !model.status.isEmpty { Text(model.status).font(.footnote).foregroundStyle(.secondary) }
            ScrollView {
                LazyVGrid(columns: columns, spacing: 8) {
                    VideoBox(label: "You", track: local.getPublication(.camera)?.track)
                    ForEach(room.remoteParticipants.values.sorted { $0.identity < $1.identity }, id: \.identity) { participant in
                        RemoteBox(participant: participant)
                    }
                }
            }
        }
        .padding()
        .sheet(isPresented: $showStats) {
            StatsSheet(model: model, room: room)
                .presentationDetents([.medium, .large])
        }
    }
}

/// The sheet. While it is open, its `.task` samples every two seconds; closing it cancels the loop.
struct StatsSheet: View {
    @ObservedObject var model: CallModel
    @ObservedObject var room: Room

    var body: some View {
        let latest = model.history.latest
        NavigationStack {
            List {
                Section {
                    row("Round trip", formatRtt(latest?.rttMs), high: rttHigh(latest?.rttMs))
                    row("Packet loss", formatLoss(latest?.packetLoss), high: lossHigh(latest?.packetLoss))
                    row("Sending", formatKbps(latest?.bitrateUp ?? 0))
                    row("Receiving", formatKbps(latest?.bitrateDown ?? 0))
                    row("Path", formatPath(latest?.connectionType))
                    row("Node", room.connectionInfo.via.rawValue)
                    row("Your quality", room.localParticipant.connectionQuality.rawValue)
                }
                Section("Round trip, last minute") {
                    Chart(Array(model.history.rttSeries.enumerated()), id: \.offset) { item in
                        LineMark(x: .value("Sample", item.offset), y: .value("ms", item.element))
                    }
                    .chartXAxis(.hidden)
                    .frame(height: 80)
                    .accessibilityLabel("Round trip over the last minute")
                }
                Button("Copy diagnostics") { UIPasteboard.general.string = model.diagnostics() }
            }
            .navigationTitle("Call quality")
            .navigationBarTitleDisplayMode(.inline)
        }
        // purpleume:excerpt start
        .task {
            while !Task.isCancelled {
                await model.sample()
                try? await Task.sleep(nanoseconds: 2_000_000_000)
            }
        }
        // purpleume:excerpt end
    }

    private func row(_ title: String, _ value: String, high: Bool = false) -> some View {
        HStack {
            Text(title)
            Spacer()
            Text(value).monospacedDigit().foregroundStyle(high ? .red : .primary)
        }
        .accessibilityElement(children: .combine)
    }
}

struct RemoteBox: View {
    @ObservedObject var participant: RemoteParticipant

    var body: some View {
        if let camera = participant.getPublication(.camera) {
            RemoteVideo(label: participant.name ?? participant.identity, publication: camera)
        } else {
            VideoBox(label: participant.name ?? participant.identity, track: nil)
        }
    }
}

struct RemoteVideo: View {
    let label: String
    @ObservedObject var publication: RemoteTrackPublication

    var body: some View { VideoBox(label: label, track: publication.track) }
}

struct VideoBox: View {
    let label: String
    let track: Track?

    var body: some View {
        TrackVideoView(track: track)
            .frame(maxWidth: .infinity)
            .aspectRatio(3 / 4, contentMode: .fit)
            .background(Color.gray.opacity(0.3))
            .clipShape(RoundedRectangle(cornerRadius: 8))
            .overlay(alignment: .bottomLeading) {
                Text(label).font(.caption).padding(4).background(.black.opacity(0.5)).foregroundStyle(.white).padding(6)
            }
    }
}
