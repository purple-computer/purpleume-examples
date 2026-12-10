import AVFoundation
import Observation
import PermissionsCore
import UIKit

/// Reads and asks for camera and microphone access with AVFoundation, and
/// publishes the gate state from `decide` (Core/).
@MainActor
@Observable
final class PermissionModel {
    private(set) var camera: Access = .notDetermined
    private(set) var microphone: Access = .notDetermined

    var gate: Gate { decide(camera: camera, microphone: microphone) }

    init() { refresh() }

    /// Reads the current answers without showing anything. Called on launch
    /// and whenever the scene becomes active (back from Settings).
    func refresh() {
        camera = Self.access(.video)
        microphone = Self.access(.audio)
    }

    /// Shows the system prompts that have not been shown yet, one after the
    /// other: camera first, then microphone. iOS shows each one once per
    /// install; afterwards `requestAccess` returns the earlier answer at once.
    func request() async {
        if camera == .notDetermined { _ = await AVCaptureDevice.requestAccess(for: .video) }
        if Self.access(.audio) == .notDetermined { _ = await AVCaptureDevice.requestAccess(for: .audio) }
        refresh()
    }

    /// The app's page in Settings, where the person can turn access back on.
    func openSettings() {
        guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
        UIApplication.shared.open(url)
    }

    private static func access(_ media: AVMediaType) -> Access {
        switch AVCaptureDevice.authorizationStatus(for: media) {
        case .authorized: return .authorized
        case .denied: return .denied
        case .restricted: return .restricted
        case .notDetermined: return .notDetermined
        @unknown default: return .notDetermined
        }
    }
}
