import SwiftUI

/// What to play: the film, or an episode, from a position.
struct PlayRequest: Identifiable {
    let id = UUID()
    let meta: MetaDetail
    let video: Video?
    let start: Double
}

struct TrailerRequest: Identifiable {
    let id: String
}

struct TitleView: View {
    let meta: MetaPreview
    @EnvironmentObject private var model: AppModel
    @EnvironmentObject private var castService: CastService
    @Environment(\.dismiss) private var dismiss
    @State private var detail: MetaDetail?
    @State private var failed = false
    @State private var season: Int?
    @State private var play: PlayRequest?
    @State private var trailer: TrailerRequest?
    @State private var castRequest: PlayRequest?
    @State private var similar: [MetaPreview] = []
    @State private var scrolled = false
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        GeometryReader { geo in
        ScrollView {
            ScrollOffsetReader(space: "title")
            VStack(alignment: .leading, spacing: 0) {
                VStack(alignment: .leading, spacing: 0) {
                    // Room for the pinned header.
                    Color.clear.frame(height: geo.safeAreaInsets.top + 62)
                    if let detail {
                        content(detail)
                    } else if failed {
                        ErrorBox(message: tr("title.loadFailed")) { Task { await load() } }
                            .frame(maxWidth: .infinity)
                            .padding(.top, 160)
                    } else {
                        ProgressView().scaleEffect(1.5).tint(Theme.text)
                            .frame(maxWidth: .infinity)
                            .padding(.top, 220)
                    }
                }
                .frame(width: geo.size.width)
            }
            // The film's picture behind the top of the page, fading out slowly over what follows
            // (as on Home): no edge where it ends.
            .background(alignment: .top) {
                BlendedBackdrop(url: (detail?.preview ?? meta).background ?? meta.poster)
                    .frame(width: geo.size.width, height: backdropHeight(geo) + BackdropFade.tail)
            }
            .padding(.bottom, 130)
        }
        .coordinateSpace(name: "title")
        .onPreferenceChange(ScrollOffsetKey.self) { offset in
            let now = offset > 60
            if now != scrolled { scrolled = now }
        }
        .ignoresSafeArea(edges: .top)
        .overlay(alignment: .top) {
            PinnedHeader(scrolled: scrolled, topInset: geo.safeAreaInsets.top) { TopBar(back: { dismiss() }) }
                .ignoresSafeArea(edges: .top)
        }
        }
        .background(ScreenBackground())
        .toolbar(.hidden, for: .navigationBar)
        .task { await load() }
        .fullScreenCover(item: $play) { request in
            PlayerScreen(controller: PlaybackController(meta: request.meta, video: request.video, startPosition: request.start, model: model))
        }
        .fullScreenCover(item: $trailer) { t in
            TrailerScreen(youtubeId: t.id)
        }
        .sheet(item: $castRequest) { r in
            CastPicker(meta: r.meta, video: r.video, start: r.start) {}
                .environmentObject(model)
                .environmentObject(castService)
        }
    }

    private func backdropHeight(_ geo: GeometryProxy) -> CGFloat {
        (sizeClass == .regular ? min(760, geo.size.width * 0.78) : 470) + geo.safeAreaInsets.top
    }

    private func load() async {
        failed = false
        do {
            let d = try await AddonClient.meta(addons: model.addons, type: meta.type, id: meta.id, preferred: meta.sourceAddonId)
            detail = d
            if season == nil { season = currentVideo(d)?.season ?? d.seasons.first }
            await loadSimilar(d)
        } catch {
            failed = true
        }
    }

    /// More Like This: titles of the same kind and first genre, from a catalog that can filter by genre.
    private func loadSimilar(_ d: MetaDetail) async {
        guard let genre = d.preview.genres.first else { return }
        let candidates = model.addons.flatMap { addon in addon.catalogs.map { (addon, $0) } }
            .filter { $0.1.type == d.type && ($0.1.genres ?? []).contains(genre) }
        guard let pair = candidates.first else { return }
        let (addon, catalog) = pair
        if let list = try? await AddonClient.catalog(addon, catalog, genre: genre) {
            similar = Array(list.filter { $0.id != d.id }.prefix(15))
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
        VStack(alignment: .leading, spacing: 28) {
            VStack(alignment: .leading, spacing: 14) {
                Text(d.name)
                    .font(.system(size: sizeClass == .regular ? 56 : 36, weight: .bold))
                    .foregroundStyle(Theme.text)
                    .lineLimit(3)
                    .minimumScaleFactor(0.6)
                    .shadow(color: .black.opacity(0.7), radius: 10)
                facts(d)
                if !d.preview.genres.isEmpty {
                    HStack(spacing: 10) {
                        ForEach(d.preview.genres.prefix(3), id: \.self) { g in
                            Text(g)
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(Theme.text)
                                .padding(.horizontal, 20)
                                .padding(.vertical, 8)
                                .background(Theme.midnight.opacity(0.45), in: Capsule())
                                .overlay(Capsule().stroke(Color.white.opacity(0.25), lineWidth: 1))
                        }
                    }
                }
            }
            .padding(.top, sizeClass == .regular ? 300 : 170)

            buttons(d)

            if let text = d.description {
                Text(text)
                    .font(.title3)
                    .foregroundStyle(Theme.text.opacity(0.92))
                    .frame(maxWidth: 820, alignment: .leading)
            }
            if !d.cast.isEmpty { cast(d) }
            if !d.seasons.isEmpty { episodes(d) }
            if !similar.isEmpty {
                VStack(alignment: .leading, spacing: 14) {
                    SectionTitle(title: tr("title.moreLikeThis"))
                    ScrollView(.horizontal, showsIndicators: false) {
                        LazyHStack(spacing: 18) {
                            ForEach(similar) { m in
                                NavigationLink(value: m) { PosterTile(meta: m, width: 170) }
                                    .buttonStyle(.plain)
                            }
                        }
                        .padding(.vertical, 4)
                    }
                }
            }
        }
        .padding(.horizontal, 32)
    }

    private func facts(_ d: MetaDetail) -> some View {
        HStack(spacing: 14) {
            Text([d.preview.year.map { String($0) }, d.runtime].compactMap { $0 }.joined(separator: " · "))
                .foregroundStyle(Theme.text.opacity(0.8))
            if let rating = d.rating {
                HStack(spacing: 5) {
                    Image(systemName: "star.fill").foregroundStyle(Theme.star)
                    Text(rating).foregroundStyle(Theme.text)
                }
            }
        }
        .font(.title3)
    }

    @ViewBuilder
    private func buttons(_ d: MetaDetail) -> some View {
        let video = currentVideo(d)
        let videoId = video?.id ?? d.id
        let progress = model.progress(for: videoId)
        let resumable = (progress?.position ?? 0) > 30 && !model.isWatched(videoId)
        VStack(alignment: .leading, spacing: 18) {
            HStack(spacing: 18) {
                Button {
                    play = PlayRequest(meta: d, video: video, start: resumable ? progress?.position ?? 0 : 0)
                } label: {
                    Label(resumable ? tr("title.resume", ["time": clock(progress?.position ?? 0)]) : tr("title.play"), systemImage: "play.fill")
                        .frame(minWidth: 190)
                }
                .buttonStyle(PlayPillStyle())
                if resumable {
                    roundButton("arrow.counterclockwise", label: tr("title.fromStart")) {
                        play = PlayRequest(meta: d, video: video, start: 0)
                    }
                }
                roundButton(model.isSaved(d.id) ? "checkmark" : "plus", label: model.isSaved(d.id) ? tr("title.inList") : tr("title.addList")) {
                    model.toggleList(d.preview)
                }
                if let id = d.trailers.first {
                    roundButton("play.rectangle", label: tr("title.trailer")) {
                        trailer = TrailerRequest(id: id)
                    }
                }
                if model.cloudSignedIn {
                    roundButton("tv", label: tr("cast.title")) {
                        castRequest = PlayRequest(meta: d, video: video, start: resumable ? progress?.position ?? 0 : 0)
                    }
                }
            }
            if resumable, let p = progress, p.duration > 0 {
                HStack(spacing: 18) {
                    GeometryReader { g in
                        ZStack(alignment: .leading) {
                            Capsule().fill(Color.white.opacity(0.18))
                            Capsule().fill(LinearGradient(colors: [Theme.ice, Theme.accent], startPoint: .leading, endPoint: .trailing))
                                .frame(width: g.size.width * min(1, p.position / p.duration))
                        }
                    }
                    .frame(height: 6)
                    Text("\(clock(p.position)) / \(clock(p.duration))")
                        .font(.subheadline.monospacedDigit())
                        .foregroundStyle(Theme.text.opacity(0.85))
                }
                .frame(maxWidth: 820)
                .accessibilityElement(children: .combine)
            }
        }
    }

    /// Round outlined button with an icon (its name is read out by VoiceOver and shown on long press).
    private func roundButton(_ icon: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 22, weight: .semibold))
                .foregroundStyle(Theme.text)
                .frame(width: 58, height: 58)
                .background(Theme.midnight.opacity(0.45), in: Circle())
                .overlay(Circle().stroke(Color.white.opacity(0.35), lineWidth: 1.5))
        }
        .accessibilityLabel(label)
        .help(label)
    }

    private func cast(_ d: MetaDetail) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            SectionTitle(title: tr("title.cast"))
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: 22) {
                    ForEach(d.cast.prefix(10), id: \.self) { person in
                        VStack(spacing: 10) {
                            // The addons give names only, no photos: initials in a circle.
                            ZStack {
                                Circle().fill(LinearGradient(colors: [Theme.indigo, Theme.navy], startPoint: .top, endPoint: .bottom))
                                Circle().stroke(Color.white.opacity(0.15), lineWidth: 1)
                                Text(initials(person)).font(.title2.weight(.semibold)).foregroundStyle(Theme.ice)
                            }
                            .frame(width: 96, height: 96)
                            Text(person)
                                .font(.subheadline)
                                .foregroundStyle(Theme.text)
                                .multilineTextAlignment(.center)
                                .lineLimit(2)
                                .frame(width: 120)
                        }
                    }
                }
            }
        }
    }

    private func initials(_ name: String) -> String {
        name.split(separator: " ").prefix(2).compactMap { $0.first.map(String.init) }.joined().uppercased()
    }

    @ViewBuilder
    private func episodes(_ d: MetaDetail) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            SectionTitle(title: tr("title.episodes"))
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 10) {
                    ForEach(d.seasons, id: \.self) { s in
                        Button(s == 0 ? "★" : tr("title.season", ["n": String(s)])) { season = s }
                            .font(.headline)
                            .foregroundStyle(season == s ? Theme.onAccent : Theme.text)
                            .padding(.horizontal, 18)
                            .frame(minHeight: 44)
                            .background(season == s ? AnyShapeStyle(Theme.ice) : AnyShapeStyle(Theme.navy.opacity(0.7)), in: Capsule())
                            .overlay(Capsule().stroke(Color.white.opacity(0.15), lineWidth: 1))
                    }
                }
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
                    .frame(width: 180, height: 101)
                    .clipped()
                if let p = progress, p.duration > 0, p.position > 0, !watched {
                    Rectangle().fill(Theme.accent).frame(width: 180 * min(1, p.position / p.duration), height: 5)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 12))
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
            Image(systemName: "play.circle.fill").font(.system(size: 34)).foregroundStyle(Theme.ice)
        }
        .padding(12)
        .background(Theme.navy.opacity(0.6), in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Color.white.opacity(0.08), lineWidth: 1))
        .contentShape(Rectangle())
    }
}
