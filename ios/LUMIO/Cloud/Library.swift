import Foundation

/// My List, Continue Watching and progress of the profile watching on this device, with the
/// same rules as the TVs (src/stores/library.ts) and the same newest-wins sync
/// (src/cloud/librarySync.ts): per row, the newest change wins; removals travel as rows marked
/// "removed" so a title taken off on one device does not come back from another.
struct ListItem: Codable, Hashable, Identifiable {
    let id: String
    var type: String
    var name: String
    var poster: String?
    var background: String?
    var year: Int?
    var genres: [String]
    var sourceAddonId: String?
    var addedAt: Double

    var preview: MetaPreview {
        MetaPreview(id: id, type: type, name: name, poster: SafeURL.https(poster), background: SafeURL.https(background), year: year, genres: genres, sourceAddonId: sourceAddonId)
    }
}

struct ContinueEntry: Codable, Hashable, Identifiable {
    let metaId: String
    var type: String
    var name: String
    var poster: String?
    var background: String?
    var sourceAddonId: String?
    var videoId: String
    var season: Int?
    var episode: Int?
    var episodeTitle: String?
    var thumbnail: String?
    var updatedAt: Double

    var id: String { metaId }

    var preview: MetaPreview {
        MetaPreview(id: metaId, type: type, name: name, poster: SafeURL.https(poster), background: SafeURL.https(background), year: nil, genres: [], sourceAddonId: sourceAddonId)
    }
}

struct VideoProgress: Codable, Hashable {
    var position: Double
    var duration: Double
    var updatedAt: Double
}

struct LibraryData: Codable, Equatable {
    var list: [ListItem] = []
    var continueWatching: [ContinueEntry] = []
    var progress: [String: VideoProgress] = [:]
    var watched: [String: Double] = [:]
    var listRemoved: [String: Double] = [:]
    var continueRemoved: [String: Double] = [:]
}

enum LibraryRules {
    static let watchedThreshold = 0.92
    static let maxContinue = 40
    static let maxProgress = 2000
    static let maxStamps = 500

    static func add(_ lib: inout LibraryData, _ m: MetaPreview, now: Double = nowMs()) {
        lib.list.removeAll { $0.id == m.id }
        lib.list.insert(ListItem(id: m.id, type: m.type, name: m.name, poster: m.poster?.absoluteString, background: m.background?.absoluteString, year: m.year, genres: Array(m.genres.prefix(6)), sourceAddonId: m.sourceAddonId, addedAt: now), at: 0)
        lib.listRemoved[m.id] = nil
    }

    static func remove(_ lib: inout LibraryData, _ id: String, now: Double = nowMs()) {
        lib.list.removeAll { $0.id == id }
        lib.listRemoved[id] = now
        trim(&lib.listRemoved)
    }

    static func removeFromContinue(_ lib: inout LibraryData, _ metaId: String, now: Double = nowMs()) {
        lib.continueWatching.removeAll { $0.metaId == metaId }
        lib.continueRemoved[metaId] = now
        trim(&lib.continueRemoved)
    }

    /// Same as the TVs: at 92 % a video counts as watched; a finished episode moves Continue
    /// Watching on to the next one; a finished film leaves it.
    static func recordProgress(_ lib: inout LibraryData, meta: MetaPreview, video: Video?, next: Video?, position: Double, duration: Double, now: Double = nowMs()) {
        guard duration > 0, position >= 0 else { return }
        let videoId = video?.id ?? meta.id
        let finished = position / duration >= watchedThreshold
        lib.progress[videoId] = VideoProgress(position: finished ? 0 : position, duration: duration, updatedAt: now)
        if lib.progress.count > maxProgress {
            let oldest = lib.progress.sorted { $0.value.updatedAt < $1.value.updatedAt }.prefix(lib.progress.count - maxProgress)
            for (k, _) in oldest { lib.progress[k] = nil }
        }
        if finished { lib.watched[videoId] = now }
        let wasInContinue = lib.continueWatching.contains { $0.metaId == meta.id }
        lib.continueWatching.removeAll { $0.metaId == meta.id }
        let target = finished ? next : video
        let keep = !finished || next != nil
        if keep && (position > 5 || finished) {
            let entry = ContinueEntry(metaId: meta.id, type: meta.type, name: meta.name, poster: meta.poster?.absoluteString, background: meta.background?.absoluteString, sourceAddonId: meta.sourceAddonId, videoId: target?.id ?? meta.id, season: target?.season, episode: target?.episode, episodeTitle: target?.title, thumbnail: target?.thumbnail?.absoluteString, updatedAt: now)
            lib.continueWatching.insert(entry, at: 0)
            if lib.continueWatching.count > maxContinue { lib.continueWatching.removeLast(lib.continueWatching.count - maxContinue) }
            lib.continueRemoved[meta.id] = nil
        } else if wasInContinue {
            lib.continueRemoved[meta.id] = now
            trim(&lib.continueRemoved)
        }
    }

    private static func orNull(_ s: String?) -> Any {
        s.map { $0 as Any } ?? NSNull()
    }

    private static func trim(_ stamps: inout [String: Double]) {
        guard stamps.count > maxStamps else { return }
        for (k, _) in stamps.sorted(by: { $0.value < $1.value }).prefix(stamps.count - maxStamps) { stamps[k] = nil }
    }

    /* ------------------------------------------------------------ cloud rows */

