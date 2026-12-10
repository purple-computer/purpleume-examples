// The clinic's state for both sides: the patient's check-in and waiting room,
// the clinician's list of visits, and the visit itself. The app creates it
// once (TelehealthApp.swift), so views can be rebuilt without restarting the
// wait or the call.
import AVFoundation
import ClinicCore
import Foundation
import Observation
import os
import PurpleumeRTC

/// What the app logs: `log stream --predicate 'subsystem == "com.example.purpleume.telehealth-swiftui"'`.
let visitLog = Logger(subsystem: "com.example.purpleume.telehealth-swiftui", category: "visit")

enum Role { case none, patient, clinician }

/// The visit on screen, the same for both sides.
struct VisitUI {
    var title: String
    /// Set for the clinician: the visit End visit closes.
    var clinicianVisitId: String?
    var connected = false
    var status = "Connecting..."
    var reconnecting = false
    var otherName: String?
    var otherVideo: Track?
    var myVideo: Track?
    var micMuted = false
    var cameraMuted = false
}

@Observable
@MainActor
final class ClinicModel {
    var role: Role = .none
    private(set) var status = ""
    // Patient
    private(set) var patientWaiting = false
    private(set) var gaveUp = false
    // Clinician
    private(set) var clinicianSignedIn = false
    private(set) var visits: [Visit] = []
    private(set) var now: Int64 = 0
    // Both
    private(set) var visit: VisitUI?

    @ObservationIgnored private let api: ClinicAPI
    @ObservationIgnored private var patient: PatientSession?
    @ObservationIgnored private var clinician: String?
    @ObservationIgnored private var poller: Task<Void, Never>?
    @ObservationIgnored private var room: Room?
    @ObservationIgnored private var events: Task<Void, Never>?

    init() {
        let address = Bundle.main.object(forInfoDictionaryKey: "TokenServerURL") as? String ?? ""
        api = ClinicAPI(base: URL(string: address) ?? URL(string: "http://127.0.0.1:3001")!, http: URLSessionHTTP())
    }

    private func say(_ text: String) { status = text }

    func choose(_ role: Role) {
        self.role = role
        status = ""
    }

    // MARK: Patient

    func checkIn(typedVisit: String, name: String) async {
        guard let id = visitIdIn(typedVisit) else { return say("Paste the visit id your clinician sent you.") }
        // Asked before the wait, so that the visit can publish at once when it starts.
        _ = await AVCaptureDevice.requestAccess(for: .video)
        _ = await AVCaptureDevice.requestAccess(for: .audio)
        do {
            patient = try await api.checkIn(visitId: id, name: name, before: patient)
            say("In the waiting room. The clinician will let you in.")
            startWaiting()
        } catch {
            say("\(error)")
        }
    }

    func startWaiting() {
        guard let me = patient else { return }
        poller?.cancel()
        patientWaiting = true
        gaveUp = false
        let since = Date()
        poller = Task { [api] in
            while keepPolling(waited: Date().timeIntervalSince(since)), !Task.isCancelled {
                // purpleume:excerpt start
                // The waiting room is the app's own state on the clinic
                // server. The patient joins the room only after the clinician
                // pressed Admit: until then the token route answers 403 and
                // the patient is not in the room, so waiting costs nothing.
                var visitStatus: VisitStatus?
                do {
                    visitStatus = try await api.status(me)
                } catch {
                    say("\(error)")
                }
                if visitStatus == .ended {
                    patientWaiting = false
                    status = "This visit has ended."
                    return
                }
                if visitStatus == .admitted {
                    patientWaiting = false
                    status = ""
                    // The same check again when the SDK reconnects.
                    return await join(VisitUI(title: "Your visit")) { try await api.patientToken(me) }
                }
                // purpleume:excerpt end
                try? await Task.sleep(for: .seconds(pollEverySeconds))
            }
            if !Task.isCancelled {
                patientWaiting = false
                gaveUp = true
            }
        }
    }

    // MARK: Clinician

    func signIn(passcode: String) async {
        do {
            clinician = try await api.signIn(passcode: passcode)
            clinicianSignedIn = true
            status = ""
            pollVisits()
        } catch {
            say("\(error)")
        }
    }

    private func pollVisits() {
        guard let session = clinician else { return }
        poller?.cancel()
        poller = Task { [api] in
            while !Task.isCancelled {
                do {
                    visits = try await api.visits(clinician: session)
                    now = Int64(Date().timeIntervalSince1970 * 1000)
                } catch {
                    say("\(error)")
                }
                try? await Task.sleep(for: .seconds(pollEverySeconds))
            }
        }
    }

