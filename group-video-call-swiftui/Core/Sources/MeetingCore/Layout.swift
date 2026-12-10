// The grid's arithmetic and the spotlight, kept apart from SwiftUI and the
// SDK so that `swift test` can check them.
import Foundation

/// What kind of picture a tile shows.
public enum TileKind: String, Sendable {
    case camera
    case screen
}

/// Columns for `n` camera tiles: 1, 1, 2, 2, 2, 3, 3, 3, 3, 3, 4 ...
public func columnsFor(_ n: Int) -> Int {
    max(1, Int(Double(n).squareRoot().rounded(.up)))
}

/// The key of a tile: one camera tile per person, one more while they share the screen.
public func tileKey(_ identity: String, _ kind: TileKind) -> String {
    "\(identity)/\(kind.rawValue)"
}

/// Screen shares first (they span the whole row), then you, then everyone else in the order given.
public func orderTiles<T>(_ tiles: [T], kind: (T) -> TileKind, isLocal: (T) -> Bool) -> [T] {
    func rank(_ t: T) -> Int { kind(t) == .screen ? 0 : isLocal(t) ? 1 : 2 }
    // enumerated() keeps the sort stable.
    return tiles.enumerated().sorted { (rank($0.element), $0.offset) < (rank($1.element), $1.offset) }.map(\.element)
}

/// The spotlight after a tap on `tapped`: tapping the spotlighted tile again goes back to the grid.
public func toggleSpotlight(_ current: String?, tapped: String) -> String? {
    current == tapped ? nil : tapped
}

/// The spotlight, or none when that tile is gone (the person left, the share
/// stopped). A screen share someone else just started takes the whole screen
/// when nothing holds the spotlight.
public func nextSpotlight(_ spotlight: String?, present: [String], newShare: String? = nil) -> String? {
    if let spotlight, present.contains(spotlight) { return spotlight }
    if let newShare, present.contains(newShare) { return newShare }
    return nil
}

/// Whoever was there first stays first, so a tile does not jump when someone
/// else joins. Newcomers go last, sorted.
public func arrivalOrder(previous: [String], present: some Collection<String>) -> [String] {
    let here = Set(present)
    let kept = previous.filter { here.contains($0) }
    let keptSet = Set(kept)
    return kept + present.filter { !keptSet.contains($0) }.sorted()
}

/// What to say when the meeting ends for you, from `DisconnectReason.rawValue`.
public func leftMessage(reason: String) -> String {
    switch reason {
    case "client_initiated": return "You left the meeting."
    case "kicked": return "You were removed from the meeting."
    case "room_closed": return "The meeting was closed."
    default: return "The call ended: \(reason)"
    }
}
