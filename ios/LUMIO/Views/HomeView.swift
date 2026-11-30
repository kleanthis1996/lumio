import SwiftUI

/// Rows of the viewer's addons' catalogs, loaded once and kept while the app runs.
@MainActor
final class CatalogStore: ObservableObject {
    struct Row: Identifiable, Hashable {
        let addon: Addon
        let catalog: Addon.Catalog
        var id: String { "\(addon.id)/\(catalog.type)/\(catalog.id)" }

        var title: String {
            let kind = tr("type.\(catalog.type)")
            return kind.hasPrefix("type.") ? catalog.name : "\(catalog.name) · \(kind)"
        }
    }

    enum RowState {
        case loading
        case loaded([MetaPreview])
        case failed
    }

    @Published private(set) var states: [String: RowState] = [:]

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

    func load(_ row: Row, force: Bool = false) async {
        if !force, let state = states[row.id], case .loaded = state { return }
        if !force, let state = states[row.id], case .loading = state { return }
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
    @StateObject private var store = CatalogStore()

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 32) {
                    if !model.library.continueWatching.isEmpty {
                        section(tr("home.continue")) {
                            ForEach(model.library.continueWatching) { entry in
                                NavigationLink(value: entry.preview) {
                                    ContinueCard(entry: entry, progress: model.progress(for: entry.videoId))
                                }
                                .buttonStyle(.plain)
                                .contextMenu {
                                    Button(role: .destructive) {
                                        model.removeFromContinue(entry.metaId)
                                    } label: {
                                        Label(tr("home.removeContinue"), systemImage: "xmark")
                                    }
                                }
                            }
                        }
                    }
                    if !model.library.list.isEmpty {
                        section(tr("home.myList")) {
                            ForEach(model.library.list) { item in
                                NavigationLink(value: item.preview) { PosterCard(meta: item.preview) }
                                    .buttonStyle(.plain)
                            }
                        }
                    }
                    let rows = CatalogStore.rows(for: model.addons)
                    if rows.isEmpty && model.library.list.isEmpty && model.library.continueWatching.isEmpty {
                        Text(tr("home.empty"))
                            .font(.title3)
                            .foregroundStyle(Theme.muted)
                            .padding(32)
                    }
                    ForEach(rows) { row in
                        CatalogRowView(row: row, store: store)
                    }
                }
                .padding(.vertical, 24)
            }
            .background(Theme.midnight.ignoresSafeArea())
            .navigationTitle(model.profile?.name ?? "LUMIO")
            .toolbarBackground(Theme.midnight, for: .navigationBar)
            .toolbarColorScheme(.dark, for: .navigationBar)
            .navigationDestination(for: MetaPreview.self) { meta in
                TitleView(meta: meta)
            }
            .refreshable {
                store.reload()
                await model.syncNow()
            }
        }
    }

    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title)
                .font(.title2.weight(.bold))
                .foregroundStyle(Theme.text)
                .padding(.horizontal, 24)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: 16) { content() }
                    .padding(.horizontal, 24)
            }
        }
    }
}

struct CatalogRowView: View {
    let row: CatalogStore.Row
    @ObservedObject var store: CatalogStore

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(row.title)
                .font(.title2.weight(.bold))
                .foregroundStyle(Theme.text)
                .padding(.horizontal, 24)
            switch store.states[row.id] {
            case .loaded(let metas):
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(alignment: .top, spacing: 16) {
                        ForEach(metas) { meta in
                            NavigationLink(value: meta) { PosterCard(meta: meta) }
                                .buttonStyle(.plain)
                        }
                    }
                    .padding(.horizontal, 24)
                }
            case .failed:
                HStack {
                    Text(tr("home.rowFailed")).foregroundStyle(Theme.muted)
                    Button(tr("common.tryAgain")) { Task { await store.load(row, force: true) } }
                        .buttonStyle(SecondaryButtonStyle())
                }
                .padding(.horizontal, 24)
            default:
                HStack(spacing: 16) {
                    ForEach(0..<6, id: \.self) { _ in
                        RoundedRectangle(cornerRadius: 12).fill(Theme.navy).frame(width: 150, height: 225)
                    }
                }
                .padding(.horizontal, 24)
            }
        }
        .task(id: row.id) { await store.load(row) }
    }
}
