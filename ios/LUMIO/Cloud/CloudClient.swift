import Foundation

struct CloudSession: Codable, Equatable {
    var access_token: String
    var refresh_token: String
    /// Seconds since 1970.
    var expires_at: Double
    var user_id: String
}

enum CloudFailure: Error {
    case signedOut
    case stremioSessionInvalid
    case network
    case refused
    case server
}

/// The LUMIO cloud (same calls as the TVs, src/cloud/client.ts): sign-in with the Stremio session,
/// token refresh, and the database's REST calls. The session lives in the Keychain and is never
/// logged or shown.
@MainActor
final class CloudClient {
    static let shared = CloudClient()

    private static let keychainKey = "cloud.session"
    private(set) var session: CloudSession?
    private var refreshing: Task<CloudSession, Error>?

    private init() {
        session = Keychain.getCodable(CloudSession.self, for: Self.keychainKey)
    }

    var signedIn: Bool { session != nil }

    private func store(_ s: CloudSession?) {
        session = s
        Keychain.setCodable(s, for: Self.keychainKey)
    }

    func signIn(stremioAuthKey: String) async throws -> CloudSession {
        let (status, data) = try await send("POST", "/functions/v1/stremio-signin", body: ["authKey": stremioAuthKey], auth: false)
        if status == 401 { throw CloudFailure.stremioSessionInvalid }
        guard status == 200, let o = JSON.object(data), let s = Self.parseSession(from: o, fallbackUser: nil) else { throw CloudFailure.server }
        store(s)
        return s
    }

    func signOut() {
        refreshing?.cancel()
        refreshing = nil
        store(nil)
    }

    private static func parseSession(from o: JSONObject, fallbackUser: String?) -> CloudSession? {
        guard let access = o["access_token"] as? String, let refresh = o["refresh_token"] as? String else { return nil }
        let user = (o["user_id"] as? String) ?? o.obj("user")?.str("id") ?? fallbackUser
        guard let user else { return nil }
        let expires = o.num("expires_at") ?? (Date().timeIntervalSince1970 + 3600)
        return CloudSession(access_token: access, refresh_token: refresh, expires_at: expires, user_id: user)
    }

    /// A valid access token, refreshed a minute before it runs out.
    func token() async throws -> String {
        guard let s = session else { throw CloudFailure.signedOut }
        if s.expires_at - Date().timeIntervalSince1970 > 60 { return s.access_token }
        if refreshing == nil {
            refreshing = Task { try await self.refresh(s) }
        }
        defer { refreshing = nil }
        return try await refreshing!.value.access_token
    }

    private func refresh(_ s: CloudSession) async throws -> CloudSession {
        let (status, data) = try await send("POST", "/auth/v1/token?grant_type=refresh_token", body: ["refresh_token": s.refresh_token], auth: false)
        if status == 400 || status == 401 {
            store(nil)
            throw CloudFailure.signedOut
        }
        guard status == 200, let o = JSON.object(data), let next = Self.parseSession(from: o, fallbackUser: s.user_id) else { throw CloudFailure.server }
        store(next)
        return next
    }

    /// Calls a database function (`/rest/v1/rpc/<name>`).
    func rpc(_ name: String, _ args: JSONObject) async throws {
        let (status, _) = try await send("POST", "/rest/v1/rpc/\(name)", body: args)
        try Self.check(status)
    }

    /// Reads rows; `query` is built by the caller from fixed parts and escaped values.
    func select(_ table: String, _ query: String) async throws -> [JSONObject] {
        let (status, data) = try await send("GET", "/rest/v1/\(table)?\(query)", body: nil)
        try Self.check(status)
        return (JSON.array(data) ?? []).compactMap { $0 as? JSONObject }
    }

    func insert(_ table: String, _ row: JSONObject) async throws -> JSONObject {
        let (status, data) = try await send("POST", "/rest/v1/\(table)", body: row, extraHeaders: ["Prefer": "return=representation"])
        try Self.check(status)
        guard let first = JSON.array(data)?.first as? JSONObject else { throw CloudFailure.server }
        return first
    }

    /// Changes one row (`PATCH /rest/v1/<table>?id=eq.<id>`); row-level security limits it to the account's own rows.
    func update(_ table: String, id: String, _ values: JSONObject) async throws {
        let rowId = id.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-"))) ?? ""
        let (status, _) = try await send("PATCH", "/rest/v1/\(table)?id=eq.\(rowId)", body: values)
        try Self.check(status)
    }

    private static func check(_ status: Int) throws {
        if status == 401 || status == 403 { throw CloudFailure.refused }
        guard (200..<300).contains(status) else { throw CloudFailure.server }
    }

    private func send(_ method: String, _ path: String, body: JSONObject?, auth: Bool = true, extraHeaders: [String: String] = [:]) async throws -> (Int, Data) {
        guard let url = URL(string: Config.cloudURL + path) else { throw CloudFailure.server }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.timeoutInterval = 15
        request.setValue(Config.cloudKey, forHTTPHeaderField: "apikey")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        for (k, v) in extraHeaders { request.setValue(v, forHTTPHeaderField: k) }
        if auth {
            let accessToken = try await token()
            request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        }
        if let body {
            guard let data = JSON.data(body) else { throw CloudFailure.server }
            request.httpBody = data
        }
        do {
            let (data, response) = try await AddonClient.session.data(for: request)
            return ((response as? HTTPURLResponse)?.statusCode ?? 0, data)
        } catch {
            throw CloudFailure.network
        }
    }
}
