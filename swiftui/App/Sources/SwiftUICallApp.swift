// A video call in SwiftUI with the purpleUMe iOS SDK. The app creates one
// CallModel and shows the join screen or the call, depending on its phase.
// Tokens come from the server in server/; the API key secret never reaches
// the app.
import SwiftUI

@main
struct SwiftUICallApp: App {
    @State private var model = CallModel()

    var body: some Scene {
        WindowGroup {
            Group {
                if model.phase == .inCall {
                    CallView(model: model)
                } else {
                    JoinView(model: model)
                }
            }
            .animation(.default, value: model.phase)
        }
    }
}
