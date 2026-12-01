import SwiftUI
import UIKit

struct CloudProfile: Codable, Hashable, Identifiable {
    let id: String
    let name: String
    /// Picture chosen for the profile (ProfileAvatar.choices), nil for the first letter.
    var avatar: String? = nil
}

/// Everything the app shows comes from here: who is signed in, the addons, the profile watching
/// on this device, and that profile's library, kept in sync with the LUMIO cloud.
@MainActor
final class AppModel: ObservableObject {
    enum Phase {
        case signedOut
        case choosingProfile
        case ready
    }

    /// Small, non-secret settings of this device.
    struct DeviceSettings: Codable {
        var language: Lang?
        /// "en" (original language first, then English) or "el" (Greek when available), as on the TVs.
        var audioLanguage: String = "en"
        /// "auto", "el", "en" or "off", as on the TVs.
        var subtitleLanguage: String = "auto"
        var profile: CloudProfile?
        var deviceId: String?
        var lastSync: [String: Double] = [:]
        /// When this device last changed the synced preferences.
        var prefsAt: Double = 0
        /// The synced preferences as last seen, so the TVs' own settings are kept when this device writes.
        var prefsData: String?
        /// Show the Continue Watching row on Home.
        var showContinue: Bool = true
        /// Highest picture quality to choose (2160 = automatic, best the device plays).
        var maxResolution: Int = 2160

        init(language: Lang? = nil, audioLanguage: String = "en", subtitleLanguage: String = "auto") {
            self.language = language
            self.audioLanguage = audioLanguage
            self.subtitleLanguage = subtitleLanguage
        }

