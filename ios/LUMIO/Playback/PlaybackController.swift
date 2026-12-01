import AVFoundation
import AVKit
import SwiftUI

/// Smart Play on iPhone and iPad: asks the addons, lets the shared rules choose (lumio-core.js),
/// and tries the best sources one after another with Apple's player until one plays.
@MainActor
final class PlaybackController: ObservableObject {
    enum Status: Equatable {
        case preparing
        case trying
        case playing
        case failed(String)
    }

    @Published private(set) var status: Status = .preparing
    let player = AVPlayer()
    let subtitles = SubtitleController()
    private var subtitleObserver: Any?

    let meta: MetaDetail
    let video: Video?
    private let model: AppModel
    private var sources: [LumioCore.Source] = []
    private var attempt = 0
    private var startPosition: Double
    private var statusObservation: NSKeyValueObservation?
    private var timeObserver: Any?
    private var endObserver: NSObjectProtocol?
    private var watchdog: Task<Void, Never>?
    private var lastSaved: Double = 0
    private static let maxAttempts = 5

    init(meta: MetaDetail, video: Video?, startPosition: Double, model: AppModel) {
        self.meta = meta
        self.video = video
        self.startPosition = startPosition
        self.model = model
    }

    var title: String {
        guard let video, let s = video.season, let e = video.episode else { return meta.name }
        return "\(meta.name) · \(s)×\(e)"
    }

    func start() async {
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
        try? AVAudioSession.sharedInstance().setActive(true)
        status = .preparing
        let replies = await AddonClient.streams(addons: model.addons, type: meta.type, videoId: video?.id ?? meta.id)
        if replies.allSatisfy({ $0.raw == nil }) {
            status = .failed(replies.isEmpty ? tr("player.noSources") : tr("player.addonsFailed"))
            return
        }
        let plan = LumioCore.shared.planSources(replies: replies, meta: meta, video: video, preferredAudio: model.settings.audioLanguage, failures: model.failedSources, maxResolution: model.settings.maxResolution)
        sources = plan.sources
        guard !sources.isEmpty else {
            let mkv = (plan.skipped["unsupported-container"] ?? 0) > 0
            status = .failed(mkv ? tr("player.noSourcesMkv") : tr("player.noSources"))
            return
        }
        // Look inside the best versions before playing, so the first one shown is one this
        // device can really play (picture included), not one that turns out sound-only.
        sources = await preflight(sources)
        attempt = 0
        observeTime()
        play(sources[0], asset: checkedAssets[sources[0].id])
    }

    /* ---------------------------------------------------------------- checking versions first */

    private enum Check {
        /// Its video is in a format this device shows.
        case good(AVURLAsset)
        /// Couldn't be read in time (or a stream format that only reveals itself when playing).
        case unknown
        /// Doesn't open, has no picture this device can show, or is the debrid "being downloaded" notice.
        case bad
    }

    private var checkedAssets: [String: AVURLAsset] = [:]

    private static func fourCC(_ s: String) -> FourCharCode {
        s.utf8.reduce(0) { ($0 << 8) | FourCharCode($1) }
    }

    /// Video formats Apple's player shows on every iPhone and iPad LUMIO supports. Not included:
    /// "hev1" / "dvhe" (HEVC and Dolby Vision stored in a way Apple's player plays sound-only).
    private static let playableVideo: Set<FourCharCode> = Set(["avc1", "avc3", "hvc1", "dvh1", "mp4v"].map { fourCC($0) })

    /// Reads the start of the file (a second or two) and decides.
    private func check(_ source: LumioCore.Source) async -> Check {
        if source.kind == "hls" { return .unknown }
        let asset = AVURLAsset(url: source.url)
        guard let tracks = try? await asset.loadTracks(withMediaType: .video) else { return .bad }
        var playable = false
        for track in tracks {
            guard let formats = try? await track.load(.formatDescriptions) else { continue }
            if formats.contains(where: { Self.playableVideo.contains(CMFormatDescriptionGetMediaSubType($0)) }) {
                playable = true
                break
            }
        }
        guard playable else { return .bad }
        if let duration = try? await asset.load(.duration), duration.seconds.isFinite, LumioCore.shared.isPlaceholder(duration: duration.seconds, meta: meta, video: video) {
            return .bad
        }
        return .good(asset)
    }

