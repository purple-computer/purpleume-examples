// Text chat in a SwiftUI call: ConnectOptions(messages: true), room.messages
// into a List, and room.sendMessage(_:topic:to:).
import OSLog
import SwiftUI

/// The app's log: `log stream --predicate 'subsystem == "com.example.purpleume.recipe-messages-chat-swiftui"'`.
let log = Logger(subsystem: "com.example.purpleume.recipe-messages-chat-swiftui", category: "call")

@main
struct MessagesChatApp: App {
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
