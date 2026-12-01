import Foundation
import JavaScriptCore

/// LUMIO's shared rules (the same code the TVs run, bundled as lumio-core.js) inside
/// JavaScriptCore. Only plain JSON text crosses over: nothing from the network is ever run as
/// code here — addon replies go in as data and are checked by the rules.
@MainActor
final class LumioCore {
    static let shared = LumioCore()

    private let context: JSContext?
    private let core: JSValue?

    private init() {
        let ctx = JSContext()
        if let url = Bundle.main.url(forResource: "lumio-core", withExtension: "js"), let code = try? String(contentsOf: url, encoding: .utf8) {
            _ = ctx?.evaluateScript(code, withSourceURL: url)
        }
        context = ctx
        core = ctx?.objectForKeyedSubscript("LumioCore")
    }

    var loaded: Bool { core?.isObject ?? false }

    struct Source: Hashable {
        let id: String
        /// "http" or "hls".
        let kind: String
        let url: URL
        let label: String
        let detail: String
        let addonName: String
        let resolution: Int?
        let filename: String?
        let videoHash: String?
        let videoSize: Double?
        /// Audio languages the addon declared (ISO 639-1).
        let languages: [String]
        /// Subtitles the stream itself carries.
        let subtitles: [SubtitleRef]
    }

    struct SubtitleRef: Hashable {
        let id: String
        let url: URL
        let lang: String
    }

    struct Plan {
        let sources: [Source]
        let total: Int
        /// Why sources were left out (reason code → count), e.g. "container" for MKV.
        let skipped: [String: Int]
    }

    /// The sources to try for this video, best first, only ones Apple's player can open.
    func planSources(replies: [AddonClient.StreamReply], meta: MetaDetail, video: Video?, preferredAudio: String, failures: [String: (count: Int, lastAt: Double)] = [:], maxResolution: Int = 2160) -> Plan {
        var results: [JSONObject] = []
        for r in replies {
            guard let raw = r.raw else { continue }
            results.append(["addonId": r.addonId, "addonName": r.addonName, "raw": raw])
        }
        var metaInfo: JSONObject = ["name": meta.name, "type": meta.type]
        if let y = meta.preview.year { metaInfo["year"] = y }
        if let rt = meta.runtime { metaInfo["runtime"] = rt }
        if let l = meta.language { metaInfo["language"] = l }
        var failed: JSONObject = [:]
        for (id, f) in failures { failed[id] = ["count": f.count, "lastAt": f.lastAt] }
        var input: JSONObject = ["results": results, "meta": metaInfo, "preferredAudio": preferredAudio, "failures": failed, "now": nowMs(), "maxResolution": maxResolution]
        if let video, let s = video.season, let e = video.episode { input["video"] = ["season": s, "episode": e] }
        guard let text = JSON.text(input),
              let out = core?.invokeMethod("planSources", withArguments: [text])?.toString(),
              let data = out.data(using: .utf8),
              let o = JSON.object(data)
        else { return Plan(sources: [], total: 0, skipped: [:]) }
        var sources: [Source] = []
        for item in o.list("order") {
            // Apple's player opens https only.
            guard let s = item as? JSONObject, let id = s["id"] as? String, let url = SafeURL.https(s["url"]) else { continue }
            sources.append(Source(id: id, kind: s.str("kind", max: 10) ?? "http", url: url, label: s.str("label", max: 120) ?? "", detail: s.str("detail", max: 240) ?? "", addonName: s.str("addonName", max: 80) ?? "", resolution: s.int("resolution"), filename: s.str("filename", max: 400), videoHash: s.str("videoHash", max: 64), videoSize: s.num("videoSize"), languages: s.strings("languages", max: 10, itemMax: 10), subtitles: Self.subtitleRefs(s.list("subtitles"))))
        }
        var skipped: [String: Int] = [:]
        for (k, v) in o.obj("skipped") ?? [:] { if let n = v as? Int { skipped[k] = n } }
        return Plan(sources: sources, total: o.int("total") ?? 0, skipped: skipped)
    }
}