    /// The same check with a time limit: a version that takes too long to answer is "unknown".
    private func checkWithin(_ source: LumioCore.Source, seconds: Double) async -> Check {
        await withTaskGroup(of: Check?.self) { group in
            group.addTask { await self.check(source) }
            group.addTask {
                try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
                return nil
            }
            let first = await group.next() ?? nil
            group.cancelAll()
            return first ?? .unknown
        }
    }

    /// Checks the best versions three at a time, in order, and puts the first good one first.
    /// Bad ones are dropped (and remembered); unknown ones stay, after the good one.
    private func preflight(_ list: [LumioCore.Source]) async -> [LumioCore.Source] {
        var good: [LumioCore.Source] = []
        var unknown: [LumioCore.Source] = []
        var index = 0
        while index < list.count && index < 9 && good.isEmpty {
            let batch = Array(list[index..<min(index + 3, list.count)])
            var results = [Check](repeating: .unknown, count: batch.count)
            await withTaskGroup(of: (Int, Check).self) { group in
                for (i, source) in batch.enumerated() {
                    group.addTask { (i, await self.checkWithin(source, seconds: 8)) }
                }
                for await (i, result) in group { results[i] = result }
            }
            for (source, result) in zip(batch, results) {
                switch result {
                case .good(let asset):
                    checkedAssets[source.id] = asset
                    good.append(source)
                case .unknown:
                    unknown.append(source)
                case .bad:
                    model.recordFailure(source.id)
                }
            }
            index += batch.count
        }
        let rest = list.dropFirst(index)
        let ordered = good + unknown + rest
        // Nothing passed the check: still try them all rather than stop.
        return ordered.isEmpty ? list : ordered
    }

