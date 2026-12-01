import Foundation

/// An addon from the viewer's Stremio account, checked like on the TVs
/// (src/integrations/stremio/addons/manifest.ts). Stored in the Keychain: links can hold personal keys.
struct Addon: Codable, Hashable, Identifiable {
    struct Resource: Codable, Hashable {
        let name: String
        let types: [String]?
        let idPrefixes: [String]?
    }

    struct Catalog: Codable, Hashable {
        let type: String
        let id: String
        let name: String
        /// Can be shown without the viewer typing anything (no required search or similar).
        let browsable: Bool
        /// When a genre must be chosen, the first one.
        let requiredGenre: String?
        /// Genres this catalog can filter by (Discover, More Like This). Optional: older saved lists lack it.
        let genres: [String]?
        /// The catalog answers searches.
        let searchable: Bool?
    }

    let id: String
    let name: String
    let transportUrl: String
    let types: [String]
    let idPrefixes: [String]
    let resources: [Resource]
    let catalogs: [Catalog]
    /// Needs a torrent engine, which LUMIO does not have.
    let p2p: Bool

    var base: String { SafeURL.addonBase(transportUrl) }

    /// Does this addon serve `resource` for `type` (and `id`)? Resource-level lists win over the manifest's.
    func supports(_ resource: String, type: String, id: String? = nil) -> Bool {
        guard let r = resources.first(where: { $0.name == resource }) else { return false }
        guard (r.types ?? types).contains(type) else { return false }
        let prefixes = r.idPrefixes ?? idPrefixes
        if let id, !prefixes.isEmpty { return prefixes.contains { id.hasPrefix($0) } }
        return true
    }

    /// Reads one entry of Stremio's addon collection; nil when it is not usable here.
    static func from(collectionItem item: JSONObject) -> Addon? {
        guard let rawURL = item["transportUrl"] as? String, let url = SafeURL.manifest(rawURL), let m = item.obj("manifest") else { return nil }
        guard let id = m.str("id", max: 120), let name = m.str("name", max: 80), m.str("version", max: 40) != nil else { return nil }
        if id == "org.stremio.local" { return nil }
        let types = m.strings("types", max: 50, itemMax: 40)
        guard !types.isEmpty else { return nil }
        var resources: [Resource] = []
        for r in m.list("resources").prefix(20) {
            if let name = r as? String {
                resources.append(Resource(name: name, types: nil, idPrefixes: nil))
            } else if let o = r as? JSONObject, let name = o.str("name", max: 40) {
                resources.append(Resource(name: name, types: o["types"] == nil ? nil : o.strings("types", max: 50, itemMax: 40), idPrefixes: o["idPrefixes"] == nil ? nil : o.strings("idPrefixes", max: 50, itemMax: 60)))
            }
        }
        var catalogs: [Catalog] = []
        for c in m.list("catalogs").prefix(100) {
            guard let o = c as? JSONObject, let cid = o.str("id", max: 200), let ctype = o.str("type", max: 40) else { continue }
            var browsable = true
            var genre: String?
            var genres: [String] = []
            var searchable = false
            for e in o.list("extra") {
                guard let x = e as? JSONObject, let ename = x.str("name", max: 40) else { continue }
                let options = x.strings("options", max: 200, itemMax: 80)
                if ename == "genre" { genres = options }
                if ename == "search" { searchable = true }
                guard x.bool("isRequired") else { continue }
                if ename == "genre", let first = options.first { genre = first } else { browsable = false }
            }
            for name in o.strings("extraSupported") where name == "search" { searchable = true }
            if genres.isEmpty, o.strings("extraSupported").contains("genre") { genres = o.strings("genres", max: 200, itemMax: 80) }
            // Older manifests: extraRequired: ["search"].
            if !o.strings("extraRequired").filter({ $0 != "genre" }).isEmpty { browsable = false }
            catalogs.append(Catalog(type: ctype, id: cid, name: o.str("name", max: 80) ?? cid, browsable: browsable, requiredGenre: genre, genres: genres, searchable: searchable))
        }
        let hints = m.obj("behaviorHints") ?? [:]
        return Addon(id: id, name: name, transportUrl: url.absoluteString, types: types, idPrefixes: m.strings("idPrefixes", max: 50, itemMax: 60), resources: resources, catalogs: catalogs, p2p: hints.bool("p2p"))
    }
}

/// A title in a row (catalog entry).
struct MetaPreview: Codable, Hashable, Identifiable {
    let id: String
    let type: String
    let name: String
    var poster: URL?
    var background: URL?
    var year: Int?
    var genres: [String] = []
    var sourceAddonId: String?
    /// The film's own title logo (original artwork), when the metadata has one.
    var logo: URL? = nil
    var summary: String? = nil