    /// A new visit. Returns its id for the clinician to send to the patient.
    func newVisit() async -> String? {
        guard let session = clinician else { return nil }
        do {
            let v = try await api.newVisit(clinician: session)
            visits = try await api.visits(clinician: session)
            say("New visit \(v.id), copied. Send it to the patient.")
            return v.id
        } catch {
            say("\(error)")
            return nil
        }
    }

    func admit(_ v: Visit) async {
        await clinicianAction { [api] session in try await api.admit(clinician: session, visitId: v.id) }
    }

    func joinAsClinician(_ v: Visit) async {
        guard let session = clinician else { return }
        poller?.cancel()
        _ = await AVCaptureDevice.requestAccess(for: .video)
        _ = await AVCaptureDevice.requestAccess(for: .audio)
        await join(VisitUI(title: v.name ?? "Visit", clinicianVisitId: v.id)) { [api] in
            try await api.clinicianToken(clinician: session, visitId: v.id)
        }
    }

    /// End visit: the server closes the room, which disconnects both sides.
    func endVisit() async {
        guard let id = visit?.clinicianVisitId else { return }
        await clinicianAction { [api] session in try await api.end(clinician: session, visitId: id) }
    }

    private func clinicianAction(_ run: (String) async throws -> Void) async {
        guard let session = clinician else { return }
        do {
            try await run(session)
            if visit == nil { visits = try await api.visits(clinician: session) }
        } catch {
            say("\(error)")
        }
    }

    // MARK: The visit

    private func join(_ ui: VisitUI, token: @escaping @Sendable () async throws -> String) async {
        visit = ui
        let r: Room
        do {
            var options = ConnectOptions()
            options.tokenProvider = token
            r = try await Room.connect(token: try await token(), options: options)
        } catch let error as PurpleumeError {
            visit?.status = describeError(code: error.code.rawValue, message: error.message)
            return
        } catch {
            visit?.status = "\(error)"
            return
        }
        room = r
        events = Task { [weak self] in
            for await event in r.events { self?.handle(event, in: r) }
        }
        visit?.connected = true
        visit?.status = ""
        refresh()
        // Each on its own: without a camera (the iOS Simulator has none) the visit goes on with the microphone.
        await publish { try await r.localParticipant.publishCamera() }
        await publish { try await r.localParticipant.publishMicrophone() }
    }

    private func publish(_ run: () async throws -> LocalTrackPublication) async {
        do {
            _ = try await run()
        } catch let error as PurpleumeError {
            visitLog.notice("publish failed: \(error.code.rawValue, privacy: .public)")
            visit?.status = describeError(code: error.code.rawValue, message: error.message)
        } catch {}
        refresh()
    }

    private func handle(_ event: RoomEvent, in r: Room) {
        guard r === room else { return }
        switch event {
        case .trackSubscribed(let participant, _, let track):
            visitLog.info("subscribed to \(track.kind.rawValue, privacy: .public) of \(participant.identity, privacy: .public)")
        case .reconnecting:
            visit?.reconnecting = true
        case .reconnected:
            visit?.reconnecting = false
        case .disconnected(let reason, let error):
            events?.cancel()
            room = nil
            visit?.connected = false
            visit?.reconnecting = false
            visit?.otherVideo = nil
            visit?.myVideo = nil
            visit?.status = describeLeft(reason: reason.rawValue, errorReason: error?.reason)
            return
        default:
            break // new cases are added in minor versions
        }
        refresh()
    }

    private func refresh() {
        guard let r = room else { return }
        let other = r.remoteParticipants.values.first
        let otherCam = other?.getPublication(.camera)
        let cam = r.localParticipant.getPublication(.camera)
        let mic = r.localParticipant.getPublication(.microphone)
        visit?.otherName = other.map { $0.name ?? $0.identity }
        visit?.otherVideo = otherCam?.muted == false ? otherCam?.track : nil
        visit?.myVideo = cam?.muted == false ? cam?.track : nil
        visit?.micMuted = mic?.muted ?? true
        visit?.cameraMuted = cam?.muted ?? true
    }

    func toggle(_ source: TrackSource) async {
        guard let r = room, let pub = r.localParticipant.getPublication(source) else { return }
        do {
            // Your own mute only: while the server mutes the track, unmuting throws forbidden.
            try await r.localParticipant.setMuted(source: source, muted: !pub.mutedByPublisher)
        } catch let error as PurpleumeError {
            visit?.status = error.code == .forbidden
                ? "The server muted your \(source.rawValue). Only the server can unmute it."
                : describeError(code: error.code.rawValue, message: error.message)
        } catch {}
        refresh()
    }

    /// Leaves the visit screen (and the room, if still in it).
    func leaveVisit() async {
        let r = room
        room = nil
        events?.cancel()
        visit = nil
        if let r { await r.disconnect() }
        if clinician != nil { pollVisits() } else { status = "You left the visit." }
    }
}
