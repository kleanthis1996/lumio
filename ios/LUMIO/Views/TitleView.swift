import SwiftUI

/// What to play: the film, or an episode, from a position.
struct PlayRequest: Identifiable {
    let id = UUID()
    let meta: MetaDetail
    let video: Video?
    let start: Double
}

struct TitleView: View {
    let meta: MetaPreview
    @EnvironmentObject private var model: AppModel
    @State private var detail: MetaDetail?
    @State private var failed = false
    @State private var season: Int?
    @State private var play: PlayRequest?
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        ScrollView {
            if let detail {
                content(detail)
            } else if failed {
                ErrorBox(message: tr("title.loadFailed")) { Task { await load() } }
                    .padding(.top, 80)
            } else {
                ProgressView().scaleEffect(1.5).tint(Theme.text).padding(.top, 120)
            }
        }
        .background(Theme.midnight.ignoresSafeArea())
        .navigationTitle(meta.name)
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .fullScreenCover(item: $play) { request in
            PlayerScreen(controller: PlaybackController(meta: request.meta, video: request.video, startPosition: request.start, model: model))
        }
    }

    private func load() async {
        failed = false
        do {
            let d = try await AddonClient.meta(addons: model.addons, type: meta.type, id: meta.id, preferred: meta.sourceAddonId)
            detail = d
            if season == nil { season = currentVideo(d)?.season ?? d.seasons.first }
        } catch {
            failed = true
        }
    }

    /// For a series: the episode Continue Watching points at, else the first one.
    private func currentVideo(_ d: MetaDetail) -> Video? {
        guard d.type == "series" || !d.videos.isEmpty else { return nil }
        if let entry = model.library.continueWatching.first(where: { $0.metaId == d.id }), let v = d.videos.first(where: { $0.id == entry.videoId }) { return v }
        return d.videos.first { ($0.season ?? 0) > 0 } ?? d.videos.first
    }

    @ViewBuilder
    private func content(_ d: MetaDetail) -> some View {
        VStack(alignment: .leading, spacing: 24) {
            ZStack(alignment: .bottomLeading) {
                RemoteImage(url: d.preview.background ?? d.preview.poster)
                    .frame(height: sizeClass == .regular ? 420 : 240)
                    .clipped()
                    .overlay(LinearGradient(colors: [.clear, Theme.midnight], startPoint: .center, endPoint: .bottom))
                HStack(alignment: .bottom, spacing: 20) {
                    if sizeClass == .regular {
                        RemoteImage(url: d.preview.poster)
                            .frame(width: 160, height: 240)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                    }
                    VStack(alignment: .leading, spacing: 8) {
                        Text(d.name)
                            .font(.largeTitle.weight(.bold))
                            .foregroundStyle(Theme.text)
                        Text(facts(d))
                            .font(.title3)
                            .foregroundStyle(Theme.muted)
                    }
                }
                .padding(24)
            }

            buttons(d).padding(.horizontal, 24)

            if let text = d.description {
                Text(text)
                    .font(.title3)
                    .foregroundStyle(Theme.text)
                    .frame(maxWidth: 820, alignment: .leading)
                    .padding(.horizontal, 24)
            }
            if !d.cast.isEmpty {
                Text(d.cast.prefix(6).joined(separator: ", "))
                    .font(.body)
                    .foregroundStyle(Theme.muted)
                    .padding(.horizontal, 24)
            }
            if !d.seasons.isEmpty {
                episodes(d)
            }
        }
        .padding(.bottom, 40)
    }

    private func facts(_ d: MetaDetail) -> String {
        var parts: [String] = []
        if let y = d.preview.year { parts.append(String(y)) }
        if let r = d.runtime { parts.append(r) }
        if let rating = d.rating { parts.append("★ \(rating)") }
        if !d.preview.genres.isEmpty { parts.append(d.preview.genres.prefix(3).joined(separator: ", ")) }
        return parts.joined(separator: " · ")
    }

    @ViewBuilder
    private func buttons(_ d: MetaDetail) -> some View {
        let video = currentVideo(d)
        let videoId = video?.id ?? d.id
        let progress = model.progress(for: videoId)
        let resumable = (progress?.position ?? 0) > 30 && !model.isWatched(videoId)
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) { buttonList(d, video: video, progress: progress, resumable: resumable) }
            VStack(alignment: .leading, spacing: 12) { buttonList(d, video: video, progress: progress, resumable: resumable) }
        }
    }

    @ViewBuilder
    private func buttonList(_ d: MetaDetail, video: Video?, progress: VideoProgress?, resumable: Bool) -> some View {
        Button {
            play = PlayRequest(meta: d, video: video, start: resumable ? progress?.position ?? 0 : 0)
        } label: {
            Label(resumable ? tr("title.resume", ["time": clock(progress?.position ?? 0)]) : tr("title.play"), systemImage: "play.fill")
        }
        .buttonStyle(PrimaryButtonStyle())
        if resumable {
            Button {
                play = PlayRequest(meta: d, video: video, start: 0)
            } label: {
                Label(tr("title.fromStart"), systemImage: "backward.end.fill")
            }
            .buttonStyle(SecondaryButtonStyle())
        }
        Button {
            model.toggleList(d.preview)
        } label: {
            Label(model.isSaved(d.id) ? tr("title.inList") : tr("title.addList"), systemImage: model.isSaved(d.id) ? "checkmark" : "plus")
        }
        .buttonStyle(SecondaryButtonStyle())
    }

    @ViewBuilder
    private func episodes(_ d: MetaDetail) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 10) {
                    ForEach(d.seasons, id: \.self) { s in
                        Button(s == 0 ? "★" : tr("title.season", ["n": String(s)])) { season = s }
                            .font(.headline)
                            .foregroundStyle(season == s ? Theme.onAccent : Theme.text)
                            .padding(.horizontal, 16)
                            .frame(minHeight: 44)
                            .background(season == s ? Theme.accent : Theme.indigo, in: Capsule())
                    }
                }
                .padding(.horizontal, 24)
            }
            LazyVStack(spacing: 12) {
                ForEach(d.videos.filter { $0.season == season }) { v in
                    Button {
                        let p = model.progress(for: v.id)
                        let resume = (p?.position ?? 0) > 30 && !model.isWatched(v.id)
                        play = PlayRequest(meta: d, video: v, start: resume ? p?.position ?? 0 : 0)
                    } label: {
                        EpisodeRow(video: v, progress: model.progress(for: v.id), watched: model.isWatched(v.id))
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 24)
        }
    }
}

