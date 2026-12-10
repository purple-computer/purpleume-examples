// Moderation state on video tiles in SwiftUI: the SDK's moderation events
// turned into a caption, a card or a badge on each tile.
import OSLog
import SwiftUI

/// The app's log: `log stream --predicate 'subsystem == "com.example.purpleume.recipe-moderation-events-ui-swiftui"'`.
let log = Logger(subsystem: "com.example.purpleume.recipe-moderation-events-ui-swiftui", category: "call")

@main
struct ModerationTilesApp: App {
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
