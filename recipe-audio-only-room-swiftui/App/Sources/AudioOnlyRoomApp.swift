import PurpleumeRTC
import SwiftUI

@main
struct AudioOnlyRoomApp: App {
    @State private var call = CallModel()

    var body: some Scene {
        WindowGroup {
            if let room = call.room {
                CallView(call: call, room: room, audio: room.audio)
            } else {
                JoinView(call: call)
            }
        }
    }
}
