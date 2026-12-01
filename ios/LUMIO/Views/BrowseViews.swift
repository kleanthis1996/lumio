import SwiftUI

/// A grid of posters, sized for iPad and iPhone.
struct PosterGrid: View {
    let metas: [MetaPreview]

    private let columns = [GridItem(.adaptive(minimum: 150, maximum: 200), spacing: 18)]

    var body: some View {
        LazyVGrid(columns: columns, spacing: 22) {
            ForEach(metas) { meta in
                NavigationLink(value: meta) {
                    PosterTile(meta: meta, width: 160)
                }
                .buttonStyle(.plain)
            }
        }
    }
}

/// A screen's big title with LUMIO above it, as in Settings.
struct ScreenHeader: View {
    let title: String
    var subtitle: String? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            LumioLogo(height: 34)
            Text(title).font(.system(size: 40, weight: .bold)).foregroundStyle(Theme.text).padding(.top, 10)
            if let subtitle { Text(subtitle).font(.title3).foregroundStyle(Theme.muted) }
        }
        .padding(.top, 8)
    }
}

/// "See all" of one Home row.
struct CatalogGridView: View {
    let row: CatalogStore.Row
    @EnvironmentObject private var catalogs: CatalogStore
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                HStack(spacing: 14) {
                    Button { dismiss() } label: {
                        Image(systemName: "chevron.left").font(.title2.weight(.semibold)).foregroundStyle(Theme.text).frame(width: 44, height: 44)
                    }
                    .accessibilityLabel(tr("common.back"))
                    Text(row.title).font(.system(size: 34, weight: .bold)).foregroundStyle(Theme.text)
                }
                PosterGrid(metas: catalogs.items(row))
            }
            .padding(.horizontal, 28)
            .padding(.bottom, 130)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(ScreenBackground())
        .toolbar(.hidden, for: .navigationBar)
        .task { await catalogs.load(row) }
    }
}

/// Discover: films or series by genre, from the addons' catalogs that can filter by genre.
struct DiscoverView: View {
    @EnvironmentObject private var model: AppModel
    @EnvironmentObject private var router: Router
    @State private var keepGenre = false
    @State private var type = "movie"
    @State private var genre: String?
    @State private var results: [MetaPreview] = []
    @State private var loading = false
    @State private var failed = false

    /// The first catalog of this kind that can filter by genre (Cinemeta's "Popular", for example),
    /// else the first one of this kind that can be shown as it is.
    private var source: (Addon, Addon.Catalog)? {
        for addon in model.addons {
            if let c = addon.catalogs.first(where: { $0.type == type && !($0.genres ?? []).isEmpty }) { return (addon, c) }
        }
        for addon in model.addons {
            if let c = addon.catalogs.first(where: { $0.type == type && $0.browsable }) { return (addon, c) }
        }
        return nil
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    ScreenHeader(title: tr("tab.discover"))
                    Picker("", selection: $type) {
                        Text(tr("type.movie")).tag("movie")
                        Text(tr("type.series")).tag("series")
                    }
                    .pickerStyle(.segmented)
                    .frame(maxWidth: 420)
                    if let src = source, !(src.1.genres ?? []).isEmpty {
                        ScrollView(.horizontal, showsIndicators: false) {
                            HStack(spacing: 10) {
                                chip(tr("discover.all"), selected: genre == nil) { genre = nil }
                                ForEach(src.1.genres ?? [], id: \.self) { g in
                                    chip(g, selected: genre == g) { genre = g }
                                }
                            }
                        }
                    }
                    if loading {
                        ProgressView().tint(Theme.text).frame(maxWidth: .infinity).padding(40)
                    } else if failed {
                        ErrorBox(message: tr("home.rowFailed")) { Task { await load() } }
                    } else {
                        PosterGrid(metas: results)
                    }
                }
                .padding(.horizontal, 28)
                .padding(.bottom, 130)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .background(ScreenBackground())
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(for: MetaPreview.self) { TitleView(meta: $0) }
            .task(id: "\(type)|\(genre ?? "")|\(model.addons.count)|\(source?.1.genres?.count ?? -1)") { await load() }
            .onChange(of: type) { _, _ in
                if keepGenre { keepGenre = false } else { genre = nil }
            }
            .onAppear {
                // Opened from a genre on Home.
                if let request = router.discoverRequest {
                    router.discoverRequest = nil
                    if request.type != type { keepGenre = true }
                    type = request.type
                    genre = request.genre
                }
            }
        }
    }

    private func chip(_ title: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(.headline)
                .foregroundStyle(selected ? Theme.onAccent : Theme.text)
                .padding(.horizontal, 18)
                .frame(minHeight: 44)
                .background(selected ? AnyShapeStyle(Theme.ice) : AnyShapeStyle(Theme.navy.opacity(0.7)), in: Capsule())
                .overlay(Capsule().stroke(Color.white.opacity(0.15), lineWidth: 1))
        }
    }

    private func load() async {
        guard let src = source else {
            results = []
            failed = model.addons.isEmpty
            return
        }
        let (addon, catalog) = src
        loading = true
        failed = false
        // One quiet retry: a single slow answer shouldn't show an error.
        for attempt in 0..<2 {
            do {
                let list = try await AddonClient.catalog(addon, catalog, genre: genre)
                // The viewer picked another genre or kind meanwhile: that newer load decides.
                guard !Task.isCancelled else { return }
                results = list
                loading = false
                return
            } catch {
                guard !Task.isCancelled else { return }
                if attempt == 0 { try? await Task.sleep(nanoseconds: 600_000_000) }
            }
        }
        guard !Task.isCancelled else { return }
        failed = true
        loading = false
    }
}

