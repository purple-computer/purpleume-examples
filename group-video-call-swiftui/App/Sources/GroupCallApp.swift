// A group video meeting in SwiftUI with the purpleUMe iOS SDK. The home
// screen makes or enters a meeting id; joining creates one MeetingModel,
// which holds the room until you leave. The server in server/ makes the
// meeting ids and the tokens; the API key secret never reaches the app.
import Foundation
import MeetingCore
import SwiftUI

@main
struct GroupCallApp: App {
    private let api: MeetingAPI = {
        let address = Bundle.main.object(forInfoDictionaryKey: "ServerURL") as? String ?? ""
        return MeetingAPI(base: URL(string: address) ?? URL(string: "http://127.0.0.1:3001")!, http: URLSessionHTTP())
    }()
    @State private var meeting: MeetingModel?

    var body: some Scene {
        WindowGroup {
            if let meeting {
                CallView(model: meeting) { self.meeting = nil }
                    .task { await meeting.join() }
            } else {
                HomeView(api: api) { attendee in meeting = MeetingModel(api: api, attendee: attendee) }
            }
        }
    }
}
