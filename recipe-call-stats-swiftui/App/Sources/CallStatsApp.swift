// Call stats in a SwiftUI call: room.stats() every two seconds while the
// stats sheet is open, with the round trip, packet loss and bitrates.
import OSLog
import SwiftUI

/// The app's log: `log stream --predicate 'subsystem == "com.example.purpleume.recipe-call-stats-swiftui"'`.
let log = Logger(subsystem: "com.example.purpleume.recipe-call-stats-swiftui", category: "call")

@main
struct CallStatsApp: App {
    @StateObject private var model = CallModel()

    var body: some Scene {
        WindowGroup {
            ContentView(model: model)
        }
    }
}

/// The token server's address, from `TOKEN_SERVER` in project.yml (Info.plist key `TokenServer`).
/// Only the address: the API key secret stays on the server.
let tokenServer = Bundle.main.object(forInfoDictionaryKey: "TokenServer") as? String ?? "http://127.0.0.1:3001"
