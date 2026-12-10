import PurpleumeRTC
import SwiftUI

@main
struct CameraMicPermissionsApp: App {
    @State private var permissions = PermissionModel()
    @State private var call = CallModel()

    var body: some Scene {
        WindowGroup {
            if let room = call.room {
                CallView(call: call, room: room, local: room.localParticipant)
            } else {
                GateView(permissions: permissions, call: call)
            }
        }
    }
}
