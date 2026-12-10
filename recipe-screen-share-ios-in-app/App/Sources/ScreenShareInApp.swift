import PurpleumeRTC
import SwiftUI

@main
struct ScreenShareInAppApp: App {
    @State private var call = CallModel()

    var body: some Scene {
        WindowGroup {
            if let room = call.room {
                CallView(call: call, room: room, local: room.localParticipant)
            } else {
                JoinView(call: call)
            }
        }
    }
}
