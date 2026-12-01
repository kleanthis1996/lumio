import SwiftUI

/// Rows of the viewer's addons' catalogs, loaded once and kept while the app runs.
@MainActor
final class CatalogStore: ObservableObject {
    struct Row: Identifiable, Hashable {
        let addon: Addon
        let catalog: Addon.Catalog
        var id: String { "\(addon.id)/\(catalog.type)/\(catalog.id)" }

        /// "Popular Movies" / "Ταινίες · Popular".
        var title: String {
            let kind = tr("type.\(catalog.type)")
            if kind.hasPrefix("type.") { return catalog.name }
            return L10n.lang == .el ? "\(kind) · \(catalog.name)" : "\(catalog.name) \(kind)"
        }
    }

    enum RowState {
        case loading
        case loaded([MetaPreview])
        case failed
    }

    @Published private(set) var states: [String: RowState] = [:]

    /// The "Popular" catalog of a kind (Cinemeta's "top"), else the first browsable one of that kind.
    static func popular(_ type: String, in addons: [Addon]) -> Row? {
        let all = addons.flatMap { addon in addon.catalogs.filter { $0.browsable && $0.type == type }.map { Row(addon: addon, catalog: $0) } }
        return all.first { $0.catalog.id == "top" || $0.catalog.name.lowercased() == "popular" } ?? all.first
    }

    static func rows(for addons: [Addon]) -> [Row] {
        let order = ["movie", "series"]
        let all = addons.flatMap { addon in addon.catalogs.filter(\.browsable).map { Row(addon: addon, catalog: $0) } }
        let sorted = all.enumerated().sorted { a, b in
            let ia = order.firstIndex(of: a.element.catalog.type) ?? 9
            let ib = order.firstIndex(of: b.element.catalog.type) ?? 9
            return ia != ib ? ia < ib : a.offset < b.offset
        }
        return Array(sorted.map(\.element).prefix(14))
    }

    func items(_ row: Row) -> [MetaPreview] {
        if case .loaded(let metas)? = states[row.id] { return metas }
        return []
    }

    func load(_ row: Row, force: Bool = false) async {
        if !force, let state = states[row.id] {
            switch state {
            case .loaded, .loading: return
            case .failed: break
            }
        }
        states[row.id] = .loading
        do {
            let metas = try await AddonClient.catalog(row.addon, row.catalog)
            states[row.id] = .loaded(metas)
        } catch {
            states[row.id] = .failed
        }
    }

    func reload() {
        states = [:]
    }
}

struct HomeView: View {
    @EnvironmentObject private var model: AppModel
    @EnvironmentObject private var catalogs: CatalogStore
    @State private var path = NavigationPath()
    @State private var scrolled = false

    var body: some View {
        NavigationStack(path: $path) {
            GeometryReader { outer in
            ScrollView {
                ScrollOffsetReader(space: "home")
                VStack(alignment: .leading, spacing: 34) {
                    // Home is kept simple: the banner, Popular Movies, Popular Series and Discover.
                    let movies = CatalogStore.popular("movie", in: model.addons)
                    let series = CatalogStore.popular("series", in: model.addons)
                    HeroCarousel(row: movies ?? series, width: outer.size.width, topInset: outer.safeAreaInsets.top)
                    if movies == nil && series == nil {
                        Text(tr("home.empty")).font(.title3).foregroundStyle(Theme.muted).padding(28)
                    }
                    if let movies { CatalogRowView(row: movies, title: tr("home.popularMovies")) }
                    if let series { CatalogRowView(row: series, title: tr("home.popularSeries")) }
                    DiscoverRow(source: movies ?? series)
                }
                .padding(.bottom, 130)
            }
            .coordinateSpace(name: "home")
            .onPreferenceChange(ScrollOffsetKey.self) { offset in
                let now = offset > 60
                if now != scrolled { scrolled = now }
            }
            .ignoresSafeArea(edges: .top)
            .overlay(alignment: .top) {
                PinnedHeader(scrolled: scrolled, topInset: outer.safeAreaInsets.top) { TopBar() }
                    .ignoresSafeArea(edges: .top)
            }
            .refreshable {
                catalogs.reload()
                await model.refreshAddons()
                await model.syncNow()
            }
            }
            .background(ScreenBackground())
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(for: MetaPreview.self) { meta in
                TitleView(meta: meta)
            }
            .navigationDestination(for: CatalogStore.Row.self) { row in
                CatalogGridView(row: row)
            }
        }
    }
}