extension LumioCore {
    nonisolated static func subtitleRefs(_ list: [Any]) -> [SubtitleRef] {
        list.prefix(300).compactMap { item in
            guard let o = item as? JSONObject, let url = SafeURL.https(o["url"]), let lang = o.str("lang", max: 20) else { return nil }
            return SubtitleRef(id: o.str("id", max: 120) ?? url.absoluteString, url: url, lang: lang)
        }
    }

    struct SubtitlePlan {
        /// The language to show (ISO 639-1), nil for none.
        let wanted: String?
        /// Languages on offer, Greek and English first.
        let languages: [String]
        /// For each language, the subtitles best first.
        let ranked: [String: [SubtitleRef]]
    }

    /// Which subtitles to show, with the TVs' rules (planSubtitles in src/core/ios.ts).
    func planSubtitles(subtitles: [SubtitleRef], embedded: [SubtitleRef], preference: String, declaredAudio: [String], filename: String?) -> SubtitlePlan {
        func refs(_ list: [SubtitleRef]) -> [JSONObject] { list.map { ["id": $0.id, "url": $0.url.absoluteString, "lang": $0.lang] } }
        var input: JSONObject = ["subtitles": refs(subtitles), "embedded": refs(embedded), "preference": preference, "appLanguage": L10n.lang.rawValue, "declaredAudio": declaredAudio]
        if let filename { input["filename"] = filename }
        guard let text = JSON.text(input), let out = core?.invokeMethod("planSubtitles", withArguments: [text])?.toString(), let o = out.data(using: .utf8).flatMap({ JSON.object($0) }) else {
            return SubtitlePlan(wanted: nil, languages: [], ranked: [:])
        }
        var ranked: [String: [SubtitleRef]] = [:]
        for (lang, list) in o.obj("ranked") ?? [:] { ranked[lang] = Self.subtitleRefs((list as? [Any]) ?? []) }
        return SubtitlePlan(wanted: o["wanted"] as? String, languages: o.strings("languages", max: 40, itemMax: 10), ranked: ranked)
    }

    struct Cue {
        let start: Double
        let end: Double
        let text: String
    }

    /// Parses a downloaded subtitle file and checks its timing against the video; nil when it doesn't fit.
    func prepareSubtitle(_ text: String, duration: Double) -> [Cue]? {
        guard let out = core?.invokeMethod("prepareSubtitle", withArguments: [text, duration])?.toString(), let o = out.data(using: .utf8).flatMap({ JSON.object($0) }), o.bool("ok") else { return nil }
        return o.list("cues").compactMap { item in
            guard let c = item as? [Any], c.count == 3, let s = (c[0] as? NSNumber)?.doubleValue, let e = (c[1] as? NSNumber)?.doubleValue, let t = c[2] as? String else { return nil }
            return Cue(start: s, end: e, text: t)
        }
    }

    /// "Ελληνικά", "English", … in the app's language.
    func languageName(_ code: String) -> String {
        core?.invokeMethod("languageName", withArguments: [code, L10n.lang.rawValue])?.toString().flatMap { $0 == "null" || $0 == "undefined" ? nil : $0 } ?? code.uppercased()
    }

    /// The film's original language (ISO 639-1) when the metadata states it; nothing is guessed.
    func originalLanguage(_ language: String?) -> String? {
        guard let language, let value = core?.invokeMethod("originalLanguageOf", withArguments: [["language": language]]), value.isString else { return nil }
        return value.toString()
    }

    /// The debrid service's "being downloaded" notice (or a broken file) instead of the film:
    /// far too short for what was asked. Same rule as the TVs (isPlaceholderVideo).
    func isPlaceholder(duration: Double, meta: MetaDetail, video: Video?) -> Bool {
        var expected: JSONObject = [:]
        if let s = video?.season { expected["season"] = s }
        if let runtime = meta.runtime, let seconds = core?.invokeMethod("runtimeSecondsOf", withArguments: [runtime]), seconds.isNumber {
            expected["runtimeSec"] = seconds.toDouble()
        }
        guard let result = core?.invokeMethod("isPlaceholderVideo", withArguments: [duration, expected]) else { return duration > 0 && duration < 120 }
        return result.toBool()
    }
}
