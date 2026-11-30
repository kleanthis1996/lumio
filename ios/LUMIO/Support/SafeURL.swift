import Foundation

/// URL rules for remote content, the same as the TV apps (src/utils/url.ts):
/// addons over https (plain http only on the home network), no user:password@ in links,
/// images and video over https only (iOS blocks plain http anyway).
enum SafeURL {
    static func isPrivateHost(_ host: String) -> Bool {
        let h = host.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
        if h == "localhost" || h.hasSuffix(".local") || h == "::1" { return true }
        let prefixes = ["127.", "10.", "192.168.", "169.254."]
        if prefixes.contains(where: { h.hasPrefix($0) }) { return true }
        if h.hasPrefix("172.") {
            let parts = h.split(separator: ".")
            if parts.count > 1, let second = Int(parts[1]), (16...31).contains(second) { return true }
        }
        return false
    }

    /// A normalised addon manifest URL, or nil when it is not acceptable.
    static func manifest(_ input: String) -> URL? {
        var raw = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !raw.isEmpty, raw.count <= 2048 else { return nil }
        if raw.lowercased().hasPrefix("stremio://") { raw = "https://" + raw.dropFirst("stremio://".count) }
        if !raw.contains("://") { raw = "https://" + raw }
        guard var parts = URLComponents(string: raw), let scheme = parts.scheme?.lowercased(), let host = parts.host, !host.isEmpty else { return nil }
        guard parts.user == nil, parts.password == nil else { return nil }
        guard scheme == "https" || (scheme == "http" && isPrivateHost(host)) else { return nil }
        parts.fragment = nil
        if !parts.path.hasSuffix("/manifest.json") {
            var path = parts.path
            while path.hasSuffix("/") { path.removeLast() }
            parts.path = path + "/manifest.json"
        }
        return parts.url
    }

    /// The addon's base address: the manifest URL without "/manifest.json".
    static func addonBase(_ manifestURL: String) -> String {
        manifestURL.hasSuffix("/manifest.json") ? String(manifestURL.dropLast("/manifest.json".count)) : manifestURL
    }

    /// Pictures and video: https only.
    static func https(_ value: Any?) -> URL? {
        guard let s = value as? String, s.count <= 4000, let url = URL(string: s), url.scheme?.lowercased() == "https", url.host != nil else { return nil }
        return url
    }

    /// Short, display-safe identity for an addon link (host only: paths can hold personal keys).
    static func displayHost(_ link: String) -> String {
        URLComponents(string: link)?.host ?? "?"
    }
}

/// Path segments in addon requests (ids like "tt0111161:1:2", catalog ids) are escaped.
func pathSegment(_ s: String) -> String {
    var allowed = CharacterSet.alphanumerics
    allowed.insert(charactersIn: "-._~:")
    return s.addingPercentEncoding(withAllowedCharacters: allowed) ?? s
}