/// The large banner at the top of Home: a few titles from the first row, with their own logo
/// artwork, changing every 8 seconds.
struct HeroCarousel: View {
    let row: CatalogStore.Row?
    /// Screen width and the status bar's height: the banner is laid out to exactly this width.
    let width: CGFloat
    let topInset: CGFloat
    @EnvironmentObject private var model: AppModel
    @EnvironmentObject private var catalogs: CatalogStore
    @State private var index = 0
    @State private var details: [String: MetaDetail] = [:]
    @State private var play: PlayRequest?
    @State private var open: MetaPreview?

    private var items: [MetaPreview] {
        guard let row else { return [] }
        return Array(catalogs.items(row).filter { $0.background != nil || $0.poster != nil }.prefix(5))
    }

    var body: some View {
        ZStack(alignment: .top) {
            if items.isEmpty {
                Color.clear.frame(height: 110 + topInset)
            } else {
                // Only the text and buttons swipe; the pictures sit behind the whole top of the
                // page (see backdrop) so nothing cuts them off where the banner ends.
                TabView(selection: $index) {
                    ForEach(Array(items.enumerated()), id: \.element.id) { i, item in
                        slide(details[item.id]?.preview ?? item, detail: details[item.id])
                            .frame(width: width, height: heroHeight)
                            .tag(i)
                    }
                }
                .tabViewStyle(.page(indexDisplayMode: .never))
                .frame(width: width, height: heroHeight)
                HStack(spacing: 8) {
                    ForEach(0..<items.count, id: \.self) { i in
                        Circle().fill(i == index ? Theme.text : Theme.text.opacity(0.35)).frame(width: 8, height: 8)
                    }
                }
                .frame(width: width)
                .padding(.top, heroHeight - 30)
            }
        }
        .frame(width: width)
        .background(alignment: .top) { backdrop }
        .task(id: row?.id) {
            if let row { await catalogs.load(row) }
        }
        .task(id: items.map(\.id).joined()) {
            // Details (logo, description, genres) for the banner titles, then the slide timer.
            for item in items where details[item.id] == nil {
                if let d = try? await AddonClient.meta(addons: model.addons, type: item.type, id: item.id, preferred: item.sourceAddonId) {
                    details[item.id] = d
                }
            }
        }
        .task(id: items.count) {
            while !Task.isCancelled && items.count > 1 {
                try? await Task.sleep(nanoseconds: 8_000_000_000)
                guard !Task.isCancelled else { return }
                withAnimation(.easeInOut(duration: 0.6)) { index = (index + 1) % max(1, items.count) }
            }
        }
        .fullScreenCover(item: $play) { request in
            PlayerScreen(controller: PlaybackController(meta: request.meta, video: request.video, startPosition: request.start, model: model))
        }
        .navigationDestination(item: $open) { meta in
            TitleView(meta: meta)
        }
    }

    private var heroHeight: CGFloat { min(640, max(460, width * 0.62)) + topInset }

    /// The current title's picture, crossfading between slides, reaching below the banner and
    /// fading out slowly over the rows: there is no edge where the banner ends.
    private var backdrop: some View {
        let height = heroHeight + BackdropFade.tail
        let fade = BackdropFade.mask
        return ZStack {
            ForEach(Array(items.enumerated()), id: \.element.id) { i, item in
                FillImage(url: (details[item.id]?.preview ?? item).background ?? item.poster)
                    .opacity(i == index ? 1 : 0)
            }
        }
        .frame(width: width, height: height)
        .mask(fade)
        // Darker on the left, behind the text, and softly at the top, behind the header.
        .overlay(LinearGradient(colors: [Theme.midnight.opacity(0.7), Theme.midnight.opacity(0.2), .clear], startPoint: .leading, endPoint: .trailing).mask(fade))
        .animation(.easeInOut(duration: 0.7), value: index)
        .allowsHitTesting(false)
    }