        /// Settings saved by an earlier version lack the newer fields: those take their defaults
        /// instead of the whole file being discarded.
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            language = try c.decodeIfPresent(Lang.self, forKey: .language)
            audioLanguage = try c.decodeIfPresent(String.self, forKey: .audioLanguage) ?? "en"
            subtitleLanguage = try c.decodeIfPresent(String.self, forKey: .subtitleLanguage) ?? "auto"
            profile = try c.decodeIfPresent(CloudProfile.self, forKey: .profile)
            deviceId = try c.decodeIfPresent(String.self, forKey: .deviceId)
            lastSync = try c.decodeIfPresent([String: Double].self, forKey: .lastSync) ?? [:]
            prefsAt = try c.decodeIfPresent(Double.self, forKey: .prefsAt) ?? 0
            prefsData = try c.decodeIfPresent(String.self, forKey: .prefsData)
            showContinue = try c.decodeIfPresent(Bool.self, forKey: .showContinue) ?? true
            maxResolution = try c.decodeIfPresent(Int.self, forKey: .maxResolution) ?? 2160
        }
    }

    @Published private(set) var phase: Phase = .signedOut
    @Published private(set) var addons: [Addon] = []
    @Published private(set) var library = LibraryData()
    @Published private(set) var settings = DeviceSettings()
    @Published private(set) var syncing = false
    @Published private(set) var syncFailed = false
    /// Bumped to rebuild the screens when the language changes.
    @Published private(set) var languageVersion = 0

    /// Versions that didn't play on this device recently (source id → count, last time in ms):
    /// they go down the list next time, as on the TVs.
    private(set) var failedSources: [String: (count: Int, lastAt: Double)] = [:]

    func recordFailure(_ sourceId: String) {
        let prev = failedSources[sourceId]
        failedSources[sourceId] = ((prev?.count ?? 0) + 1, nowMs())
    }

    private let cloud = CloudClient.shared
    /// "Who's watching?" is asked each time the app opens; set once a profile is chosen.
    private var choseThisLaunch = false
    private var syncTask: Task<Void, Never>?
    private var pendingSync: Task<Void, Never>?
    private var timer: Timer?

    init() {
        settings = LocalFiles.load(DeviceSettings.self, from: "settings.json") ?? DeviceSettings()
        L10n.lang = settings.language ?? .device
        addons = Keychain.getCodable([Addon].self, for: "addons") ?? []
        library = LocalFiles.load(LibraryData.self, from: libraryFile) ?? LibraryData()
        updatePhase()
        // A list saved by an earlier version lacks genres and search: read the manifests again.
        if addons.contains(where: { addon in addon.catalogs.contains { $0.genres == nil || $0.searchable == nil } }) {
            Task { await refreshAddons() }
        }
    }

    /// Reads every addon's manifest again from the addon itself (no Stremio sign-in needed):
    /// new catalogs, genres and search appear without signing in again. An addon that can't be
    /// reached keeps its saved description.
    func refreshAddons() async {
        let current = addons
        guard !current.isEmpty else { return }
        var updated: [Addon] = []
        for addon in current {
            guard let url = URL(string: addon.transportUrl), let manifest = try? await AddonClient.getJSON(url),
                  let fresh = Addon.from(collectionItem: ["transportUrl": addon.transportUrl, "manifest": manifest]) else {
                updated.append(addon)
                continue
            }
            updated.append(fresh)
        }
        guard updated != addons else { return }
        addons = updated
        Keychain.setCodable(updated, for: "addons")
    }

    var profile: CloudProfile? { settings.profile }
    var cloudSignedIn: Bool { cloud.signedIn }
    var language: Lang { settings.language ?? .device }

    private var libraryFile: String {
        "library-\(settings.profile?.id ?? "local").json"
    }

    private func updatePhase() {
        if addons.isEmpty && !cloud.signedIn {
            phase = .signedOut
        } else if cloud.signedIn && (settings.profile == nil || !choseThisLaunch) {
            phase = .choosingProfile
        } else {
            phase = .ready
        }
    }

    private func saveSettings() {
        LocalFiles.save(settings, as: "settings.json")
    }

    private func saveLibrary() {
        LocalFiles.save(library, as: libraryFile)
    }

    /* ---------------------------------------------------------------- sign-in */

    /// Returns a message key when something did not work.
    func signIn(email: String, password: String) async -> String? {
        do {
            let result = try await StremioAccount.signIn(email: email, password: password)
            addons = result.addons
            Keychain.setCodable(result.addons, for: "addons")
            updatePhase()
            return result.cloud == nil ? "signin.error.cloud" : nil
        } catch StremioAccount.Failure.credentials {
            return "signin.error.credentials"
        } catch StremioAccount.Failure.network {
            return "signin.error.network"
        } catch {
            return "signin.error.service"
        }
    }

    /// Signs this device out. The account's profiles, lists and progress stay in the cloud.
    func signOut() async {
        await syncNow()
        stopSync()
        cloud.signOut()
        Keychain.set(nil, for: "addons")
        addons = []
        LocalFiles.remove(libraryFile)
        library = LibraryData()
        let keep = DeviceSettings(language: settings.language, audioLanguage: settings.audioLanguage, subtitleLanguage: settings.subtitleLanguage)
        settings = keep
        saveSettings()
        updatePhase()
    }

    /* ---------------------------------------------------------------- profiles */

    func loadProfiles() async throws -> [CloudProfile] {
        let rows = try await cloud.select("profiles", "select=id,name,avatar&order=position.asc,created_at.asc")
        let list = rows.compactMap { (r: JSONObject) -> CloudProfile? in
            guard let id = r["id"] as? String, let name = r["name"] as? String else { return nil }
            return CloudProfile(id: id, name: name, avatar: ProfileAvatar.valid(r["avatar"] as? String))
        }
        // Keep this device's copy of the current profile up to date (name, picture).
        if let current = settings.profile, let fresh = list.first(where: { $0.id == current.id }), fresh != current {
            settings.profile = fresh
            saveSettings()
        }
        return list
    }

    func createProfile(_ name: String, avatar: String? = nil) async throws -> CloudProfile {
        let clean = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(40))
        guard !clean.isEmpty else { throw CloudFailure.refused }
        var row: JSONObject = ["name": clean]
        if let a = ProfileAvatar.valid(avatar) { row["avatar"] = a }
        let saved = try await cloud.insert("profiles", row)
        guard let id = saved["id"] as? String, let n = saved["name"] as? String else { throw CloudFailure.server }
        return CloudProfile(id: id, name: n, avatar: ProfileAvatar.valid(saved["avatar"] as? String))
    }

    /// Changes a profile's picture (all devices see it).
    func setAvatar(_ avatar: String?, for profile: CloudProfile) async throws {
        try await cloud.update("profiles", id: profile.id, ["avatar": ProfileAvatar.valid(avatar).map { $0 as Any } ?? NSNull()])
        if settings.profile?.id == profile.id {
            settings.profile?.avatar = ProfileAvatar.valid(avatar)
            saveSettings()
        }
        await refreshProfiles()
    }

    /// Choose who is watching on this device: the current profile's changes go out first, then
    /// this device shows the chosen profile's list, Continue Watching and progress only.
    func select(_ p: CloudProfile) async {
        choseThisLaunch = true
        if settings.profile?.id != p.id {
            if settings.profile != nil { await syncNow() }
            settings.profile = p
            settings.lastSync[p.id] = 0
            settings.prefsAt = 0
            saveSettings()
            library = LocalFiles.load(LibraryData.self, from: libraryFile) ?? LibraryData()
            await registerDevice()
        }
        updatePhase()
        startSync()
    }

    func switchProfile() {
        stopSync()
        phase = .choosingProfile
    }

    private func registerDevice() async {
        guard settings.deviceId == nil else { return }
        let name = UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone"
        if let row = try? await cloud.insert("devices", ["name": name, "platform": "ios", "capabilities": ["cast": false]]), let id = row["id"] as? String {
            settings.deviceId = id
            saveSettings()
        }
    }

    /* ---------------------------------------------------------------- library */

    func isSaved(_ id: String) -> Bool {
        library.list.contains { $0.id == id }
    }

    func toggleList(_ m: MetaPreview) {
        if isSaved(m.id) { LibraryRules.remove(&library, m.id) } else { LibraryRules.add(&library, m) }
        libraryChanged()
    }

    func removeFromContinue(_ metaId: String) {
        LibraryRules.removeFromContinue(&library, metaId)
        libraryChanged()
    }

    func recordProgress(meta: MetaPreview, video: Video?, next: Video?, position: Double, duration: Double) {
        LibraryRules.recordProgress(&library, meta: meta, video: video, next: next, position: position, duration: duration)
        libraryChanged()
    }

    func progress(for videoId: String) -> VideoProgress? { library.progress[videoId] }
    func isWatched(_ videoId: String) -> Bool { library.watched[videoId] != nil }

    private func libraryChanged() {
        saveLibrary()
        // Soon after a change, not on every second of playback.
        pendingSync?.cancel()
        pendingSync = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 8_000_000_000)
            guard !Task.isCancelled else { return }
            await self?.syncNow()
        }
    }

    /* ---------------------------------------------------------------- settings */

    func setLanguage(_ lang: Lang) {
        settings.language = lang
        L10n.lang = lang
        saveSettings()
        languageVersion += 1
    }

    func setAudioLanguage(_ code: String) {
        guard code == "en" || code == "el", code != settings.audioLanguage else { return }
        settings.audioLanguage = code
        settings.prefsAt = nowMs()
        saveSettings()
        libraryChanged()
    }

    func setShowContinue(_ on: Bool) {
        settings.showContinue = on
        saveSettings()
    }

    func setMaxResolution(_ value: Int) {
        guard [2160, 1080, 720].contains(value) else { return }
        settings.maxResolution = value
        saveSettings()
    }

    /// Every profile of the account (for the Profiles row in Settings).
    @Published private(set) var profiles: [CloudProfile] = []

    func refreshProfiles() async {
        if let list = try? await loadProfiles() { profiles = list }
    }

    func setSubtitleLanguage(_ code: String) {
        guard ["auto", "el", "en", "off"].contains(code), code != settings.subtitleLanguage else { return }
        settings.subtitleLanguage = code
        settings.prefsAt = nowMs()
        saveSettings()
        libraryChanged()
    }

    /* ---------------------------------------------------------------- sync */

    func startSync() {
        stopSync()
        Task { await syncNow() }
        timer = Timer.scheduledTimer(withTimeInterval: 600, repeats: true) { [weak self] _ in
            Task { @MainActor in await self?.syncNow() }
        }
    }

    func stopSync() {
        timer?.invalidate()
        timer = nil
        pendingSync?.cancel()
        pendingSync = nil
    }

    /// One sync of the current profile; never two at once.
    func syncNow() async {
        if let running = syncTask { return await running.value }
        let task = Task { await self.runSync() }
        syncTask = task
        await task.value
        syncTask = nil
    }

    private static let chunk = 200
    /// Small overlap so a change written while the last sync ran is not missed.
    private static let overlapMs: Double = 60_000

    private func runSync() async {
        guard cloud.signedIn, let p = settings.profile else { return }
        syncing = true
        syncFailed = false
        let startedAt = nowMs()
        let since = settings.lastSync[p.id] ?? 0
        let after = ISODate.string(ms: max(0, since - Self.overlapMs)).addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
        let pid = p.id.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
        do {
            // In: what other devices changed.
            let rows = try await cloud.select("library_items", "profile_id=eq.\(pid)&updated_at=gt.\(after)&select=*")
            let progress = try await cloud.select("progress", "profile_id=eq.\(pid)&updated_at=gt.\(after)&select=*")
            let prefs = try await cloud.select("preferences", "profile_id=eq.\(pid)&select=data,updated_at")
            // The viewer may have switched profile meanwhile: then these rows are not for this library.
            guard settings.profile?.id == p.id else { syncing = false; return }
            LibraryRules.apply(&library, library: rows, progress: progress)
            saveLibrary()
            if let remote = prefs.first, let data = remote.obj("data") {
                settings.prefsData = JSON.text(data)
                let t = ISODate.ms(remote["updated_at"] as? String)
                if t > settings.prefsAt {
                    if let lang = data.obj("audio")?["language"] as? String { settings.audioLanguage = lang == "el" ? "el" : "en" }
                    if let sub = data.obj("subtitles")?["language"] as? String, ["auto", "el", "en", "off"].contains(sub) { settings.subtitleLanguage = sub }
                    settings.prefsAt = t
                }
            }
            // Out: what this device changed since the last sync.
            let out = LibraryRules.localRows(library, profileId: p.id, since: since)
            for start in stride(from: 0, to: out.library.count, by: Self.chunk) {
                try await cloud.rpc("upsert_library", ["items": Array(out.library[start..<min(start + Self.chunk, out.library.count)])])
            }
            for start in stride(from: 0, to: out.progress.count, by: Self.chunk) {
                try await cloud.rpc("upsert_progress", ["items": Array(out.progress[start..<min(start + Self.chunk, out.progress.count)])])
            }
            if settings.prefsAt > since {
                var data: JSONObject = settings.prefsData.flatMap { $0.data(using: .utf8) }.flatMap { JSON.object($0) } ?? [:]
                var audio = data.obj("audio") ?? ["description": false]
                audio["language"] = settings.audioLanguage
                data["audio"] = audio
                var subs = data.obj("subtitles") ?? ["size": "large", "background": true, "position": "standard"]
                subs["language"] = settings.subtitleLanguage
                data["subtitles"] = subs
                try await cloud.rpc("upsert_preferences", ["p_profile": p.id, "p_data": data, "p_updated_at": ISODate.string(ms: settings.prefsAt)])
                settings.prefsData = JSON.text(data)
            }
            settings.lastSync[p.id] = startedAt
            saveSettings()
        } catch CloudFailure.signedOut {
            settings.profile = nil
            saveSettings()
            updatePhase()
            syncFailed = true
        } catch {
            syncFailed = true
        }
        syncing = false
    }

    var lastSync: Double? {
        guard let p = settings.profile, let t = settings.lastSync[p.id], t > 0 else { return nil }
        return t
    }
}
