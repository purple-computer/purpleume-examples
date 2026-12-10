// The call screen. It owns the connected room: it is the room's delegate,
// publishes the camera and the microphone, keeps the tiles in a collection
// view with a diffable data source, and puts Mute, Video off, Flip and End in
// the toolbar. Leaving the screen leaves the room.
import CallCore
import PurpleumeRTC
import UIKit

/// One person on screen. `video` is nil while they send no camera.
struct Tile {
    let id: String
    let name: String
    let isLocal: Bool
    let video: Track?
    let videoMuted: Bool
    let audioMuted: Bool
}

final class CallViewController: UIViewController, RoomDelegate {
    /// Called once when the call is over, with the sentence to show (nil: you left).
    var onEnd: ((String?) -> Void)?

    private let room: Room
    private let camera: Bool
    private let microphone: Bool
    private var tiles: [String: Tile] = [:]
    private var order: [String] = []
    private var ended = false

    private let statusLabel = UILabel()
    private var collectionView: UICollectionView!
    private var dataSource: UICollectionViewDiffableDataSource<Int, String>!
    private var columns = 0

    init(room: Room, camera: Bool, microphone: Bool) {
        self.room = room
        self.camera = camera
        self.microphone = microphone
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("not used") }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = room.name
        navigationItem.largeTitleDisplayMode = .never
        navigationItem.hidesBackButton = true
        view.backgroundColor = .systemBackground

        statusLabel.font = .preferredFont(forTextStyle: .footnote)
        statusLabel.textColor = .secondaryLabel
        statusLabel.numberOfLines = 0

        collectionView = UICollectionView(frame: .zero, collectionViewLayout: layout(columns: 1))
        collectionView.backgroundColor = .clear
        let registration = UICollectionView.CellRegistration<TileCell, String> { [weak self] cell, _, id in
            if let tile = self?.tiles[id] { cell.configure(tile) }
        }
        // Keyed by identity: a cell keeps its video view when someone else joins.
        dataSource = UICollectionViewDiffableDataSource(collectionView: collectionView) { collectionView, indexPath, id in
            collectionView.dequeueConfiguredReusableCell(using: registration, for: indexPath, item: id)
        }