struct EpisodeRow: View {
    let video: Video
    let progress: VideoProgress?
    let watched: Bool

    var body: some View {
        HStack(spacing: 16) {
            ZStack(alignment: .bottomLeading) {
                RemoteImage(url: video.thumbnail)
                    .frame(width: 160, height: 90)
                    .clipped()
                if let p = progress, p.duration > 0, p.position > 0, !watched {
                    Rectangle().fill(Theme.accent).frame(width: 160 * min(1, p.position / p.duration), height: 5)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 10))
            VStack(alignment: .leading, spacing: 6) {
                Text(video.episode.map { "\($0). \(video.title)" } ?? video.title)
                    .font(.headline)
                    .foregroundStyle(Theme.text)
                    .lineLimit(2)
                if let o = video.overview {
                    Text(o).font(.subheadline).foregroundStyle(Theme.muted).lineLimit(2)
                }
                if watched {
                    Label(tr("title.watched"), systemImage: "checkmark.circle.fill")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(Theme.accent)
                }
            }
            Spacer(minLength: 0)
            Image(systemName: "play.circle.fill").font(.system(size: 32)).foregroundStyle(Theme.accent)
        }
        .padding(12)
        .background(Theme.navy, in: RoundedRectangle(cornerRadius: 14))
        .contentShape(Rectangle())
    }
}