/// Search across every addon catalog that answers searches (films and series).
struct SearchView: View {
    @EnvironmentObject private var model: AppModel
    @State private var query = ""
    @State private var results: [MetaPreview] = []
    @State private var searching = false
    @State private var searched = false
    @State private var kind = "movie"
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    ScreenHeader(title: tr("tab.search"))
                    HStack(spacing: 12) {
                        Image(systemName: "magnifyingglass").font(.title3).foregroundStyle(Theme.muted)
                        TextField("", text: $query, prompt: Text(tr("search.prompt")).foregroundColor(Theme.muted))
                            .font(.title3)
                            .foregroundStyle(Theme.text)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .submitLabel(.search)
                            .focused($focused)
                            .onSubmit { Task { await search() } }
                        if !query.isEmpty {
                            Button { query = ""; results = []; searched = false } label: {
                                Image(systemName: "xmark.circle.fill").font(.title3).foregroundStyle(Theme.muted)
                            }
                            .accessibilityLabel(tr("common.clear"))
                        }
                    }
                    .padding(.horizontal, 18)
                    .frame(minHeight: 58)
                    .background(Theme.navy.opacity(0.7), in: Capsule())
                    .overlay(Capsule().stroke(Color.white.opacity(0.15), lineWidth: 1))
                    .frame(maxWidth: 700)

                    if searching {
                        ProgressView().tint(Theme.text).frame(maxWidth: .infinity).padding(40)
                    } else if searched && results.isEmpty {
                        Text(tr("search.none", ["query": query])).font(.title3).foregroundStyle(Theme.muted)
                    } else {
                        if !results.isEmpty {
                            // Films or series, the same switch as Discover.
                            Picker("", selection: $kind) {
                                Text("\(tr("type.movie")) (\(count("movie")))").tag("movie")
                                Text("\(tr("type.series")) (\(count("series")))").tag("series")
                                if count("other") > 0 { Text("\(tr("search.other")) (\(count("other")))").tag("other") }
                            }
                            .pickerStyle(.segmented)
                            .frame(maxWidth: 520)
                            if shown.isEmpty {
                                Text(tr("search.noneOfKind")).font(.title3).foregroundStyle(Theme.muted)
                            } else {
                                PosterGrid(metas: shown)
                            }
                        }
                    }
                }
                .padding(.horizontal, 28)
                .padding(.bottom, 130)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .background(ScreenBackground())
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(for: MetaPreview.self) { TitleView(meta: $0) }
            .onAppear { if query.isEmpty { focused = true } }
        }
    }

    /// "movie", "series", or "other" for anything else an addon returns.
    private func kindOf(_ m: MetaPreview) -> String { m.type == "movie" || m.type == "series" ? m.type : "other" }
    private func count(_ k: String) -> Int { results.filter { kindOf($0) == k }.count }
    private var shown: [MetaPreview] { results.filter { kindOf($0) == kind } }

    private func search() async {
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text.count >= 2 else { return }
        searching = true
        let targets = model.addons.flatMap { addon in addon.catalogs.filter { $0.searchable == true }.map { (addon, $0) } }
        var all: [MetaPreview] = []
        var seen = Set<String>()
        for (addon, catalog) in targets.prefix(6) {
            if let list = try? await AddonClient.catalog(addon, catalog, search: text) {
                for m in list where seen.insert(m.id).inserted { all.append(m) }
            }
        }
        results = all
        // Open on films, unless only series (or only other things) were found.
        kind = ["movie", "series", "other"].first { k in all.contains { kindOf($0) == k } } ?? "movie"
        searched = true
        searching = false
    }
}

/// My List as a grid.
struct MyListView: View {
    @EnvironmentObject private var model: AppModel
    @EnvironmentObject private var router: Router

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    ScreenHeader(title: tr("tab.myList"))
                    if model.library.list.isEmpty {
                        VStack(spacing: 18) {
                            Image(systemName: "plus.rectangle.on.rectangle")
                                .font(.system(size: 56, weight: .light))
                                .foregroundStyle(Theme.ice)
                            Text(tr("myList.emptyTitle"))
                                .font(.title2.weight(.bold))
                                .foregroundStyle(Theme.text)
                            Text(tr("myList.empty"))
                                .font(.title3)
                                .foregroundStyle(Theme.muted)
                                .multilineTextAlignment(.center)
                                .frame(maxWidth: 520)
                            Button {
                                router.select(.discover)
                            } label: {
                                Label(tr("myList.browse"), systemImage: "square.grid.2x2")
                            }
                            .buttonStyle(PlayPillStyle())
                            .padding(.top, 8)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.top, 120)
                    } else {
                        PosterGrid(metas: model.library.list.map(\.preview))
                    }
                }
                .padding(.horizontal, 28)
                .padding(.bottom, 130)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .background(ScreenBackground())
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(for: MetaPreview.self) { TitleView(meta: $0) }
        }
    }
}
