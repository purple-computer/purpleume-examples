// Online clinic visits in SwiftUI with the purpleUMe iOS SDK. The same app
// for both sides: a patient checks in and waits; a clinician creates visits,
// admits the patient and joins. The clinic server in server/ keeps the
// waiting room and gives the patient a token only after Admit.
import ClinicCore
import SwiftUI
import UIKit

@main
struct TelehealthApp: App {
    @State private var model = ClinicModel()

    var body: some Scene {
        WindowGroup {
            NavigationStack {
                Group {
                    if model.visit != nil {
                        VisitView(model: model)
                    } else {
                        switch model.role {
                        case .none: RoleView(model: model)
                        case .patient: PatientView(model: model)
                        case .clinician: ClinicianView(model: model)
                        }
                    }
                }
                .navigationTitle("Clinic")
                .navigationBarTitleDisplayMode(.inline)
            }
        }
    }
}

struct RoleView: View {
    let model: ClinicModel

    var body: some View {
        VStack(spacing: 16) {
            Text("Online clinic").font(.largeTitle)
            Button("I am a patient") { model.choose(.patient) }.buttonStyle(.borderedProminent)
            Button("I am a clinician") { model.choose(.clinician) }.buttonStyle(.bordered)
        }
        .padding()
        .onAppear(perform: checkInForTests)
    }

    /// Debug builds only: `xcrun simctl launch` can check a patient in without
    /// tapping (SIMCTL_CHILD_CALL_VISIT=<visit id>, SIMCTL_CHILD_CALL_NAME=<name>).
    private func checkInForTests() {
        #if DEBUG
        let env = ProcessInfo.processInfo.environment
        guard let visit = env["CALL_VISIT"], model.visit == nil, !model.patientWaiting else { return }
        model.choose(.patient)
        Task { await model.checkIn(typedVisit: visit, name: env["CALL_NAME"] ?? "Patient") }
        #endif
    }
}

struct PatientView: View {
    let model: ClinicModel
    @State private var visitId = ""
    @State private var name = ""

    var body: some View {
        Form {
            if model.patientWaiting {
                Section {
                    HStack(spacing: 12) {
                        ProgressView()
                        Text("Waiting for the clinician to let you in.")
                    }
                }
            } else if model.gaveUp {
                Section {
                    Text("You have waited an hour.")
                    Button("Keep waiting") { model.startWaiting() }
                }
            } else {
                Section {
                    TextField("Visit id from your clinician", text: $visitId)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    TextField("Your name", text: $name).textContentType(.name)
                } footer: {
                    Text("Paste the message or the link your clinician sent; the app finds the id in it.")
                }
                Section {
                    Button("I am ready") {
                        let (v, n) = (visitId, name.trimmingCharacters(in: .whitespaces))
                        Task { await model.checkIn(typedVisit: v, name: n) }
                    }
                    .disabled(visitIdIn(visitId) == nil || name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            if !model.status.isEmpty { Section { Text(model.status) } }
        }
    }
}

struct ClinicianView: View {
    let model: ClinicModel
    @State private var passcode = ""

    var body: some View {
        Form {
            if !model.clinicianSignedIn {
                Section {
                    SecureField("Clinicians' passcode", text: $passcode)
                    Button("Sign in") { Task { await model.signIn(passcode: passcode) } }
                        .disabled(passcode.isEmpty)
                }
            } else {
                Section {
                    Button("New visit") {
                        Task {
                            if let id = await model.newVisit() { UIPasteboard.general.string = id }
                        }
                    }
                }
                Section("Visits") {
                    ForEach(model.visits) { v in
                        HStack {
                            VStack(alignment: .leading) {
                                Text(v.name ?? String(v.id.prefix(8)) + "...").font(.body)
                                Text(visitLine(v, now: model.now)).font(.caption).foregroundStyle(.secondary)
                            }
                            Spacer()
                            if v.status == .waiting {
                                Button("Admit") { Task { await model.admit(v) } }.buttonStyle(.borderedProminent)
                            } else if v.status == .admitted {
                                Button("Join") { Task { await model.joinAsClinician(v) } }.buttonStyle(.borderedProminent)
                            }
                        }
                    }
                }
            }
            if !model.status.isEmpty { Section { Text(model.status) } }
        }
    }
}
