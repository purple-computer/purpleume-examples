// The visit for both sides: the other person large, you in a corner, Mute,
// Video off, the reconnecting notice, and End visit for the clinician.
import ClinicCore
import PurpleumeRTC
import SwiftUI

struct VisitView: View {
    let model: ClinicModel

    var body: some View {
        if let visit = model.visit {
            VStack(spacing: 8) {
                HStack {
                    Text(visit.otherName ?? visit.title).font(.headline)
                    Spacer()
                    if visit.reconnecting {
                        Label("Reconnecting...", systemImage: "wifi.exclamationmark").font(.caption).foregroundStyle(.orange)
                    }
                }
                if !visit.status.isEmpty {
                    Text(visit.status).font(.footnote).foregroundStyle(.secondary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                ZStack(alignment: .topTrailing) {
                    Video(track: visit.otherVideo, placeholder: visit.connected ? "Waiting for video" : "")
                    Video(track: visit.myVideo, placeholder: "You")
                        .frame(width: 110, height: 160)
                        .overlay(RoundedRectangle(cornerRadius: 12).stroke(.white, lineWidth: 2))
                        .padding(10)
                }
                HStack(spacing: 12) {
                    if visit.connected {
                        Button { Task { await model.toggle(.microphone) } } label: {
                            Label(visit.micMuted ? "Unmute" : "Mute", systemImage: visit.micMuted ? "mic.slash.fill" : "mic.fill")
                        }
                        Button { Task { await model.toggle(.camera) } } label: {
                            Label(visit.cameraMuted ? "Video on" : "Video off", systemImage: visit.cameraMuted ? "video.slash.fill" : "video.fill")
                        }
                    }
                    if visit.connected && visit.clinicianVisitId != nil {
                        Button(role: .destructive) { Task { await model.endVisit() } } label: {
                            Label("End visit", systemImage: "phone.down.fill")
                        }
                        .tint(.red)
                    } else {
                        Button { Task { await model.leaveVisit() } } label: {
                            Label(visit.connected ? "Leave" : "Back", systemImage: "chevron.backward")
                        }
                    }
                }
                .labelStyle(.iconOnly).font(.title2).buttonStyle(.bordered)
            }
            .padding()
        }
    }
}

struct Video: View {
    let track: Track?
    let placeholder: String

    var body: some View {
        ZStack {
            if let track {
                TrackVideoView(track: track, fit: .fill)
            } else {
                Color(white: 0.2)
                Text(placeholder).foregroundStyle(.white).font(.caption)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 12))
    }
}
