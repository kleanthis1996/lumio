import Foundation

/// Signing in with a Stremio account, using only the calls Stremio's own open-source clients use
/// (same as the TVs, src/integrations/stremio/account/stremioApi.ts): `login`,
/// `addonCollectionGet`, `logout`. The password and the Stremio session exist only inside one
/// sign-in; LUMIO keeps neither. While the session is valid, the LUMIO cloud is signed in with it.
enum StremioAccount {
    enum Failure: Error {
        case credentials
        case network
        case service
    }

    struct Result {
        let addons: [Addon]
        let skipped: Int
        /// The LUMIO cloud session, when that sign-in worked.
        let cloud: CloudSession?
    }

    private static func call(_ method: String, _ body: JSONObject) async throws -> JSONObject {
        guard let url = URL(string: Config.stremioAPI + method), let payload = JSON.data(body) else { throw Failure.service }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = payload
        request.timeoutInterval = 20
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await AddonClient.session.data(for: request)
        } catch {
            throw Failure.network
        }
        guard let env = JSON.object(data) else { throw Failure.service }
        if env["error"] != nil && !(env["error"] is NSNull) { throw method == "login" ? Failure.credentials : Failure.service }
        guard (response as? HTTPURLResponse)?.statusCode == 200, let result = env.obj("result") else { throw Failure.service }
        return result
    }

    static func signIn(email: String, password: String) async throws -> Result {
        let mail = email.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !mail.isEmpty, !password.isEmpty else { throw Failure.credentials }
        let login = try await call("login", ["type": "Login", "email": mail, "password": password, "facebook": false])
        guard let authKey = login["authKey"] as? String, !authKey.isEmpty else { throw Failure.service }
        defer {
            // Stremio session revoked right away; LUMIO keeps none.
            Task { _ = try? await StremioAccount.call("logout", ["type": "Logout", "authKey": authKey]) }
        }
        let collection = try await call("addonCollectionGet", ["type": "AddonCollectionGet", "authKey": authKey, "update": true])
        var addons: [Addon] = []
        var skipped = 0
        var seen = Set<String>()
        for item in collection.list("addons").prefix(200) {
            guard let o = item as? JSONObject else { continue }
            guard let addon = Addon.from(collectionItem: o) else {
                skipped += 1
                continue
            }
            if seen.insert(addon.transportUrl).inserted { addons.append(addon) }
        }
        // A cloud problem never blocks the addons: profiles and sync start at the next sign-in.
        let cloud = try? await CloudClient.shared.signIn(stremioAuthKey: authKey)
        return Result(addons: addons, skipped: skipped, cloud: cloud)
    }
}