        let stack = UIStackView(arrangedSubviews: [statusLabel, collectionView])
        stack.axis = .vertical
        stack.spacing = 8
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 8),
            stack.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
            stack.leadingAnchor.constraint(equalTo: view.layoutMarginsGuide.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: view.layoutMarginsGuide.trailingAnchor),
        ])

        room.delegate = self
        refresh()
        Task { await publish() }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        navigationController?.setToolbarHidden(false, animated: animated)
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        navigationController?.setToolbarHidden(true, animated: animated)
    }

    // purpleume:excerpt start
    /// Publishes what the user allowed. A failure leaves the call going without that device.
    private func publish() async {
        if camera { await attempt { _ = try await self.room.localParticipant.publishCamera() } }
        if microphone { await attempt { _ = try await self.room.localParticipant.publishMicrophone() } }
        if !camera || !microphone { statusLabel.text = "Joined without the camera or the microphone you did not allow." }
        refresh()
    }

    func room(_ room: Room, didReceive event: RoomEvent) {
        switch event {
        case .trackSubscribed(let participant, _, let track):
            callLog.info("subscribed to \(track.kind.rawValue, privacy: .public) of \(participant.identity, privacy: .public)")
        case .reconnecting:
            statusLabel.text = "Reconnecting..."
        case .reconnected:
            statusLabel.text = nil
        case .disconnected(let reason, let error):
            end(endedMessage(reason: reason.rawValue, errorReason: error?.reason))
            return
        default:
            break // new cases are added in minor versions
        }
        refresh()
    }
    // purpleume:excerpt end

    private func attempt(_ run: () async throws -> Void) async {
        do {
            try await run()
        } catch let error as PurpleumeError {
            // On the iOS Simulator the camera throws device_not_found: it has no camera.
            callLog.notice("publish failed: \(error.code.rawValue, privacy: .public)")
            statusLabel.text = failureMessage(code: error.code.rawValue, message: error.message)
        } catch {
            statusLabel.text = error.localizedDescription
        }
    }

    /// Rebuilds the tiles from the room and applies them to the collection view.
    private func refresh() {
        guard !ended else { return }
        let me = room.localParticipant
        order = arrivalOrder(previous: order, present: room.remoteParticipants.keys)
        var next: [String: Tile] = [:]
        for p in order.compactMap({ room.remoteParticipants[$0] }) {
            let cam = p.getPublication(.camera)
            next[p.identity] = Tile(
                id: p.identity, name: p.name ?? p.identity, isLocal: false, video: cam?.track,
                videoMuted: cam?.muted ?? true, audioMuted: p.getPublication(.microphone)?.muted ?? true
            )
        }
        let myCamera = me.getPublication(.camera)
        let local = Tile(
            id: me.identity, name: "You", isLocal: true, video: myCamera?.track,
            videoMuted: myCamera?.muted ?? true, audioMuted: me.getPublication(.microphone)?.muted ?? true
        )
        next[local.id] = local
        tiles = next

        let ids = order + [local.id]
        let wanted = gridColumns(tiles: ids.count)
        if wanted != columns {
            columns = wanted
            collectionView.setCollectionViewLayout(layout(columns: wanted), animated: false)
        }
        var snapshot = NSDiffableDataSourceSnapshot<Int, String>()
        snapshot.appendSections([0])
        snapshot.appendItems(ids)
        // Same identities: the cells stay; reconfigure them for a new track or a mute.
        snapshot.reconfigureItems(ids.filter { dataSource.snapshot().indexOfItem($0) != nil })
        dataSource.apply(snapshot, animatingDifferences: false)
        collectionView.collectionViewLayout.invalidateLayout()
        updateToolbar(micMuted: local.audioMuted, cameraMuted: local.videoMuted)
    }

    /// One column for two people (each half of the screen), two for more; up to three rows in view.
    private func layout(columns: Int) -> UICollectionViewCompositionalLayout {
        UICollectionViewCompositionalLayout { [weak self] _, environment in
            let count = max(self?.tiles.count ?? 1, 1)
            let rows = CGFloat(min((count + columns - 1) / columns, 3))
            let height = max((environment.container.effectiveContentSize.height - 8 * (rows - 1)) / rows, 120)
            let item = NSCollectionLayoutItem(layoutSize: .init(widthDimension: .fractionalWidth(1.0 / CGFloat(columns)), heightDimension: .fractionalHeight(1)))
            item.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: 4, bottom: 0, trailing: 4)
            let group = NSCollectionLayoutGroup.horizontal(layoutSize: .init(widthDimension: .fractionalWidth(1), heightDimension: .absolute(height)), repeatingSubitem: item, count: columns)
            let section = NSCollectionLayoutSection(group: group)
            section.interGroupSpacing = 8
            return section
        }
    }

    private func updateToolbar(micMuted: Bool, cameraMuted: Bool) {
        let mic = UIBarButtonItem(image: UIImage(systemName: micMuted ? "mic.slash.fill" : "mic.fill"), primaryAction: UIAction { [weak self] _ in
            Task { await self?.setMuted(.microphone, !micMuted) }
        })
        mic.accessibilityLabel = micMuted ? "Unmute" : "Mute"
        let video = UIBarButtonItem(image: UIImage(systemName: cameraMuted ? "video.slash.fill" : "video.fill"), primaryAction: UIAction { [weak self] _ in
            Task { await self?.setMuted(.camera, !cameraMuted) }
        })
        video.accessibilityLabel = cameraMuted ? "Video on" : "Video off"
        let flip = UIBarButtonItem(image: UIImage(systemName: "arrow.triangle.2.circlepath.camera"), primaryAction: UIAction { [weak self] _ in
            Task { await self?.switchCamera() }
        })
        flip.accessibilityLabel = "Flip"
        let end = UIBarButtonItem(image: UIImage(systemName: "phone.down.fill"), primaryAction: UIAction { [weak self] _ in
            Task { await self?.leave() }
        })
        end.tintColor = .systemRed
        end.accessibilityLabel = "End"
        let space = UIBarButtonItem.flexibleSpace()
        setToolbarItems([mic, space, video, space, flip, space, end], animated: false)
    }

    private func setMuted(_ source: TrackSource, _ muted: Bool) async {
        guard room.localParticipant.getPublication(source) != nil else { return }
        do {
            // The track stays published and sends nothing while muted.
            try await room.localParticipant.setMuted(source: source, muted: muted)
        } catch let error as PurpleumeError {
            // forbidden: the server muted this track; only the server can lift it.
            statusLabel.text = error.code == .forbidden ? "The server muted your \(source.rawValue)." : failureMessage(code: error.code.rawValue, message: error.message)
        } catch {
            statusLabel.text = error.localizedDescription
        }
        refresh()
    }

    private func switchCamera() async {
        do {
            try await room.localParticipant.switchCamera()
        } catch let error as PurpleumeError {
            statusLabel.text = failureMessage(code: error.code.rawValue, message: error.message)
        } catch {
            statusLabel.text = error.localizedDescription
        }
    }

    private func leave() async {
        await room.disconnect()
        end(nil)
    }

    private func end(_ status: String?) {
        guard !ended else { return }
        ended = true
        room.delegate = nil
        onEnd?(status)
    }
}