    private func slide(_ meta: MetaPreview, detail: MetaDetail?) -> some View {
        ZStack(alignment: .bottomLeading) {
            Color.clear
            VStack(alignment: .leading, spacing: 14) {
                Text(isNew(meta) ? tr("home.newRelease") : tr("home.featured"))
                    .font(.footnote.weight(.semibold))
                    .tracking(4)
                    .foregroundStyle(Theme.accent)
                TitleLogo(meta: meta, maxWidth: min(420, width - 64), maxHeight: 130)
                if !meta.genres.isEmpty {
                    Text(meta.genres.prefix(3).joined(separator: "  ·  "))
                        .font(.body)
                        .foregroundStyle(Theme.text.opacity(0.85))
                }
                if let text = detail?.description ?? meta.summary {
                    Text(text)
                        .font(.body)
                        .foregroundStyle(Theme.text.opacity(0.9))
                        .lineLimit(2)
                        .frame(maxWidth: min(460, width - 64), alignment: .leading)
                }
                HStack(spacing: 14) {
                    Button {
                        // A film plays straight away; a series opens its page to choose the episode.
                        if let detail, detail.type == "movie" {
                            let p = model.progress(for: detail.videos.first?.id ?? detail.id)
                            let resume = (p?.position ?? 0) > 30 && !model.isWatched(detail.videos.first?.id ?? detail.id)
                            play = PlayRequest(meta: detail, video: detail.videos.first, start: resume ? p?.position ?? 0 : 0)
                        } else {
                            open = meta
                        }
                    } label: {
                        Label(tr("title.play"), systemImage: "play.fill")
                    }
                    .buttonStyle(PlayPillStyle())
                    Button {
                        model.toggleList(meta)
                    } label: {
                        Label(tr("title.addList"), systemImage: model.isSaved(meta.id) ? "checkmark" : "plus")
                    }
                    .buttonStyle(OutlinePillStyle())
                }
                .padding(.top, 6)
            }
            .padding(.horizontal, 32)
            .padding(.bottom, 64)
            .frame(maxWidth: width, alignment: .leading)
        }
        .frame(width: width, height: heroHeight)
    }

    private func isNew(_ meta: MetaPreview) -> Bool {
        guard let y = meta.year else { return false }
        return y >= Calendar.current.component(.year, from: Date()) - 1
    }
}

struct CatalogRowView: View {
    let row: CatalogStore.Row
    var title: String? = nil
    @EnvironmentObject private var catalogs: CatalogStore

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            NavigationLink(value: row) {
                SectionTitle(title: title ?? row.title, showsChevron: true)
            }
            .buttonStyle(.plain)
            .padding(.horizontal, 28)
            switch catalogs.states[row.id] {
            case .loaded(let metas):
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(alignment: .top, spacing: 18) {
                        ForEach(metas) { meta in
                            NavigationLink(value: meta) { PosterTile(meta: meta) }
                                .buttonStyle(.plain)
                        }
                    }
                    .padding(.horizontal, 28)
                    .padding(.vertical, 8)
                }
                .scrollClipDisabled()
            case .failed:
                HStack {
                    Text(tr("home.rowFailed")).foregroundStyle(Theme.muted)
                    Button(tr("common.tryAgain")) { Task { await catalogs.load(row, force: true) } }
                        .buttonStyle(OutlinePillStyle())
                }
                .padding(.horizontal, 28)
            default:
                HStack(spacing: 18) {
                    ForEach(0..<6, id: \.self) { _ in
                        RoundedRectangle(cornerRadius: 14).fill(Theme.navy.opacity(0.7)).frame(width: 170, height: 255)
                    }
                }
                .padding(.horizontal, 28)
            }
        }
        .task(id: row.id) { await catalogs.load(row) }
    }
}

/// Discover on Home: genre tiles; each opens Discover with that genre chosen.
struct DiscoverRow: View {
    let source: CatalogStore.Row?
    @EnvironmentObject private var router: Router

    private var genres: [String] { Array((source?.catalog.genres ?? []).prefix(14)) }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Button {
                router.openDiscover(type: source?.catalog.type ?? "movie", genre: nil)
            } label: {
                SectionTitle(title: tr("tab.discover"), showsChevron: true)
            }
            .buttonStyle(.plain)
            .padding(.horizontal, 28)
            if genres.isEmpty {
                Button {
                    router.openDiscover(type: "movie", genre: nil)
                } label: {
                    Label(tr("home.discoverAll"), systemImage: "square.grid.2x2")
                }
                .buttonStyle(OutlinePillStyle())
                .padding(.horizontal, 28)
            } else {
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(spacing: 16) {
                        ForEach(Array(genres.enumerated()), id: \.element) { i, g in
                            Button {
                                router.openDiscover(type: source?.catalog.type ?? "movie", genre: g)
                            } label: {
                                let colors = ProfileAvatar.choices[i % ProfileAvatar.choices.count].colors
                                Text(g)
                                    .font(.title3.weight(.semibold))
                                    .foregroundStyle(Theme.text)
                                    .multilineTextAlignment(.center)
                                    .padding(14)
                                    .frame(width: 190, height: 110)
                                    .background(LinearGradient(colors: colors.map { $0.opacity(0.55) } + [Theme.navy.opacity(0.9)], startPoint: .topLeading, endPoint: .bottomTrailing), in: RoundedRectangle(cornerRadius: 18))
                                    .overlay(RoundedRectangle(cornerRadius: 18).stroke(Color.white.opacity(0.14), lineWidth: 1))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.horizontal, 28)
                    .padding(.vertical, 8)
                }
                .scrollClipDisabled()
            }
        }
    }
}
