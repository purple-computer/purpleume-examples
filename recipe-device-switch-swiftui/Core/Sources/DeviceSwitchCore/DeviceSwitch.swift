// What the two controls show: the camera button and the audio menu. The app
// maps the SDK's CameraPosition, AudioRoute and AudioOutput to these types,
// so the labels and the menu are tested with `swift test`.

/// Which camera is published (`LocalParticipant.cameraPosition`).
public enum Lens: Sendable { case front, back }

/// Where call audio plays now (`room.audio.route`).
public enum Route: Equatable, Sendable {
    case speaker, receiver, headphones, bluetooth
    /// CarPlay, AirPlay, USB...: the system's port type.
    case other(String)
}

/// What the person can choose (`room.audio.availableOutputs`, plus automatic).
public enum Output: Equatable, Sendable, CaseIterable {
    case automatic, speaker, receiver, bluetooth
}

/// The camera button: it names the lens it switches *to*.
public func cameraButtonTitle(_ lens: Lens?) -> String? {
    switch lens {
    case .front: return "Back camera"
    case .back: return "Front camera"
    case nil: return nil // no camera published: no button
    }
}

/// The audio button's label: where the call plays now.
public func routeLabel(_ route: Route) -> String {
    switch route {
    case .speaker: return "Speaker"
    case .receiver: return "iPhone"
    case .headphones: return "Headphones"
    case .bluetooth: return "Bluetooth"
    case .other(let port): return port
    }
}

public struct MenuItem: Equatable, Sendable {
    public let output: Output
    public let title: String
    /// The line for the route playing now. Automatic is never checked: it is a choice, not a place.
    public let checked: Bool
}

/// The audio menu, in a fixed order, with the current route checked.
/// `available` comes from the SDK; Bluetooth is there only while a headset is connected.
public func audioMenu(route: Route, available: [Output]) -> [MenuItem] {
    let order: [Output] = [.bluetooth, .speaker, .receiver]
    var items = order.filter(available.contains).map { output -> MenuItem in
        switch output {
        case .bluetooth: return MenuItem(output: output, title: "Bluetooth (AirPods, headset)", checked: route == .bluetooth)
        case .speaker: return MenuItem(output: output, title: "Speaker", checked: route == .speaker)
        // With wired headphones plugged in, iOS plays "receiver" audio in them.
        case .receiver: return MenuItem(output: output, title: route == .headphones ? "Headphones" : "iPhone (earpiece)",
                                        checked: route == .receiver || route == .headphones)
        case .automatic: return MenuItem(output: output, title: "", checked: false)
        }
    }
    items.append(MenuItem(output: .automatic, title: "Automatic", checked: false))
    return items
}

/// A sentence for a switch that failed, from `PurpleumeError.code.rawValue`.
public func switchProblem(code: String, camera: Bool) -> String {
    switch (code, camera) {
    case ("device_not_found", true): return "This device has no other camera."
    case ("device_not_found", false): return "No Bluetooth headset is connected."
    case ("device_in_use", true): return "Another app is using the camera."
    case ("device_in_use", false): return "iOS did not allow the change of audio output."
    case ("not_connected", true): return "Your camera is not published."
    default: return "The switch did not work (\(code))."
    }
}
