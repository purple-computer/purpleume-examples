import AudioSessionCore
import AVFoundation
import Observation
import os

/// The app's own AVAudioSession handling. The room is connected with
/// `AudioOptions(manageSession: false)`, so the SDK leaves the session alone
/// and this class configures it, activates it, and follows interruptions and
/// route changes. The decisions come from Core/ (SessionPlan.swift).
@MainActor
@Observable
final class AudioSessionManager {
    private(set) var output = "-"
    private(set) var paused = false
    /// An interruption ended without `.shouldResume`: the person decides.
    private(set) var canResume = false
    private(set) var speakerOverride = false
    private(set) var problem: String?

    private let session = AVAudioSession.sharedInstance()
    private var observers: [NSObjectProtocol] = []

    /// Before `Room.connect`: category, mode and options, then active.
    func start(_ style: CallStyle) {
        let plan = sessionPlan(style)
        do {
            try session.setCategory(.playAndRecord, mode: Self.mode(plan.mode), options: Self.options(plan.options))
            try session.setActive(true)
            problem = nil
        } catch {
            problem = "The audio session could not be activated: \(error.localizedDescription)"
        }
        observe()
        relabel()
        log.info("session set: \(self.describe(), privacy: .public)")
    }

    /// After leaving: hand the audio back to other apps (music resumes).
    func stop() {
        for o in observers { NotificationCenter.default.removeObserver(o) }
        observers = []
        speakerOverride = false
        paused = false
        canResume = false
        try? session.setActive(false, options: .notifyOthersOnDeactivation)
    }

    /// Speaker on top of the mode's default route (the earpiece in voice style).
    func setSpeaker(_ on: Bool) {
        do {
            try session.overrideOutputAudioPort(on ? .speaker : .none)
            speakerOverride = on
        } catch {
            problem = "iOS did not change the output: \(error.localizedDescription)"
        }
        relabel()
    }

    /// The Resume button after an interruption that did not resume by itself.
    func resume() {
        do {
            try session.setActive(true)
            paused = false
            canResume = false
        } catch {
            problem = "Audio is still in use by another app."
        }
    }

    /// Category, mode and options as they are now, for the log and the screen.
    func describe() -> String {
        "\(session.category.rawValue) / \(session.mode.rawValue) / options \(session.categoryOptions.rawValue)"
    }

    private func observe() {
        guard observers.isEmpty else { return }
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: session, queue: .main) { note in
            let info = note.userInfo ?? [:]
            let began = (info[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init) == .began
            let options = AVAudioSession.InterruptionOptions(rawValue: info[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0)
            MainActor.assumeIsolated { self.interrupted(began: began, shouldResume: options.contains(.shouldResume)) }
        })
        observers.append(center.addObserver(forName: AVAudioSession.routeChangeNotification, object: session, queue: .main) { note in
            let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt ?? 0
            let reason = AVAudioSession.RouteChangeReason(rawValue: raw) ?? .unknown
            MainActor.assumeIsolated { self.routeChanged(reason == .oldDeviceUnavailable ? "oldDeviceUnavailable" : "other") }
        })
    }

    private func interrupted(began: Bool, shouldResume: Bool) {
        log.info("interruption began=\(began) shouldResume=\(shouldResume)")
        switch interruptionAction(began: began, shouldResume: shouldResume) {
        case .showPaused:
            paused = true
        case .reactivate:
            resume()
        case .offerResume:
            canResume = true
        }
    }

    private func routeChanged(_ reason: String) {
        if routeAction(reason: reason) == .headsetRemoved, speakerOverride {
            // The override does not survive the headset leaving: set it again.
            try? session.overrideOutputAudioPort(.speaker)
        }
        relabel()
        log.info("route: \(self.output, privacy: .public)")
    }

    private func relabel() {
        output = outputLabel(portType: session.currentRoute.outputs.first?.portType.rawValue)
    }

    private static func mode(_ name: String) -> AVAudioSession.Mode {
        name == "videoChat" ? .videoChat : .voiceChat
    }

    private static func options(_ names: [String]) -> AVAudioSession.CategoryOptions {
        var options: AVAudioSession.CategoryOptions = []
        for name in names {
            switch name {
            case "allowBluetoothHFP": options.insert(.allowBluetoothHFP)
            case "allowBluetoothA2DP": options.insert(.allowBluetoothA2DP)
            case "defaultToSpeaker": options.insert(.defaultToSpeaker)
            default: break
            }
        }
        return options
    }
}
