package app.lumio.tv.bridge

// NOT YET BUILT OR TESTED: written without an Android SDK. See android/README.md.

import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import app.lumio.tv.DeviceProfile
import app.lumio.tv.playback.LoadRequest
import app.lumio.tv.playback.Media3Player
import app.lumio.tv.playback.PlayerListener
import app.lumio.tv.security.SecureStore
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Native side of the LUMIO bridge, protocol v1. Mirror of src/playback/engines/nativeBridgeEngine.ts;
 * change both together and bump [PROTOCOL_VERSION] on any incompatible change.
 *
 * JavaScript calls arrive on a WebView binder thread, so every player call is posted to the main
 * thread. Arguments from the page are validated here as well: the page is our own code, but a
 * bug there must not be able to crash the app or reach files.
 */
class LumioBridge(
    private val web: WebView,
    private val player: Media3Player,
    private val profile: DeviceProfile,
) : PlayerListener {

    /** Voice input host (MainActivity: microphone permission + system recogniser). */
    interface VoiceHost {
        fun speechAvailable(): Boolean
        fun startSpeech(language: String)
        fun stopSpeech()
    }

    var voice: VoiceHost? = null

    /** Launcher Mode host (MainActivity): see docs/LUMIO_LAUNCHER_MODE.md. */
    interface LauncherHost {
        /** Device report + Launcher Mode state, as JSON (DeviceCompatibilityManager). */
        fun launcherStatus(): String
        fun setLauncherMode(enabled: Boolean): Boolean
        /** "home-settings", "chooser" or "none". */
        fun chooseDefaultHome(): String
        fun openOtherHome(): Boolean
        fun openSettings(target: String): Boolean
        fun restartApp()
    }

    var launcher: LauncherHost? = null

    /** Set by MainActivity: true only while the top frame is the bundled app origin. */
    @Volatile
    var trusted: Boolean = false

    private val main = Handler(Looper.getMainLooper())

    private inline fun onMain(crossinline block: () -> Unit) {
        if (!trusted) return
        main.post { runCatching { block() } }
    }

    @JavascriptInterface
    fun protocolVersion(): Int = if (trusted) PROTOCOL_VERSION else 0

    @JavascriptInterface
    fun getCapabilities(): String = if (trusted) player.capabilities().toString() else "{}"

    @Volatile private var frames = 0L
    @Volatile private var jankyFrames = 0L

    /** Called by JankStats on the UI thread for every frame while the app is in the foreground. */
    fun recordFrame(janky: Boolean) {
        frames++
        if (janky) jankyFrames++
    }

    private val secure by lazy { SecureStore(web.context) }

    /**
     * Optional: small secrets (the LUMIO account session) in Android Keystore-backed storage
     * instead of WebView storage. Names are short fixed keys; values are never logged.
     */
    @JavascriptInterface
    fun secureGet(name: String): String? = if (trusted) secure.get(name) else null

    @JavascriptInterface
    fun secureSet(name: String, value: String?): Boolean = trusted && secure.set(name, value)

    /**
     * Optional in protocol v1: one request to the Stremio account API, made natively so the
     * WebView's CORS rules do not apply. Only the requests LUMIO uses are allowed (login,
     * register, addonCollectionGet, logout on https://api.strem.io; the device-link create/read on
     * https://link.stremio.com). The body (which contains the password for `login` and `register`) is never logged.
     * The reply arrives as app event {"type":"api","requestId","status","body"}; status 0 = network error.
     */
    @JavascriptInterface
    fun stremioApi(requestId: String, method: String, bodyJson: String) {
        if (!trusted) return
        val id = requestId.take(64)
        val target = stremioTarget(method, bodyJson)
        if (target == null) {
            emitAppEvent(JSONObject().put("type", "api").put("requestId", id).put("status", 0))
            return
        }
        Thread {
            var status = 0
            var body = ""
            try {
                val conn = URL(target.first).openConnection() as HttpURLConnection
                conn.connectTimeout = 15_000
                conn.readTimeout = 20_000
                conn.instanceFollowRedirects = false
                if (target.second != null) {
                    conn.requestMethod = "POST"
                    conn.doOutput = true
                    conn.setRequestProperty("Content-Type", "application/json")
                    conn.outputStream.use { it.write(target.second!!.toByteArray(Charsets.UTF_8)) }
                } else {
                    conn.requestMethod = "GET"
                }
                status = conn.responseCode
                val stream = if (status in 200..299) conn.inputStream else conn.errorStream
                body = stream?.bufferedReader(Charsets.UTF_8)?.use { reader ->
                    val buf = CharArray(8192)
                    val out = StringBuilder()
                    while (out.length < MAX_API_RESPONSE) {
                        val n = reader.read(buf)
                        if (n < 0) break
                        out.append(buf, 0, n)
                    }
                    out.toString()
                } ?: ""
                conn.disconnect()
            } catch (e: Exception) {
                status = 0
            }
            emitAppEvent(JSONObject().put("type", "api").put("requestId", id).put("status", status).put("body", body))
        }.start()
    }

    /** Optional in protocol v1: frame statistics since start, pulled by Diagnostics. */
    /**
     * Optional in protocol v1: voice input for LUMIO AI via the system speech recogniser.
     * Results arrive as app events {"type":"speech","state","text"?,"error"?}.
     */
    @JavascriptInterface
    fun speechAvailable(): Boolean = trusted && (voice?.speechAvailable() ?: false)

    @JavascriptInterface
    fun startSpeech(language: String) {
        val lang = language.takeIf { Regex("^[a-z]{2}(-[A-Z]{2})?$").matches(it) } ?: "en-US"
        onMain { voice?.startSpeech(lang) }
    }

    @JavascriptInterface
    fun stopSpeech() = onMain { voice?.stopSpeech() }

    fun emitSpeech(state: String, text: String?, error: String?) {
        val e = JSONObject().put("type", "speech").put("state", state)
        if (text != null) e.put("text", text)
        if (error != null) e.put("error", error)
        emitAppEvent(e)
    }

    /**
     * Optional in protocol v1: opens a trailer (a YouTube id from the title's metadata) in the
     * TV's own YouTube app, which plays it smoothly; Back there returns to LUMIO. Returns false
     * (and does nothing) when no YouTube app is installed, so the page can play it itself.
     */
    @JavascriptInterface
    fun openYouTube(id: String): Boolean {
        if (!trusted || !Regex("^[\\w-]{6,20}$").matches(id)) return false
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse("vnd.youtube:$id")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val resolvable = runCatching { intent.resolveActivity(web.context.packageManager) != null }.getOrDefault(false)
        if (!resolvable) return false
        main.post { runCatching { web.context.startActivity(intent) } }
        return true
    }

    /*
     * Launcher Mode (optional in protocol v1; absent on older hosts). The web layer only offers
     * these in the administrator menu, after the owner's PIN. Results come back synchronously;
     * actions that open other screens run on the main thread.
     */
    @JavascriptInterface
    fun launcherStatus(): String = if (trusted) runOnMainBlocking { launcher?.launcherStatus() } ?: "{}" else "{}"

    @JavascriptInterface
    fun setLauncherMode(enabled: Boolean): Boolean = trusted && (runOnMainBlocking { launcher?.setLauncherMode(enabled) } ?: false)

    @JavascriptInterface
    fun chooseDefaultHome(): String = if (trusted) runOnMainBlocking { launcher?.chooseDefaultHome() } ?: "none" else "none"

    @JavascriptInterface
    fun openOtherHome(): Boolean = trusted && (runOnMainBlocking { launcher?.openOtherHome() } ?: false)

    @JavascriptInterface
    fun openSystemSettings(target: String): Boolean = trusted && target.length <= 20 && (runOnMainBlocking { launcher?.openSettings(target) } ?: false)

    @JavascriptInterface
    fun restartApp() = onMain { launcher?.restartApp() }

    /** Runs on the main thread and waits (≤ 3 s) for the answer; null if it did not come. */
    private fun <T> runOnMainBlocking(block: () -> T?): T? {
        if (Looper.myLooper() == Looper.getMainLooper()) return runCatching(block).getOrNull()
        val latch = java.util.concurrent.CountDownLatch(1)
        var result: T? = null
        main.post {
            result = runCatching(block).getOrNull()
            latch.countDown()
        }
        latch.await(3, java.util.concurrent.TimeUnit.SECONDS)
        return result
    }

    @JavascriptInterface
    fun getFrameStats(): String = if (trusted) JSONObject().put("frames", frames).put("janky", jankyFrames).toString() else "{}"

    /** Optional in protocol v1: device signals for the web layer's performance tier. */
    @JavascriptInterface
    fun getDeviceProfile(): String = if (trusted) profile.toJson().toString() else "{}"

    @JavascriptInterface
    fun load(requestId: String, payloadJson: String) {
        val request = parseLoad(requestId, payloadJson)
        if (request == null) {
            emit(JSONObject().put("type", "loadError").put("requestId", requestId.take(64))
                .put("kind", "unsupported-format").put("message", "Invalid load request"))
            return
        }
        onMain { player.load(request) }
    }

    @JavascriptInterface fun play() = onMain { player.play() }
    @JavascriptInterface fun pause() = onMain { player.pause() }
    @JavascriptInterface fun seek(seconds: Double) = onMain { if (seconds.isFinite()) player.seek(seconds.coerceAtLeast(0.0)) }
    @JavascriptInterface fun setVolume(volume: Double) = onMain { if (volume.isFinite()) player.setVolume(volume.coerceIn(0.0, 1.0).toFloat()) }
    @JavascriptInterface fun setMuted(muted: Boolean) = onMain { player.setMuted(muted) }
    @JavascriptInterface fun setAudioTrack(id: String) = onMain { player.selectAudioTrack(id.take(64)) }

    /** Optional in protocol v1: {"textFraction","bottomFraction","background"}; values clamped. */
    @JavascriptInterface
    fun setSubtitleStyle(json: String) {
        val o = runCatching { JSONObject(json.take(500)) }.getOrNull() ?: return
        val text = o.optDouble("textFraction", 0.068).takeIf { it.isFinite() }?.coerceIn(0.03, 0.1) ?: 0.068
        val bottom = o.optDouble("bottomFraction", 0.075).takeIf { it.isFinite() }?.coerceIn(0.0, 0.3) ?: 0.075
        val background = o.optBoolean("background", true)
        onMain { player.setSubtitleStyle(text.toFloat(), bottom.toFloat(), background) }
    }

    /** Optional in protocol v1: JSON array of ISO 639-1/2 codes, most preferred first. */
    @JavascriptInterface
    fun setAudioPreferences(json: String) {
        val arr = runCatching { JSONArray(json.take(200)) }.getOrNull() ?: return
        val langs = (0 until minOf(arr.length(), 5)).mapNotNull { arr.optString(it).takeIf { l -> Regex("^[a-z]{2,3}$").matches(l) } }
        onMain { player.setPreferredAudioLanguages(langs) }
    }
    @JavascriptInterface fun unload() = onMain { player.unload() }
    @JavascriptInterface fun release() = onMain { player.unload() } // the Activity owns the real release

    @JavascriptInterface
    fun setSubtitleTrack(url: String, language: String) = onMain {
        val safeUrl = url.takeIf { it.isEmpty() || isHttpUrl(it) } ?: return@onMain
        player.setSubtitle(safeUrl.ifEmpty { null }, language.take(8))
    }

    /* ------------------------------------------------------------ events to the page */

    override fun onLoaded(requestId: String, durationSec: Double) =
        emit(JSONObject().put("type", "loaded").put("requestId", requestId).put("duration", durationSec))

    override fun onLoadError(requestId: String, kind: String, message: String) =
        emit(JSONObject().put("type", "loadError").put("requestId", requestId).put("kind", kind).put("message", message))

    override fun onState(status: String, position: Double, duration: Double, buffered: Double, volume: Float, muted: Boolean, throughputBps: Long) =
        emit(JSONObject().put("type", "state").put("status", status).put("position", position)
            .put("duration", duration).put("buffered", buffered).put("volume", volume.toDouble()).put("muted", muted)
            .apply { if (throughputBps > 0) put("throughput", throughputBps) })

    override fun onError(kind: String, message: String, recoverable: Boolean) =
        emit(JSONObject().put("type", "error").put("kind", kind).put("message", message).put("recoverable", recoverable))

    override fun onAudioTracks(tracks: JSONArray) =
        emit(JSONObject().put("type", "tracks").put("audio", tracks))

    /** App-level events (not player events), e.g. {"type":"memory","level":"critical"}. */
    fun emitAppEvent(event: JSONObject) {
        val script = "window.__lumioNativeAppEvent && window.__lumioNativeAppEvent(${JSONObject.quote(event.toString())})"
        main.post { if (trusted) web.evaluateJavascript(script, null) }
    }

    private fun emit(event: JSONObject) {
        // JSONObject.quote produces a safe JS string literal; the page parses and validates it.
        val script = "window.__lumioNativeEvent && window.__lumioNativeEvent(${JSONObject.quote(event.toString())})"
        main.post { if (trusted) web.evaluateJavascript(script, null) }
    }

    companion object {
        const val PROTOCOL_VERSION = 1
        private val STREMIO_POST_METHODS = setOf("login", "register", "addonCollectionGet", "logout")
        private val LINK_CODE = Regex("^[A-Za-z0-9_-]{1,32}$")

        /**
         * URL and POST body (null = GET) for an allowed Stremio request, or null if not allowed.
         * Mirrors src/integrations/stremio/account/stremioApi.ts.
         */
        fun stremioTarget(method: String, bodyJson: String): Pair<String, String?>? {
            if (bodyJson.length > 64 * 1024) return null
            return when (method) {
                in STREMIO_POST_METHODS -> "https://api.strem.io/api/$method" to bodyJson
                "linkCreate" -> "https://link.stremio.com/api/v2/create?type=Create" to null
                "linkRead" -> {
                    val code = runCatching { JSONObject(bodyJson).optString("code") }.getOrNull()
                    if (code == null || !LINK_CODE.matches(code)) null
                    else "https://link.stremio.com/api/v2/read?type=Read&code=$code" to null
                }
                else -> null
            }
        }
        private const val MAX_API_RESPONSE = 8 * 1024 * 1024

        private val ID = Regex("^[A-Za-z0-9_-]{1,64}$")

        fun isHttpUrl(s: String): Boolean =
            s.length <= 4096 && (s.startsWith("https://") || s.startsWith("http://"))

        /** Validates the page's load payload. Torrents are refused: there is no torrent engine yet. */
        fun parseLoad(requestId: String, payloadJson: String): LoadRequest? {
            if (!ID.matches(requestId)) return null
            val p = runCatching { JSONObject(payloadJson) }.getOrNull() ?: return null
            val start = p.optDouble("startPosition", 0.0).takeIf { it.isFinite() && it >= 0 } ?: 0.0
            return when (p.optString("kind")) {
                "http", "hls" -> {
                    val url = p.optString("url")
                    if (!isHttpUrl(url)) null else LoadRequest(requestId, url, hls = p.optString("kind") == "hls", startPositionSec = start)
                }
                // "torrent" and every other kind: not declared in capabilities, so refused here too.
                else -> null
            }
        }
    }
}