    static func from(_ o: JSONObject, addonId: String?) -> MetaPreview? {
        guard let id = o.str("id", max: 200), let type = o.str("type", max: 40), let name = o.str("name", max: 200) else { return nil }
        var genres = o.strings("genres", max: 12, itemMax: 40)
        if genres.isEmpty {
            // Some addons list genres only as links ({ category: "Genres", name }).
            for l in o.list("links") {
                if let link = l as? JSONObject, (link["category"] as? String)?.lowercased().hasPrefix("genre") == true, let n = link.str("name", max: 40), !genres.contains(n) { genres.append(n) }
            }
        }
        return MetaPreview(id: id, type: type, name: name, poster: SafeURL.https(o["poster"]), background: SafeURL.https(o["background"]), year: yearOf(o), genres: genres, sourceAddonId: addonId, logo: SafeURL.https(o["logo"]), summary: o.str("description", max: 600))
    }

    static func yearOf(_ o: JSONObject) -> Int? {
        for text in [o.str("releaseInfo", max: 40), o.str("released", max: 40), o.str("year", max: 10)] {
            guard let t = text, t.count >= 4, let y = Int(t.prefix(4)), (1870...2100).contains(y) else { continue }
            return y
        }
        return nil
    }
}

/// An episode (or the single video of a film).
struct Video: Hashable, Identifiable {
    let id: String
    let title: String
    let season: Int?
    let episode: Int?
    let thumbnail: URL?
    let overview: String?
    let released: String?
}

/// The full title page.
struct MetaDetail: Hashable {
    let preview: MetaPreview
    let description: String?
    let runtime: String?
    let language: String?
    let rating: String?
    let cast: [String]
    let videos: [Video]
    /// YouTube ids of the trailers (trailers first, other clips after).
    let trailers: [String]

    var id: String { preview.id }
    var type: String { preview.type }
    var name: String { preview.name }

    /// Seasons, specials (season 0) last.
    var seasons: [Int] {
        let all = Set(videos.compactMap(\.season))
        return all.sorted { a, b in a == 0 ? false : b == 0 ? true : a < b }
    }

    static func from(_ body: JSONObject, addonId: String?) -> MetaDetail? {
        let o = body.obj("meta") ?? body
        guard let preview = MetaPreview.from(o, addonId: addonId) else { return nil }
        var videos: [Video] = []
        var seen = Set<String>()
        for item in o.list("videos").prefix(3000) {
            guard let v = item as? JSONObject, let vid = v.str("id", max: 240), !seen.contains(vid) else { continue }
            seen.insert(vid)
            let season = v.int("season")
            let episode = v.int("episode") ?? v.int("number")
            videos.append(Video(id: vid, title: v.str("title", max: 200) ?? v.str("name", max: 200) ?? (episode.map { tr("title.episode", ["n": String($0)]) } ?? preview.name), season: season, episode: episode, thumbnail: SafeURL.https(v["thumbnail"]), overview: v.str("overview", max: 1500) ?? v.str("description", max: 1500), released: v.str("released", max: 40)))
        }
        videos.sort { a, b in
            if (a.season ?? 0) != (b.season ?? 0) { return (a.season ?? 0) < (b.season ?? 0) }
            if (a.episode ?? 0) != (b.episode ?? 0) { return (a.episode ?? 0) < (b.episode ?? 0) }
            return (a.released ?? "") < (b.released ?? "")
        }
        let rating = o.str("imdbRating", max: 8)
        var trailers: [String] = []
        func addTrailer(_ id: String?) {
            guard let id, id.count >= 6, id.count <= 20, id.allSatisfy({ $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" }), !trailers.contains(id) else { return }
            trailers.append(id)
        }
        let trailerList = o.list("trailers").compactMap { $0 as? JSONObject }
        for t in trailerList where t["type"] == nil || (t["type"] as? String) == "Trailer" { addTrailer(t.str("source", max: 20)) }
        for t in o.list("trailerStreams").compactMap({ $0 as? JSONObject }) { addTrailer(t.str("ytId", max: 20)) }
        for t in trailerList where t["type"] != nil && (t["type"] as? String) != "Trailer" { addTrailer(t.str("source", max: 20)) }
        var cast = o.strings("cast", max: 12)
        if cast.isEmpty {
            for l in o.list("links") {
                if let link = l as? JSONObject, (link["category"] as? String) == "Cast", let n = link.str("name", max: 80), !cast.contains(n), cast.count < 12 { cast.append(n) }
            }
        }
        return MetaDetail(preview: preview, description: o.str("description", max: 2000), runtime: o.str("runtime", max: 40), language: o.str("language", max: 80), rating: rating, cast: cast, videos: videos, trailers: Array(trailers.prefix(3)))
    }
}
