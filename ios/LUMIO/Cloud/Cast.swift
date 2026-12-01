import SwiftUI

/// The live channel of the LUMIO account (same protocol and rules as the TVs, src/cloud/realtime.ts):
/// one private channel per account, `account:<user id>`, readable and writable only by that account.
@MainActor
final class RealtimeSocket {
    private var task: URLSessionWebSocketTask?
    private var ref = 0
    private var joinRef = ""
    private var heartbeat: Task<Void, Never>?
    private var retry: Task<Void, Never>?
    private var attempts = 0
    private var closed = true
    private let topic: String
    private let onBroadcast: (String, JSONObject) -> Void

    init(topic: String, onBroadcast: @escaping (String, JSONObject) -> Void) {
        self.topic = "realtime:" + topic
        self.onBroadcast = onBroadcast
    }

    var joined: Bool { !joinRef.isEmpty }

    func connect() {
        guard task == nil else { return }
        closed = false
        let base = Config.cloudURL.replacingOccurrences(of: "https://", with: "wss://")
        let key = Config.cloudKey.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
        guard let url = URL(string: "\(base)/realtime/v1/websocket?apikey=\(key)&vsn=1.0.0") else { return }
        let t = URLSession.shared.webSocketTask(with: url)
        task = t
        t.resume()
        receive(t)
        Task { await join() }
    }

    func close() {
        closed = true
        retry?.cancel()
        retry = nil
        drop()
    }

    /// Sends a message to the account's other devices.
    @discardableResult
    func send(_ event: String, _ payload: JSONObject) -> Bool {
        guard joined else { return false }
        push(topic, "broadcast", ["type": "broadcast", "event": event, "payload": payload], joinRef: joinRef)
        return true
    }

    private func push(_ topic: String, _ event: String, _ payload: JSONObject, joinRef: String? = nil) {
        ref += 1
        var msg: JSONObject = ["topic": topic, "event": event, "payload": payload, "ref": String(ref)]
        if let joinRef { msg["join_ref"] = joinRef }
        guard let text = JSON.text(msg) else { return }
        task?.send(.string(text)) { _ in }
    }

    private func join() async {
        guard let token = try? await CloudClient.shared.token() else {
            drop()
            scheduleReconnect()
            return
        }
        let jr = String(ref + 1)
        let config: JSONObject = [
            "broadcast": ["ack": false, "self": false] as JSONObject,
            "presence": ["key": ""] as JSONObject,
            "postgres_changes": [Any](),
            "private": true,
        ]
        push(topic, "phx_join", ["config": config, "access_token": token], joinRef: jr)
        pendingJoin = jr
        heartbeat?.cancel()
        heartbeat = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 25_000_000_000)
                guard !Task.isCancelled else { return }
                self?.push("phoenix", "heartbeat", [:])
            }
        }
    }

    private var pendingJoin = ""

    private func receive(_ t: URLSessionWebSocketTask) {
        t.receive { [weak self] result in
            Task { @MainActor in
                guard let self, self.task === t else { return }
                switch result {
                case .success(.string(let text)):
                    self.handle(text)
                    self.receive(t)
                case .success:
                    self.receive(t)
                case .failure:
                    self.drop()
                    self.scheduleReconnect()
                }
            }
        }
    }

    private func handle(_ text: String) {
        guard text.count < 64_000, let data = text.data(using: .utf8), let msg = JSON.object(data), msg["topic"] as? String == topic else { return }
        let payload = msg.obj("payload") ?? [:]
        switch msg["event"] as? String {
        case "phx_reply":
            if msg["ref"] as? String == pendingJoin {
                if payload["status"] as? String == "ok" {
                    joinRef = pendingJoin
                    attempts = 0
                } else {
                    drop()
                    scheduleReconnect()
                }
            }
        case "phx_error", "phx_close":
            drop()
            scheduleReconnect()
        case "broadcast":
            if let event = payload["event"] as? String, let inner = payload.obj("payload") { onBroadcast(event, inner) }
        default:
            break
        }
    }

    private func drop() {
        heartbeat?.cancel()
        heartbeat = nil
        joinRef = ""
        task?.cancel(with: .goingAway, reason: nil)
        task = nil
    }

    private func scheduleReconnect() {
        guard !closed, retry == nil else { return }
        let delay = Double(min(30, 1 << min(attempts, 5)))
        attempts += 1
        retry = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
            guard !Task.isCancelled else { return }
            self?.retry = nil
            self?.connect()
        }
    }
}