    /// Local changes after `since` (ms) as cloud rows for `upsert_library` / `upsert_progress`.
    static func localRows(_ lib: LibraryData, profileId: String, since: Double) -> (library: [JSONObject], progress: [JSONObject]) {
        var library: [JSONObject] = []
        for i in lib.list where i.addedAt > since {
            var extra: JSONObject = ["genres": Array(i.genres.prefix(6))]
            if let v = i.background { extra["background"] = v }
            if let v = i.year { extra["year"] = v }
            if let v = i.sourceAddonId { extra["sourceAddonId"] = v }
            library.append(["profile_id": profileId, "kind": "list", "meta_id": i.id, "type": i.type, "name": i.name, "poster": orNull(i.poster), "extra": extra, "removed": false, "updated_at": ISODate.string(ms: i.addedAt)])
        }
        for (id, t) in lib.listRemoved where t > since {
            library.append(["profile_id": profileId, "kind": "list", "meta_id": id, "type": "", "name": "", "extra": JSONObject(), "removed": true, "updated_at": ISODate.string(ms: t)])
        }
        for c in lib.continueWatching where c.updatedAt > since {
            var extra: JSONObject = ["videoId": c.videoId]
            if let v = c.season { extra["season"] = v }
            if let v = c.episode { extra["episode"] = v }
            if let v = c.episodeTitle { extra["episodeTitle"] = v }
            if let v = c.thumbnail { extra["thumbnail"] = v }
            if let v = c.background { extra["background"] = v }
            if let v = c.sourceAddonId { extra["sourceAddonId"] = v }
            library.append(["profile_id": profileId, "kind": "continue", "meta_id": c.metaId, "type": c.type, "name": c.name, "poster": orNull(c.poster), "extra": extra, "removed": false, "updated_at": ISODate.string(ms: c.updatedAt)])
        }
        for (id, t) in lib.continueRemoved where t > since {
            library.append(["profile_id": profileId, "kind": "continue", "meta_id": id, "type": "", "name": "", "extra": JSONObject(), "removed": true, "updated_at": ISODate.string(ms: t)])
        }

        var progress: [JSONObject] = []
        let ids = Set(lib.progress.keys).union(lib.watched.keys)
        for videoId in ids {
            let p = lib.progress[videoId]
            let w = lib.watched[videoId]
            let t = max(p?.updatedAt ?? 0, w ?? 0)
            guard t > since else { continue }
            let metaId = lib.continueWatching.first { $0.videoId == videoId }?.metaId ?? String(videoId.split(separator: ":").first ?? Substring(videoId))
            let duration = (p?.duration ?? 0) > 0 ? p!.duration : 1
            progress.append(["profile_id": profileId, "video_id": videoId, "meta_id": metaId, "position": max(0, p?.position ?? 0), "duration": duration, "watched": w != nil, "updated_at": ISODate.string(ms: t)])
        }
        return (library, progress)
    }

    /// Applies cloud rows that are newer than what this device has.
    static func apply(_ lib: inout LibraryData, library: [JSONObject], progress rows: [JSONObject]) {
        for r in library {
            guard let kind = r["kind"] as? String, let metaId = r["meta_id"] as? String else { continue }
            let t = ISODate.ms(r["updated_at"] as? String)
            let removed = (r["removed"] as? Bool) ?? false
            let e = r.obj("extra") ?? [:]
            let type = (r["type"] as? String) ?? ""
            let name = (r["name"] as? String) ?? ""
            let poster = r["poster"] as? String
            if kind == "list" {
                let local = lib.list.first { $0.id == metaId }?.addedAt ?? lib.listRemoved[metaId] ?? 0
                guard t > local else { continue }
                lib.list.removeAll { $0.id == metaId }
                if removed {
                    lib.listRemoved[metaId] = t
                } else {
                    lib.list.append(ListItem(id: metaId, type: type, name: name, poster: poster, background: e["background"] as? String, year: e.int("year"), genres: e.strings("genres", max: 6), sourceAddonId: e["sourceAddonId"] as? String, addedAt: t))
                    lib.listRemoved[metaId] = nil
                }
            } else if kind == "continue" {
                let local = lib.continueWatching.first { $0.metaId == metaId }?.updatedAt ?? lib.continueRemoved[metaId] ?? 0
                guard t > local else { continue }
                lib.continueWatching.removeAll { $0.metaId == metaId }
                if removed || (e["videoId"] as? String) == nil {
                    lib.continueRemoved[metaId] = t
                } else {
                    lib.continueWatching.append(ContinueEntry(metaId: metaId, type: type, name: name, poster: poster, background: e["background"] as? String, sourceAddonId: e["sourceAddonId"] as? String, videoId: e["videoId"] as! String, season: e.int("season"), episode: e.int("episode"), episodeTitle: e["episodeTitle"] as? String, thumbnail: e["thumbnail"] as? String, updatedAt: t))
                    lib.continueRemoved[metaId] = nil
                }
            }
        }
        for r in rows {
            guard let videoId = r["video_id"] as? String else { continue }
            let t = ISODate.ms(r["updated_at"] as? String)
            let localT = max(lib.progress[videoId]?.updatedAt ?? 0, lib.watched[videoId] ?? 0)
            guard t > localT else { continue }
            let watched = (r["watched"] as? Bool) ?? false
            lib.progress[videoId] = VideoProgress(position: watched ? 0 : (r.num("position") ?? 0), duration: r.num("duration") ?? 1, updatedAt: t)
            lib.watched[videoId] = watched ? t : nil
        }
        lib.list.sort { $0.addedAt > $1.addedAt }
        lib.continueWatching.sort { $0.updatedAt > $1.updatedAt }
        if lib.continueWatching.count > maxContinue { lib.continueWatching.removeLast(lib.continueWatching.count - maxContinue) }
    }
}
