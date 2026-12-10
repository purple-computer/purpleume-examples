// The join screen: the passcode (a stand-in for your sign-in), a name and a
// room name. Join signs in, gets a token, connects, and hands the connected
// room to CallViewController.
import AVFoundation
import CallCore
import PurpleumeRTC
import UIKit

final class JoinViewController: UIViewController, UITextFieldDelegate {
    private let passcodeField = UITextField()
    private let nameField = UITextField()
    private let roomField = UITextField()
    private let joinButton = UIButton(configuration: .filled())
    private let statusLabel = UILabel()
    private let settingsButton = UIButton(configuration: .plain())
    private var joining = false {
        didSet { updateJoinButton() }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Video call"
        view.backgroundColor = .systemGroupedBackground
        navigationController?.navigationBar.prefersLargeTitles = true

        passcodeField.placeholder = "Passcode"
        passcodeField.isSecureTextEntry = true
        passcodeField.textContentType = .password
        nameField.placeholder = "Your name"
        nameField.textContentType = .name
        nameField.text = UserDefaults.standard.string(forKey: "name")
        roomField.placeholder = "Room"
        roomField.autocapitalizationType = .none
        roomField.autocorrectionType = .no
        roomField.text = UserDefaults.standard.string(forKey: "room") ?? "standup"
        for field in [passcodeField, nameField, roomField] {
            field.borderStyle = .roundedRect
            field.delegate = self
            field.addTarget(self, action: #selector(updateJoinButton), for: .editingChanged)
        }

        let hint = UILabel()
        hint.text = "Letters, digits, - and _. Whoever types the same room name joins the same call."
        hint.font = .preferredFont(forTextStyle: .footnote)
        hint.textColor = .secondaryLabel
        hint.numberOfLines = 0

        joinButton.addTarget(self, action: #selector(join), for: .touchUpInside)
        statusLabel.textColor = .systemRed
        statusLabel.numberOfLines = 0
        settingsButton.setTitle("Open Settings", for: .normal)
        settingsButton.isHidden = true
        settingsButton.addAction(UIAction { _ in
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
        }, for: .touchUpInside)

        let stack = UIStackView(arrangedSubviews: [passcodeField, nameField, roomField, hint, joinButton, statusLabel, settingsButton])
        stack.axis = .vertical
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 16),
            stack.leadingAnchor.constraint(equalTo: view.readableContentGuide.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: view.readableContentGuide.trailingAnchor),
        ])
        updateJoinButton()
        prefillForTests()
    }

    @objc private func updateJoinButton() {
        joinButton.setTitle(joining ? "Joining..." : "Join", for: .normal)
        joinButton.isEnabled = !joining && !(passcodeField.text ?? "").isEmpty
            && !trimmedName.isEmpty && isValidRoomName(roomField.text ?? "")
    }

    private var trimmedName: String { (nameField.text ?? "").trimmingCharacters(in: .whitespaces) }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        textField.resignFirstResponder()
        return true
    }

    /// Shows why the call ended, or why joining failed.
    func show(status: String?) {
        statusLabel.text = status
        settingsButton.isHidden = !(status ?? "").contains("Settings")
    }

    // purpleume:excerpt start
    @objc private func join() {
        let (passcode, name, roomName) = (passcodeField.text ?? "", trimmedName, roomField.text ?? "")
        UserDefaults.standard.set(name, forKey: "name")
        UserDefaults.standard.set(roomName, forKey: "room")
        view.endEditing(true)
        show(status: nil)
        joining = true
        Task {
            defer { joining = false }
            let camera = await AVCaptureDevice.requestAccess(for: .video)
            let microphone = await AVCaptureDevice.requestAccess(for: .audio)
            do {
                try await tokenServer.signIn(passcode: passcode, name: name)
                let token = try await tokenServer.token(room: roomName)
                var options = ConnectOptions()
                // The SDK asks the server again when it reconnects after the first token expired.
                options.tokenProvider = { try await tokenServer.token(room: roomName) }
                let room = try await Room.connect(token: token, options: options)
                let call = CallViewController(room: room, camera: camera, microphone: microphone)
                call.onEnd = { [weak self] status in
                    guard let self else { return }
                    show(status: status)
                    navigationController?.popToViewController(self, animated: true)
                }
                navigationController?.pushViewController(call, animated: true)
            } catch let error as TokenServerError {
                show(status: error.message)
            } catch let error as PurpleumeError {
                show(status: failureMessage(code: error.code.rawValue, message: error.message))
            } catch {
                show(status: error.localizedDescription)
            }
        }
    }
    // purpleume:excerpt end

    /// Debug builds only: `xcrun simctl launch` can fill the form and join, for a
    /// test without tapping (SIMCTL_CHILD_CALL_PASSCODE, _CALL_NAME, _CALL_ROOM,
    /// _CALL_AUTOJOIN=1).
    private func prefillForTests() {
        #if DEBUG
        let env = ProcessInfo.processInfo.environment
        if let value = env["CALL_PASSCODE"] { passcodeField.text = value }
        if let value = env["CALL_NAME"] { nameField.text = value }
        if let value = env["CALL_ROOM"] { roomField.text = value }
        updateJoinButton()
        if env["CALL_AUTOJOIN"] == "1", joinButton.isEnabled { join() }
        #endif
    }
}