    private func play(_ source: LumioCore.Source, asset: AVURLAsset? = nil) {
        watchdog?.cancel()
        statusObservation = nil
        let item = asset.map { AVPlayerItem(asset: $0) } ?? AVPlayerItem(url: source.url)
        item.preferredForwardBufferDuration = 0
        statusObservation = item.observe(\.status, options: [.new]) { [weak self] item, _ in
            Task { @MainActor in self?.itemStatusChanged(item) }
        }
        if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
        endObserver = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.save(final: true) }
        }
        player.replaceCurrentItem(with: item)
        // A source that hasn't started after 25 seconds is skipped.
        watchdog = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 25_000_000_000)
            guard !Task.isCancelled else { return }
            await MainActor.run {
                guard let self, self.status != .playing else { return }
                self.next()
            }
        }
    }

    private func itemStatusChanged(_ item: AVPlayerItem) {
        guard item === player.currentItem else { return }
        switch item.status {
        case .readyToPlay:
            guard status != .playing else { return }
            watchdog?.cancel()
            let sourceAttempt = attempt
            Task {
                // A short notice video instead of the film: try the next version.
                guard let duration = try? await item.asset.load(.duration), duration.seconds.isFinite else { return }
                if self.attempt == sourceAttempt, item === self.player.currentItem, LumioCore.shared.isPlaceholder(duration: duration.seconds, meta: self.meta, video: self.video), self.attempt + 1 < self.sources.count {
                    self.next()
                }
            }
            Task {
                // Sound but no picture: Apple's player can't show this file's video
                // (for example HEVC stored as "hev1"). Treat it as a failed version.
                try? await Task.sleep(nanoseconds: 6_000_000_000)
                guard self.attempt == sourceAttempt, item === self.player.currentItem, item.presentationSize == .zero else { return }
                let noVideo = !(await Self.hasPlayableVideoTrack(item))
                let soundOnly = self.player.currentTime().seconds > self.startPosition + 2
                if noVideo || soundOnly { self.next() }
            }
            status = .playing
            let source = sources[min(attempt, sources.count - 1)]
            Task {
                let duration = (try? await item.asset.load(.duration))?.seconds ?? 0
                await self.subtitles.load(addons: self.model.addons, meta: self.meta, video: self.video, source: source, duration: duration.isFinite ? duration : 0, preference: self.model.settings.subtitleLanguage)
            }
            if startPosition > 5 {
                player.seek(to: CMTime(seconds: startPosition, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
            }
            player.play()
            Task { await chooseAudio(item) }
        case .failed:
            next()
        default:
            break
        }
    }

    /// True when the file has a video track Apple's player says it can play.
    private static func hasPlayableVideoTrack(_ item: AVPlayerItem) async -> Bool {
        guard let tracks = try? await item.asset.loadTracks(withMediaType: .video) else { return false }
        for track in tracks {
            if let playable = try? await track.load(.isPlayable), playable { return true }
        }
        return false
    }

    /// Another source: the same position, the next best version.
    private func next() {
        if attempt < sources.count { model.recordFailure(sources[attempt].id) }
        attempt += 1
        guard attempt < min(sources.count, Self.maxAttempts) else {
            player.replaceCurrentItem(with: nil)
            status = .failed(tr("player.failed"))
            return
        }
        status = .trying
        play(sources[attempt], asset: checkedAssets[sources[attempt].id])
    }

    /// Audio as on the TVs: Greek when the viewer chose Greek, otherwise the original language
    /// (when the metadata states it), then English; never a commentary track by choice.
    private func chooseAudio(_ item: AVPlayerItem) async {
        guard let group = try? await item.asset.loadMediaSelectionGroup(for: .audible) else { return }
        var wanted: [String] = []
        if model.settings.audioLanguage == "el" { wanted.append("el") }
        if let original = LumioCore.shared.originalLanguage(meta.language) { wanted.append(original) }
        wanted.append("en")
        let regular = group.options.filter { option in
            let name = option.displayName.lowercased()
            return !name.contains("commentary") && !name.contains("σχόλια") && !option.hasMediaCharacteristic(.describesVideoForAccessibility)
        }
        for code in wanted {
            if let option = regular.first(where: { ($0.extendedLanguageTag ?? $0.locale?.identifier ?? "").lowercased().hasPrefix(code) }) {
                item.select(option, in: group)
                return
            }
        }
        if let current = item.currentMediaSelection.selectedMediaOption(in: group), !regular.contains(current), let first = regular.first {
            item.select(first, in: group)
        }
    }

    /// Subtitle choice from the player's menu. Greek, English and Off become the setting, as on the TVs.
    func chooseSubtitles(_ lang: String?) {
        let code = lang ?? "off"
        if ["el", "en", "off"].contains(code) { model.setSubtitleLanguage(code) }
        Task { await subtitles.choose(lang) }
    }

    private func observeTime() {
        if let timeObserver { player.removeTimeObserver(timeObserver) }
        if let subtitleObserver { player.removeTimeObserver(subtitleObserver) }
        subtitleObserver = player.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 5), queue: .main) { [weak self] time in
            let seconds = time.seconds
            Task { @MainActor in self?.subtitles.update(time: seconds) }
        }
        timeObserver = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 15, preferredTimescale: 1), queue: .main) { [weak self] _ in
            Task { @MainActor in self?.save(final: false) }
        }
    }

    /// The next episode, for Continue Watching after this one ends (specials skipped).
    private var nextVideo: Video? {
        guard let video, let i = meta.videos.firstIndex(of: video) else { return nil }
        return meta.videos[(i + 1)...].first { ($0.season ?? 0) > 0 }
    }

    func save(final: Bool) {
        guard status == .playing, let item = player.currentItem else { return }
        let position = player.currentTime().seconds
        let duration = item.duration.seconds
        guard position.isFinite, duration.isFinite, duration > 0 else { return }
        if !final && abs(position - lastSaved) < 5 { return }
        lastSaved = position
        model.recordProgress(meta: meta.preview, video: video, next: nextVideo, position: final && position >= duration - 1 ? duration : position, duration: duration)
    }

    func stop() {
        save(final: true)
        watchdog?.cancel()
        player.pause()
        if let timeObserver { player.removeTimeObserver(timeObserver) }
        timeObserver = nil
        if let subtitleObserver { player.removeTimeObserver(subtitleObserver) }
        subtitleObserver = nil
        if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
        endObserver = nil
        statusObservation = nil
        player.replaceCurrentItem(with: nil)
    }
}

/// Apple's player with its standard controls (audio and subtitle menu included). A tap anywhere
/// is also reported to LUMIO (without taking it from the player), to show LUMIO's own buttons.
struct SystemPlayer: UIViewControllerRepresentable {
    let player: AVPlayer
    var onTap: () -> Void = {}

    func makeCoordinator() -> Coordinator { Coordinator(onTap: onTap) }

    func makeUIViewController(context: Context) -> AVPlayerViewController {
        let vc = AVPlayerViewController()
        vc.player = player
        vc.allowsPictureInPicturePlayback = false
        vc.canStartPictureInPictureAutomaticallyFromInline = false
        let tap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.tapped))
        tap.cancelsTouchesInView = false
        tap.delegate = context.coordinator
        vc.view.addGestureRecognizer(tap)
        return vc
    }

    func updateUIViewController(_ vc: AVPlayerViewController, context: Context) {
        context.coordinator.onTap = onTap
    }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var onTap: () -> Void

        init(onTap: @escaping () -> Void) {
            self.onTap = onTap
        }

        @objc func tapped() { onTap() }

        func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
    }
}

