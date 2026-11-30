import Foundation

/// Remote content (addons, Stremio, the cloud) is read field by field with limits, never trusted
/// as a whole: a missing or oddly typed field is simply left out.
typealias JSONObject = [String: Any]

enum JSON {
    static func object(_ data: Data) -> JSONObject? {
        (try? JSONSerialization.jsonObject(with: data)) as? JSONObject
    }

    static func array(_ data: Data) -> [Any]? {
        (try? JSONSerialization.jsonObject(with: data)) as? [Any]
    }

    static func data(_ value: Any) -> Data? {
        guard JSONSerialization.isValidJSONObject(value) else { return nil }
        return try? JSONSerialization.data(withJSONObject: value)
    }

    static func text(_ value: Any) -> String? {
        guard let d = data(value) else { return nil }
        return String(data: d, encoding: .utf8)
    }
}

extension Dictionary where Key == String, Value == Any {
    /// A trimmed, non-empty string of at most `max` characters (numbers are accepted as text).
    func str(_ key: String, max: Int = 4000) -> String? {
        var raw: String?
        if let s = self[key] as? String {
            raw = s
        } else if let n = self[key] as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() {
            raw = n.stringValue
        }
        guard let value = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !value.isEmpty else { return nil }
        return String(value.prefix(max))
    }

    func num(_ key: String) -> Double? {
        guard let n = self[key] as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
        let d = n.doubleValue
        return d.isFinite ? d : nil
    }

    func int(_ key: String) -> Int? {
        guard let d = num(key) else { return nil }
        return Int(d)
    }

    func bool(_ key: String) -> Bool {
        (self[key] as? Bool) ?? false
    }

    func obj(_ key: String) -> JSONObject? {
        self[key] as? JSONObject
    }

    func list(_ key: String) -> [Any] {
        (self[key] as? [Any]) ?? []
    }

    func strings(_ key: String, max: Int = 30, itemMax: Int = 80) -> [String] {
        var out: [String] = []
        for item in list(key) {
            guard let s = item as? String else { continue }
            let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
            if !t.isEmpty, !out.contains(t) { out.append(String(t.prefix(itemMax))) }
            if out.count >= max { break }
        }
        return out
    }
}

/// ISO 8601 dates as the cloud writes them ("2026-11-30T10:00:00.123+00:00").
enum ISODate {
    private static let withFraction: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    private static let plain: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        return f
    }()

    /// Milliseconds since 1970, or 0 when unreadable.
    static func ms(_ text: String?) -> Double {
        guard var text else { return 0 }
        // Postgres writes microseconds (6 digits); keep milliseconds, which every parser reads.
        if let dot = text.firstIndex(of: ".") {
            let digits = text[text.index(after: dot)...].prefix { $0.isNumber }
            if digits.count > 3 {
                let start = text.index(dot, offsetBy: 4)
                let end = text.index(dot, offsetBy: 1 + digits.count)
                text.removeSubrange(start..<end)
            }
        }
        if let d = withFraction.date(from: text) ?? plain.date(from: text) { return (d.timeIntervalSince1970 * 1000).rounded() }
        return 0
    }

    static func string(ms: Double) -> String {
        withFraction.string(from: Date(timeIntervalSince1970: ms / 1000))
    }
}

func nowMs() -> Double {
    (Date().timeIntervalSince1970 * 1000).rounded()
}