/// A TV of the account that can receive "Play on TV".
struct CastTarget: Identifiable, Hashable {
    let id: String
    let name: String
    let platform: String
    let lastSeen: Double

    /// The TV app reports in every few minutes while it is open.
    var online: Bool { nowMs() - lastSeen < 10 * 60_000 }
}

/// What a TV says it is doing.
struct TvStatus: Equatable {
    var state: String
    var title: String?
    var position: Double
    var duration: Double
}

/// "Play on TV" on iPhone and iPad: the account's TVs, sending them a title (at the phone's
/// position, with this profile) and remote-control commands, and what they report back.
@MainActor
final class CastService: ObservableObject {
    @Published private(set) var targets: [CastTarget] = []
    @Published private(set) var loading = false
    @Published private(set) var statuses: [String: TvStatus] = [:]
    /// The TV this device is controlling.
    @Published var active: CastTarget?

    private var socket: RealtimeSocket?

    func start() {
        guard socket == nil, let user = CloudClient.shared.session?.user_id else { return }
        let s = RealtimeSocket(topic: "account:\(user)") { [weak self] event, payload in
            self?.received(event, payload)
        }
        socket = s
        s.connect()
    }

    func stop() {
        socket?.close()
        socket = nil
    }

    func loadTargets() async {
        loading = true
        defer { loading = false }
        guard let rows = try? await CloudClient.shared.select("devices", "select=id,name,platform,last_seen,capabilities&order=last_seen.desc") else { return }
        targets = rows.compactMap { r in
            guard let id = r["id"] as? String, let name = r.str("name", max: 60), let platform = r["platform"] as? String,
                  platform == "android-tv" || platform == "webos", r.obj("capabilities")?["cast"] as? Bool == true else { return nil }
            return CastTarget(id: id, name: name, platform: platform, lastSeen: ISODate.ms(r["last_seen"] as? String))
        }
    }

    private func received(_ event: String, _ p: JSONObject) {
        guard event == "tv-status", let from = p["from"] as? String, targets.contains(where: { $0.id == from }) || active?.id == from else { return }
        statuses[from] = TvStatus(state: p.str("state", max: 20) ?? "idle", title: p.str("title", max: 200), position: p.num("position") ?? 0, duration: p.num("duration") ?? 0)
    }

    /// Opens a title on the TV, from `at` seconds, as this profile.
    func play(on tv: CastTarget, meta: MetaDetail, video: Video?, at: Double, profile: CloudProfile?) async -> Bool {
        start()
        // Just connected: wait a moment for the channel to be ready.
        for _ in 0..<60 where !ready {
            try? await Task.sleep(nanoseconds: 100_000_000)
        }
        var payload: JSONObject = ["cmd": "play", "to": tv.id, "type": meta.type == "series" ? "series" : "movie", "id": meta.id, "videoId": video?.id ?? meta.id, "at": Int(max(0, at))]
        if let profile {
            var p: JSONObject = ["id": profile.id, "name": profile.name]
            if let a = profile.avatar { p["avatar"] = a }
            payload["profile"] = p
        }
        guard socket?.send("cast", payload) == true else { return false }
        active = tv
        statuses[tv.id] = TvStatus(state: "loading", title: meta.name, position: at, duration: 0)
        return true
    }

    func command(_ cmd: String, by: Double? = nil) {
        guard let tv = active else { return }
        var payload: JSONObject = ["cmd": cmd, "to": tv.id]
        if let by { payload["by"] = by }
        socket?.send("cast", payload)
        if cmd == "stop" { active = nil }
    }

    var ready: Bool { socket?.joined ?? false }
}
