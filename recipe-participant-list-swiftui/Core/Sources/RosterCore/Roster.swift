// The participant list logic, apart from SwiftUI and the SDK so it can be
// tested with `swift test`, on Linux too: one row per member, the order of
// the list, and the line when someone leaves.
import Foundation

/// The state of a microphone or a camera, as the list shows it.
public enum Media: Sendable {
    case off, muted, on
}

/// No publication is off; a muted one is muted (still published, so the others see "muted").
public func mediaOf(published: Bool, muted: Bool) -> Media {
    if !published { return .off }
    return muted ? .muted : .on
}

/// One row of the list. A value type: SwiftUI redraws only the rows whose value changed.
public struct Member: Identifiable, Equatable, Sendable {
    public var id: String { identity }
    public let identity: String
    public let name: String
    public let isLocal: Bool
    public let microphone: Media
    public let camera: Media
    /// The raw value of the SDK's `ConnectionQuality`.
    public let quality: String

    public init(identity: String, name: String, isLocal: Bool, microphone: Media, camera: Media, quality: String) {
        self.identity = identity
        self.name = name
        self.isLocal = isLocal
        self.microphone = microphone
        self.camera = camera
        self.quality = quality
    }
}

/// The new list from the room's current members: you first, then everyone in
/// the order they came. People already in `previous` keep their place;
/// newcomers go at the end in the order given. The room's own dictionary has
/// no order, so the list keeps it.
public func orderRoster(previous: [Member], current: [Member]) -> [Member] {
    var byId: [String: Member] = [:]
    for m in current { byId[m.identity] = m }
    let kept = previous.compactMap { byId[$0.identity] }
    let keptIds = Set(kept.map(\.identity))
    let added = current.filter { !keptIds.contains($0.identity) }
    let all = kept + added
    return all.filter(\.isLocal) + all.filter { !$0.isLocal }
}

/// Who was in `previous` and is not in `current`: people who left while the SDK reconnected.
public func droppedFrom(previous: [Member], current: [Member]) -> [Member] {
    let ids = Set(current.map(\.identity))
    return previous.filter { !$0.isLocal && !ids.contains($0.identity) }
}

/// The line under the list when someone leaves, from `participantLeft`'s reason.
public func leftLine(name: String, reason: String?) -> String {
    switch reason {
    case "left": return "\(name) left"
    case "kicked": return "\(name) was removed from the call"
    case "banned": return "\(name) was removed and banned from the room"
    case "moderation": return "\(name) was removed by moderation"
    case "timeout": return "\(name) lost their connection"
    case "replaced": return "\(name) joined again from another device"
    case "room_closed": return "The room was closed"
    case nil: return "\(name) left while you were reconnecting"
    case let other?: return "\(name) left (\(other))" // reasons a newer server may add
    }
}

/// What VoiceOver reads for a row.
public func rowLabel(_ m: Member) -> String {
    func word(_ media: Media) -> String {
        switch media {
        case .off: return "off"
        case .muted: return "muted"
        case .on: return "on"
        }
    }
    return "\(m.name)\(m.isLocal ? " (you)" : ""), microphone \(word(m.microphone)), camera \(word(m.camera)), connection \(m.quality)"
}
