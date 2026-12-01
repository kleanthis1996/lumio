import SwiftUI

/// Subtitles from the viewer's subtitle addons, chosen and checked with the TVs' rules
/// (the language as set in Settings, the stream's own subtitles first, then release-name
/// matches; each file checked against the video's length and corrected for 23.976 ↔ 25 fps).
/// LUMIO draws them itself, large and a little above the bottom edge.
@MainActor
final class SubtitleController: ObservableObject {
    @Published private(set) var text: String?
    /// The language being shown (ISO 639-1), nil when off.
    @Published private(set) var language: String?
    @Published private(set) var languages: [String] = []
    @Published private(set) var searching = false
    @Published private(set) var notice: String?
    /// Seconds; positive shows the lines later.
    @Published private(set) var offset: Double = 0

    private var cues: [LumioCore.Cue] = []
    private var plan = LumioCore.SubtitlePlan(wanted: nil, languages: [], ranked: [:])
    private var tried = Set<URL>()
    private var duration: Double = 0
    private var loadedFor = ""

    var hasCurrent: Bool { !cues.isEmpty }

    /// Looks for subtitles once per version played.
    func load(addons: [Addon], meta: MetaDetail, video: Video?, source: LumioCore.Source, duration: Double, preference: String) async {
        guard loadedFor != source.id else { return }
        loadedFor = source.id
        self.duration = duration
        searching = true
        let found = await AddonClient.subtitles(addons: addons, type: meta.type, videoId: video?.id ?? meta.id, source: source)
        plan = LumioCore.shared.planSubtitles(subtitles: found, embedded: source.subtitles, preference: preference, declaredAudio: source.languages, filename: source.filename)
        languages = plan.languages
        searching = false
        await choose(language ?? plan.wanted)
    }

    /// Shows subtitles in this language (nil: off).
    func choose(_ lang: String?) async {
        cues = []
        text = nil
        offset = 0
        notice = nil
        tried = []
        language = lang
        guard let lang else { return }
        await findNext(lang)
    }

    /// The current file is out of time: the next one in the same language.
    func tryOther() async {
        guard let lang = language else { return }
        cues = []
        text = nil
        offset = 0
        await findNext(lang)
    }

    private func findNext(_ lang: String) async {
        let candidates = (plan.ranked[lang] ?? []).filter { !tried.contains($0.url) }
        guard !candidates.isEmpty else {
            notice = (plan.ranked[lang] ?? []).isEmpty
                ? tr("player.subtitlesUnavailable", ["language": LumioCore.shared.languageName(lang)])
                : tr("player.subtitlesNoneFit", ["language": LumioCore.shared.languageName(lang)])
            return
        }
        searching = true
        defer { searching = false }
        for ref in candidates.prefix(10) {
            tried.insert(ref.url)
            guard let raw = await AddonClient.subtitleText(ref.url), let fitted = LumioCore.shared.prepareSubtitle(raw, duration: duration) else { continue }
            // The viewer chose something else meanwhile.
            guard language == lang else { return }
            cues = fitted
            notice = nil
            return
        }
        notice = tr("player.subtitlesNoneFit", ["language": LumioCore.shared.languageName(lang)])
    }

    func shift(_ seconds: Double) {
        offset = (offset + seconds * 10).rounded() / 10
    }

    /// Called several times a second with the player's position.
    func update(time: Double) {
        let next = cueText(at: time - offset)
        if next != text { text = next }
    }

    private func cueText(at t: Double) -> String? {
        var lo = 0, hi = cues.count - 1, found = -1
        while lo <= hi {
            let mid = (lo + hi) / 2
            if cues[mid].start <= t { found = mid; lo = mid + 1 } else { hi = mid - 1 }
        }
        guard found >= 0 else { return nil }
        var lines: [String] = []
        var i = found
        // Overlapping lines are shown together.
        while i >= 0 && found - i < 4 {
            if cues[i].start <= t && t < cues[i].end { lines.insert(cues[i].text, at: 0) }
            i -= 1
        }
        return lines.isEmpty ? nil : lines.joined(separator: "\n")
    }
}

/// The lines on screen: large, white on a dark band, a little above the bottom edge.
struct SubtitleOverlay: View {
    @ObservedObject var subtitles: SubtitleController

    var body: some View {
        VStack {
            Spacer()
            if let text = subtitles.text {
                Text(text)
                    .font(.system(size: UIDevice.current.userInterfaceIdiom == .pad ? 30 : 22, weight: .semibold))
                    .foregroundStyle(.white)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 6)
                    .background(Color.black.opacity(0.6), in: RoundedRectangle(cornerRadius: 8))
                    .padding(.horizontal, 24)
                    .padding(.bottom, UIDevice.current.userInterfaceIdiom == .pad ? 110 : 80)
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// Subtitles menu: Off, the languages on offer, "Try others" and timing.
struct SubtitleSheet: View {
    @ObservedObject var subtitles: SubtitleController
    let onChoose: (String?) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    row(tr("player.subtitlesOff"), selected: subtitles.language == nil) { onChoose(nil) }
                    ForEach(subtitles.languages, id: \.self) { lang in
                        row(LumioCore.shared.languageName(lang), selected: subtitles.language == lang) { onChoose(lang) }
                    }
                    if subtitles.languages.isEmpty && !subtitles.searching {
                        Text(tr("player.subtitlesNoneAtAll")).foregroundStyle(Theme.muted)
                    }
                } footer: {
                    if subtitles.searching {
                        Label(tr("player.subtitlesSearching"), systemImage: "magnifyingglass")
                    } else if let notice = subtitles.notice {
                        Text(notice)
                    }
                }
                if subtitles.language != nil && subtitles.hasCurrent {
                    Section {
                        Button(tr("player.subtitlesTryOther")) {
                            Task { await subtitles.tryOther() }
                        }
                        .font(.title3)
                        HStack(spacing: 12) {
                            Text(tr("player.subtitlesTiming")).font(.title3)
                            Spacer()
                            Button(tr("player.earlier")) { subtitles.shift(-0.5) }
                                .buttonStyle(SecondaryButtonStyle())
                            Text(String(format: "%+.1f s", subtitles.offset))
                                .font(.body.monospacedDigit())
                                .frame(minWidth: 64)
                            Button(tr("player.later")) { subtitles.shift(0.5) }
                                .buttonStyle(SecondaryButtonStyle())
                        }
                    }
                }
            }
            .navigationTitle(tr("player.subtitles"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(tr("common.close")) { dismiss() }.font(.title3)
                }
            }
        }
        .preferredColorScheme(.dark)
    }

    private func row(_ title: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack {
                Text(title).font(.title3).foregroundStyle(Theme.text)
                Spacer()
                if selected { Image(systemName: "checkmark").foregroundStyle(Theme.accent).font(.title3.weight(.semibold)) }
            }
            .frame(minHeight: 44)
        }
    }
}
