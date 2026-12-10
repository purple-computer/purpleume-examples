// Connection quality per participant in a SwiftUI call: signal bars from the
// SDK's connectionQuality on every tile, with words for VoiceOver.
import OSLog
import SwiftUI

/// The app's log: `log stream --predicate 'subsystem == "com.example.purpleume.recipe-connection-quality-swiftui"'`.
let log = Logger(subsystem: "com.example.purpleume.recipe-connection-quality-swiftui", category: "call")

@main
struct ConnectionQualityApp: App {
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
