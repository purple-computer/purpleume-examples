// A live participant list in a SwiftUI call: rows rebuilt from the room after
// every SDK event, on the main actor, shown in a List.
import OSLog
import SwiftUI

/// The app's log: `log stream --predicate 'subsystem == "com.example.purpleume.recipe-participant-list-swiftui"'`.
let log = Logger(subsystem: "com.example.purpleume.recipe-participant-list-swiftui", category: "call")

@main
struct ParticipantListApp: App {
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