struct PlayerScreen: View {
    @StateObject var controller: PlaybackController
    @Environment(\.dismiss) private var dismiss
    @State private var showSubtitles = false
    /// LUMIO's buttons (Close, title, Subtitles): always shown while getting ready; while the
    /// film plays they appear on a tap and hide again after a few seconds.
    @State private var barVisible = true
    @State private var hideTask: Task<Void, Never>?

    private var playing: Bool { controller.status == .playing }

    var body: some View {
        ZStack(alignment: .top) {
            Color.black.ignoresSafeArea()
            SystemPlayer(player: controller.player, onTap: { showBar() })
                .opacity(playing ? 1 : 0)
                .ignoresSafeArea(edges: .bottom)
            if playing {
                SubtitleOverlay(subtitles: controller.subtitles)
            }
            switch controller.status {
            case .preparing, .trying:
                VStack(spacing: 16) {
                    ProgressView().scaleEffect(1.6).tint(Theme.text)
                    Text(controller.status == .trying ? tr("player.trying") : tr("player.preparing"))
                        .font(.title3)
                        .foregroundStyle(Theme.text)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            case .failed(let message):
                VStack(spacing: 20) {
                    Image(systemName: "exclamationmark.circle").font(.system(size: 48)).foregroundStyle(Theme.warm)
                    Text(message).font(.title3).foregroundStyle(Theme.text).multilineTextAlignment(.center).padding(.horizontal, 32)
                    Button(tr("common.close")) { close() }
                        .buttonStyle(PrimaryButtonStyle())
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            case .playing:
                EmptyView()
            }
            if barVisible || !playing {
                topBar
                    .transition(.opacity)
            }
        }
        .background(Color.black.ignoresSafeArea())
        .task { await controller.start() }
        .onChange(of: playing) { _, isPlaying in
            if isPlaying { showBar() } else { hideTask?.cancel() }
        }
        .onChange(of: showSubtitles) { _, open in
            if !open { showBar() }
        }
        .sheet(isPresented: $showSubtitles) {
            SubtitleSheet(subtitles: controller.subtitles) { lang in
                controller.chooseSubtitles(lang)
            }
        }
        .onDisappear {
            hideTask?.cancel()
            controller.stop()
        }
        .statusBarHidden(true)
        .persistentSystemOverlays(.hidden)
    }

    private var topBar: some View {
        HStack(spacing: 16) {
            Button(action: close) {
                Label(tr("common.close"), systemImage: "xmark")
                    .font(.title3.weight(.semibold))
                    .padding(.horizontal, 16)
                    .frame(minHeight: 48)
                    .background(Theme.indigo, in: Capsule())
            }
            .foregroundStyle(Theme.text)
            Text(controller.title)
                .font(.title3.weight(.semibold))
                .foregroundStyle(Theme.text)
                .lineLimit(1)
                .shadow(color: .black.opacity(0.8), radius: 4)
            Spacer()
            if playing {
                Button {
                    showSubtitles = true
                } label: {
                    Label(tr("player.subtitles"), systemImage: "captions.bubble")
                        .font(.title3.weight(.semibold))
                        .padding(.horizontal, 16)
                        .frame(minHeight: 48)
                        .background(Theme.indigo, in: Capsule())
                }
                .foregroundStyle(Theme.text)
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .padding(.bottom, 28)
        .background(LinearGradient(colors: [.black.opacity(0.75), .clear], startPoint: .top, endPoint: .bottom).ignoresSafeArea(edges: .top))
    }

    /// Shows the buttons and hides them again after 4 seconds while the film plays.
    private func showBar() {
        withAnimation(.easeOut(duration: 0.2)) { barVisible = true }
        hideTask?.cancel()
        hideTask = Task { @MainActor in
            try? await Task.sleep(nanoseconds: 4_000_000_000)
            guard !Task.isCancelled, playing, !showSubtitles else { return }
            withAnimation(.easeIn(duration: 0.3)) { barVisible = false }
        }
    }

    private func close() {
        hideTask?.cancel()
        controller.stop()
        dismiss()
    }
}
