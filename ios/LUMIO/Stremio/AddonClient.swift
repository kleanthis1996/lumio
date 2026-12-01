import Foundation

enum AddonError: Error {
    case network
    case badReply
}

/// Requests to addons (Stremio addon protocol: /catalog, /meta, /stream). Replies are size-limited
/// and read field by field; no cookies are sent; nothing an addon returns is executed.
enum AddonClient {
    static let session: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 15
        c.timeoutIntervalForResource = 30
        c.httpCookieStorage = nil
        c.httpShouldSetCookies = false
        c.urlCache = URLCache(memoryCapacity: 16 << 20, diskCapacity: 0)
        c.requestCachePolicy = .useProtocolCachePolicy
        return URLSession(configuration: c)
    }()

    static let maxBytes = 8 << 20

    static func getJSON(_ url: URL) async throws -> JSONObject {
        var request = URLRequest(url: url)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw AddonError.network
        }
        guard let http = response as? HTTPURLResponse, http.statusCode == 200, data.count <= maxBytes, let body = JSON.object(data) else { throw AddonError.badReply }
        return body
    }

    static func link(_ addon: Addon, _ resource: String, _ type: String, _ id: String, extra: [(String, String)] = []) -> URL? {
        var path = "\(addon.base)/\(resource)/\(pathSegment(type))/\(pathSegment(id))"
        if !extra.isEmpty {
            var allowed = CharacterSet.alphanumerics
            allowed.insert(charactersIn: "-._~")
            let parts = extra.map { k, v in "\(k)=\(v.addingPercentEncoding(withAllowedCharacters: allowed) ?? v)" }
            path += "/" + parts.joined(separator: "&")
        }
        return URL(string: path + ".json")
    }

    static func catalog(_ addon: Addon, _ c: Addon.Catalog, genre: String? = nil, search: String? = nil) async throws -> [MetaPreview] {
        var extra: [(String, String)] = []
        if let search { extra.append(("search", search)) }
        if let g = genre ?? c.requiredGenre { extra.append(("genre", g)) }
        guard let url = AddonClient.link(addon, "catalog", c.type, c.id, extra: extra) else { throw AddonError.badReply }
        let body = try await getJSON(url)
        var seen = Set<String>()
        var out: [MetaPreview] = []
        for item in body.list("metas").prefix(100) {
            guard let o = item as? JSONObject, let m = MetaPreview.from(o, addonId: addon.id), !seen.contains(m.id) else { continue }
            seen.insert(m.id)
            out.append(m)
        }
        return out
    }

    /// The title page from the first addon that has it (the addon the title came from first).
    static func meta(addons: [Addon], type: String, id: String, preferred: String? = nil) async throws -> MetaDetail {
        var candidates = addons.filter { $0.supports("meta", type: type, id: id) }
        if let preferred, let i = candidates.firstIndex(where: { $0.id == preferred }) {
            let first = candidates.remove(at: i)
            candidates.insert(first, at: 0)
        }
        var lastError: Error = AddonError.badReply
        for addon in candidates.prefix(4) {
            guard let url = AddonClient.link(addon, "meta", type, id) else { continue }
            do {
                if let detail = MetaDetail.from(try await getJSON(url), addonId: addon.id) { return detail }
            } catch {
                lastError = error
            }
        }
        throw lastError
    }

    struct StreamReply {
        let addonId: String
        let addonName: String
        /// The addon's reply as it arrived (checked again by the shared rules), nil on failure.
        let raw: JSONObject?
    }

    /// Asks every addon that has streams for this video, all at once; keeps the addons' order.
    static func streams(addons: [Addon], type: String, videoId: String) async -> [StreamReply] {
        let targets = addons.filter { !$0.p2p && $0.supports("stream", type: type, id: videoId) }
        return await withTaskGroup(of: (Int, StreamReply).self) { group in
            for (i, addon) in targets.enumerated() {
                group.addTask {
                    guard let url = AddonClient.link(addon, "stream", type, videoId) else { return (i, StreamReply(addonId: addon.id, addonName: addon.name, raw: nil)) }
                    let raw = try? await AddonClient.getJSON(url)
                    return (i, StreamReply(addonId: addon.id, addonName: addon.name, raw: raw))
                }
            }
            var replies: [(Int, StreamReply)] = []
            for await r in group { replies.append(r) }
            return replies.sorted { $0.0 < $1.0 }.map { $0.1 }
        }
    }

    /// Subtitles from every subtitle addon for this video. The file's hash, size and name are
    /// sent when the stream declared them (OpenSubtitles uses them to find exact matches).
    static func subtitles(addons: [Addon], type: String, videoId: String, source: LumioCore.Source?) async -> [LumioCore.SubtitleRef] {
        var extra: [(String, String)] = []
        if let h = source?.videoHash { extra.append(("videoHash", h)) }
        if let size = source?.videoSize, size > 0 { extra.append(("videoSize", String(Int64(size)))) }
        if let f = source?.filename { extra.append(("filename", f)) }
        let targets = addons.filter { $0.supports("subtitles", type: type, id: videoId) }
        return await withTaskGroup(of: (Int, [LumioCore.SubtitleRef]).self) { group in
            for (i, addon) in targets.enumerated() {
                group.addTask {
                    guard let url = AddonClient.link(addon, "subtitles", type, videoId, extra: extra), let body = try? await AddonClient.getJSON(url) else { return (i, []) }
                    return (i, LumioCore.subtitleRefs(body.list("subtitles")))
                }
            }
            var all: [(Int, [LumioCore.SubtitleRef])] = []
            for await r in group { all.append(r) }
            return all.sorted { $0.0 < $1.0 }.flatMap { $0.1 }
        }
    }

    /// Downloads one subtitle file (2 MB at most). Greek files that aren't UTF-8 are usually Windows-1253.
    static func subtitleText(_ url: URL) async -> String? {
        var request = URLRequest(url: url)
        request.timeoutInterval = 8
        guard let (data, response) = try? await session.data(for: request), (response as? HTTPURLResponse)?.statusCode == 200, data.count <= 2_000_000 else { return nil }
        if let text = String(data: data, encoding: .utf8) { return text }
        let greek = String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.windowsGreek.rawValue)))
        return String(data: data, encoding: greek) ?? String(data: data, encoding: .isoLatin1)
    }
}
