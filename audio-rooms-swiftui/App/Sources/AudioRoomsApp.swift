// Live audio talks in SwiftUI with the purpleUMe iOS SDK. The home screen
// lists the live talks and starts new ones; opening a talk creates one
// TalkModel, which holds the room until you leave. The server in server/
// makes the talk ids, the sessions and the tokens; the API key secret never
// reaches the app.
import Foundation
import StageCore
import SwiftUI

@main
struct AudioRoomsApp: App {
    private let api: TalksAPI = {
        let address = Bundle.main.object(forInfoDictionaryKey: "ServerURL") as? String ?? ""
        return TalksAPI(base: URL(string: address) ?? URL(string: "http://127.0.0.1:3001")!, http: URLSessionHTTP())
    }()
    @State private var talk: TalkModel?

    var body: some Scene {
        WindowGroup {
            if let talk {
                TalkView(model: talk) { self.talk = nil }
                    .task { await talk.start() }
            } else {
                HomeView(api: api) { args in talk = TalkModel(api: api, args: args) }
            }
        }
    }
}
