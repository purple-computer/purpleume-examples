// A video call in UIKit with the purpleUMe iOS SDK. The scene shows the join
// screen in a navigation controller; joining pushes the call screen, which
// owns the room. Tokens come from the server in server/; the API key secret
// never reaches the app.
import CallCore
import Foundation
import os
import UIKit

/// What the app logs: `log stream --predicate 'subsystem == "com.example.purpleume.uikit"'`.
let callLog = Logger(subsystem: "com.example.purpleume.uikit", category: "call")

/// The token server of Info.plist (TokenServerURL, set in Config.xcconfig).
let tokenServer: TokenServer = {
    let address = Bundle.main.object(forInfoDictionaryKey: "TokenServerURL") as? String ?? ""
    return TokenServer(base: URL(string: address) ?? URL(string: "http://127.0.0.1:3001")!, http: URLSessionHTTP())
}()

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        true
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: scene)
        window.rootViewController = UINavigationController(rootViewController: JoinViewController())
        window.makeKeyAndVisible()
        self.window = window
    }
}
