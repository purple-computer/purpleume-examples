import PurpleumeRTC
import SwiftUI

@main
struct AudioSessionRecipeApp: App {
    @State private var session = AudioSessionManager()
    @State private var call = CallModel()

    var body: some Scene {
        WindowGroup {
            if let room = call.room {
                CallView(call: call, session: session, room: room, local: room.localParticipant)
            } else {
                JoinView(call: call, session: session)
            }
        }
    }
}