/// A tile: the SDK's VideoView, or the first letter of the name while there is no video.
final class TileCell: UICollectionViewCell {
    private let videoView = VideoView()
    private let initial = UILabel()
    private let nameLabel = UILabel()
    private var identity = ""

    override init(frame: CGRect) {
        super.init(frame: frame)
        contentView.backgroundColor = UIColor(white: 0.2, alpha: 1)
        contentView.layer.cornerRadius = 12
        contentView.clipsToBounds = true
        videoView.fit = .fill
        initial.font = .systemFont(ofSize: 44, weight: .semibold)
        initial.textColor = .white
        initial.textAlignment = .center
        nameLabel.font = .preferredFont(forTextStyle: .caption1)
        nameLabel.textColor = .white
        nameLabel.backgroundColor = UIColor.black.withAlphaComponent(0.5)
        for v in [initial, videoView, nameLabel] as [UIView] {
            v.translatesAutoresizingMaskIntoConstraints = false
            contentView.addSubview(v)
        }
        NSLayoutConstraint.activate([
            videoView.topAnchor.constraint(equalTo: contentView.topAnchor),
            videoView.bottomAnchor.constraint(equalTo: contentView.bottomAnchor),
            videoView.leadingAnchor.constraint(equalTo: contentView.leadingAnchor),
            videoView.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
            initial.centerXAnchor.constraint(equalTo: contentView.centerXAnchor),
            initial.centerYAnchor.constraint(equalTo: contentView.centerYAnchor),
            nameLabel.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 6),
            nameLabel.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -6),
        ])
        // The first frame of a remote video, and every change of its size.
        videoView.onVideoSizeChange = { [weak self] size in
            guard let self else { return }
            callLog.info("video of \(self.identity, privacy: .public) is \(Int(size.width))x\(Int(size.height))")
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("not used") }

    func configure(_ tile: Tile) {
        identity = tile.id
        let video = tile.videoMuted ? nil : tile.video
        // Setting the same track again changes nothing; nil detaches the view.
        if videoView.track !== video { videoView.track = video }
        videoView.isHidden = video == nil
        initial.text = String(tile.name.prefix(1)).uppercased()
        nameLabel.text = (tile.audioMuted ? " (muted) " : " ") + tile.name + " "
        accessibilityLabel = tile.name
        isAccessibilityElement = true
    }

    override func prepareForReuse() {
        super.prepareForReuse()
        videoView.track = nil
    }
}
