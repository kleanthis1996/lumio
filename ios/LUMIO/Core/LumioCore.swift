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
    }

    struct Plan {
        let sources: [Source]
        let total: Int
        /// Why sources were left out (reason code → count), e.g. "container" for MKV.
        let skipped: [String: Int]
    }

    /// The sources to try for this video, best first, only ones Apple's player can open.
    func planSources(replies: [AddonClient.StreamReply], meta: MetaDetail, video: Video?, preferredAudio: String, failures: [String: (count: Int, lastAt: Double)] = [:]) -> Plan {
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
        var input: JSONObject = ["results": results, "meta": metaInfo, "preferredAudio": preferredAudio, "failures": failed, "now": nowMs()]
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
            sources.append(Source(id: id, kind: s.str("kind", max: 10) ?? "http", url: url, label: s.str("label", max: 120) ?? "", detail: s.str("detail", max: 240) ?? "", addonName: s.str("addonName", max: 80) ?? "", resolution: s.int("resolution")))
        }
        var skipped: [String: Int] = [:]
        for (k, v) in o.obj("skipped") ?? [:] { if let n = v as? Int { skipped[k] = n } }
        return Plan(sources: sources, total: o.int("total") ?? 0, skipped: skipped)
    }
}

extension LumioCore {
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
