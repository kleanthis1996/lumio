package app.lumio.tv.playback

// NOT YET BUILT OR TESTED: written without an Android SDK. See android/README.md.

import android.content.Context
import android.app.ActivityManager
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.SurfaceView
import android.view.View
import android.view.WindowManager
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.text.Cue
import androidx.media3.common.text.CueGroup
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.upstream.DefaultBandwidthMeter
import androidx.media3.exoplayer.audio.AudioCapabilities
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.SubtitleView
import android.graphics.Color
import org.json.JSONArray
import org.json.JSONObject

data class LoadRequest(val requestId: String, val url: String, val hls: Boolean, val startPositionSec: Double)

/** Events for the bridge. Kinds and statuses use the web layer's vocabulary (PlaybackErrorKind, EngineState.status). */
interface PlayerListener {
    fun onLoaded(requestId: String, durationSec: Double)
    fun onLoadError(requestId: String, kind: String, message: String)
    /** `throughputBps`: the bandwidth meter's measured estimate (0 before anything was measured). */
    fun onState(status: String, position: Double, duration: Double, buffered: Double, volume: Float, muted: Boolean, throughputBps: Long)
    fun onError(kind: String, message: String, recoverable: Boolean)
    fun onAudioTracks(tracks: JSONArray)
}

/**
 * Media3 ExoPlayer behind the WebView. Video goes to [surface]; subtitles are drawn by a
 * SubtitleView between the surface and the web UI. LUMIO's web UI draws all controls.
 *
 * Resource rules (docs/PERFORMANCE.md):
 *  - one ExoPlayer instance for the whole app session, created on first use and reused for
 *    every source (Smart Play fallback included); released only when the Activity is destroyed;
 *  - hardware decoders first (Media3's default ordering) with decoder fallback enabled, so a
 *    failing hardware decoder retries on another decoder before LUMIO switches source;
 *  - buffer sizes follow the device tier, so 1–2 GB boxes do not hold a 50 s 4K buffer;
 *  - state is sent to the page only while playing (2×/s) and on changes.
 *
 * Only direct HTTP(S) and HLS are supported. There is no torrent engine in this app.
 */
@OptIn(UnstableApi::class) // bandwidth meter, audio capabilities, decoder fallback
class Media3Player(
    private val context: Context,
    private val surface: SurfaceView,
    private val tier: String = "mid",
) : Player.Listener {

    var listener: PlayerListener? = null

    private val main = Handler(Looper.getMainLooper())
    private val subtitles: SubtitleView = SubtitleView(context).also { view ->
        (surface.parent as android.view.ViewGroup).addView(view, 1) // above the surface, below the WebView
    }

    /** Gap below the last subtitle line, as a fraction of the picture height (TV safe area included). */
    private var subtitleBottom = 0.075f
    private var lastCues: List<Cue> = emptyList()

    // LUMIO defaults until the web layer sends the viewer's settings: large text, a clear gap
    // above the bottom edge (TV safe area + breathing room), dark box behind the text.
    init {
        setSubtitleStyle(0.068f, 0.075f, true)
    }

    private var player: ExoPlayer? = null
    /** Preferred audio languages (ISO 639-1, in order), applied to every source. */
    private var audioLanguages: List<String> = listOf("en")
    private var current: LoadRequest? = null
    private var subtitle: Pair<String, String>? = null
    private var loadedReported = false
    private var muted = false
    private var volume = 1f

    private val ticker = object : Runnable {
        override fun run() {
            reportState()
            checkActiveAudio()
            if (player?.isPlaying == true) main.postDelayed(this, 500)
        }
    }

    /** Measures real download speed while sources load; reported to Smart Play (never estimated by LUMIO). */
    private val bandwidthMeter: DefaultBandwidthMeter by lazy { DefaultBandwidthMeter.getSingletonInstance(context) }

    /** The box's memory decides the buffer: a low-RAM box gets the small one whatever the UI tier says. */
    private fun bufferTier(): String {
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        return when {
            am?.isLowRamDevice == true || (am?.memoryClass ?: 256) < 128 -> "low"
            else -> tier
        }
    }

    private fun obtainPlayer(): ExoPlayer = player ?: run {
        val renderers = DefaultRenderersFactory(context)
            .setEnableDecoderFallback(true)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_OFF)
        ExoPlayer.Builder(context, renderers)
            .setBandwidthMeter(bandwidthMeter)
            .setLoadControl(loadControlFor(bufferTier()))
            .build()
            .also {
                it.addListener(this)
                it.setVideoSurfaceView(surface)
                it.trackSelectionParameters = it.trackSelectionParameters.buildUpon()
                    .setPreferredAudioLanguages(*audioLanguages.toTypedArray())
                    // The film's own soundtrack, not commentary or audio description.
                    .setPreferredAudioRoleFlags(C.ROLE_FLAG_MAIN)
                    .build()
                player = it
            }
    }

    /* ------------------------------------------------------------ capabilities */

    /**
     * Audio formats this box can really play: its own decoders, or pass-through to the TV /
     * soundbar over HDMI (what Media3 itself uses). TrueHD and DTS are often neither.
     */
    @Suppress("DEPRECATION") // 3-argument form exists in Media3 1.2+ (this app uses 1.5.1)
    private fun audioCodecs(decoders: Set<String>): JSONArray {
        val pass = try {
            AudioCapabilities.getCapabilities(context, AudioAttributes.DEFAULT, null)
        } catch (_: Throwable) {
            null
        }
        fun can(mime: String, encoding: Int) = mime in decoders || pass?.supportsEncoding(encoding) == true
        val out = JSONArray().put("aac")
        if (can("audio/ac3", C.ENCODING_AC3)) out.put("ac3")
        if (can("audio/eac3", C.ENCODING_E_AC3)) out.put("eac3")
        if (can("audio/eac3-joc", C.ENCODING_E_AC3_JOC)) out.put("eac3-joc")
        if (can("audio/true-hd", C.ENCODING_DOLBY_TRUEHD)) out.put("truehd")
        if (can("audio/vnd.dts", C.ENCODING_DTS)) out.put("dts")
        if (can("audio/vnd.dts.hd", C.ENCODING_DTS_HD)) out.put("dts-hd")
        if ("audio/opus" in decoders) out.put("opus")
        if ("audio/mpeg" in decoders) out.put("mp3")
        return out
    }

    fun capabilities(): JSONObject {
        val decoders = MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos
            .filter { !it.isEncoder }
            .flatMap { it.supportedTypes.map(String::lowercase) }
            .toSet()
        val codecs = JSONArray()
        if ("video/avc" in decoders) codecs.put("h264")
        if ("video/hevc" in decoders) codecs.put("hevc")
        if ("video/av01" in decoders) codecs.put("av1")
        if ("video/x-vnd.on2.vp9" in decoders) codecs.put("vp9")
        if ("video/mp4v-es" in decoders) codecs.put("xvid")
        return JSONObject()
            .put("displayName", "Android TV (Media3)")
            .put("sourceKinds", JSONArray(listOf("http", "hls")))
            .put("containers", JSONArray(listOf("mp4", "mkv", "webm", "ts", "m3u8", "mov")))
            .put("uncertainContainers", JSONArray(listOf("avi")))
            .put("videoCodecs", codecs)
            // From the device's own decoder list: a codec missing here is truly missing.
            .put("codecsAuthoritative", true)
            .put("maxDecode", maxDecode())
            .put("hdrTypes", hdrTypes())
            .put("audioCodecs", audioCodecs(decoders))
            .put("hdr", displaySupportsHdr())
            .put("subtitles", true)
    }

    /**
     * Largest picture each codec decodes in *hardware* (height). Software decoders are counted
     * only up to 720p: a TV box decoding 4K HEVC in software stutters.
     */
    private fun maxDecode(): JSONObject {
        val out = JSONObject()
        val infos = MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.filter { !it.isEncoder }
        for ((mime, key) in listOf("video/avc" to "h264", "video/hevc" to "hevc", "video/av01" to "av1", "video/x-vnd.on2.vp9" to "vp9")) {
            var best = 0
            for (info in infos) {
                val type = info.supportedTypes.firstOrNull { it.equals(mime, ignoreCase = true) } ?: continue
                val caps = try { info.getCapabilitiesForType(type).videoCapabilities } catch (_: Throwable) { null } ?: continue
                val height = when {
                    caps.isSizeSupported(3840, 2160) -> 2160
                    caps.isSizeSupported(2560, 1440) -> 1440
                    caps.isSizeSupported(1920, 1080) -> 1080
                    caps.isSizeSupported(1280, 720) -> 720
                    else -> 480
                }
                best = maxOf(best, if (isHardware(info)) height else minOf(height, 720))
            }
            if (best > 0) out.put(key, best)
        }
        return out
    }

    private fun isHardware(info: MediaCodecInfo): Boolean =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) info.isHardwareAccelerated
        else !info.name.lowercase().let { it.startsWith("omx.google.") || it.startsWith("c2.android.") || it.contains(".sw.") }

    /** HDR formats the display reports; Dolby Vision only if a Dolby Vision decoder exists too. */
    private fun hdrTypes(): JSONArray {
        val out = JSONArray()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return out
        @Suppress("DEPRECATION")
        val display = (context.getSystemService(Context.WINDOW_SERVICE) as WindowManager).defaultDisplay
        @Suppress("DEPRECATION")
        val types = display.hdrCapabilities?.supportedHdrTypes ?: IntArray(0)
        val dvDecoder = MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.any { i -> !i.isEncoder && i.supportedTypes.any { it.equals("video/dolby-vision", true) } }
        for (t in types) when (t) {
            android.view.Display.HdrCapabilities.HDR_TYPE_HDR10 -> out.put("hdr10")
            android.view.Display.HdrCapabilities.HDR_TYPE_HLG -> out.put("hlg")
            android.view.Display.HdrCapabilities.HDR_TYPE_HDR10_PLUS -> out.put("hdr10plus")
            android.view.Display.HdrCapabilities.HDR_TYPE_DOLBY_VISION -> if (dvDecoder) out.put("dv")
        }
        return out
    }

    private fun displaySupportsHdr(): Boolean {
        @Suppress("DEPRECATION")
        val display = (context.getSystemService(Context.WINDOW_SERVICE) as WindowManager).defaultDisplay
        @Suppress("DEPRECATION")
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.N &&
            (display.hdrCapabilities?.supportedHdrTypes?.isNotEmpty() == true)
    }

    /* ------------------------------------------------------------ control */

    fun load(request: LoadRequest) {
        unload()
        current = request
        loadedReported = false
        subtitle = null
        val p = obtainPlayer()
        p.volume = if (muted) 0f else volume
        surface.visibility = View.VISIBLE
        p.setMediaItem(mediaItem(request), (request.startPositionSec * 1000).toLong())
        p.playWhenReady = true
        p.prepare()
    }

    fun play() { player?.play() }
    fun pause() { player?.pause() }
    fun seek(seconds: Double) { player?.seekTo((seconds * 1000).toLong()) }

    fun setVolume(v: Float) {
        volume = v
        player?.volume = if (muted) 0f else v
    }

    fun setMuted(m: Boolean) {
        muted = m
        player?.volume = if (m) 0f else volume
    }

    /** External subtitle (WebVTT/SRT from an addon). Rebuilds the media item at the current position. */
    fun setSubtitle(url: String?, language: String) {
        val p = player ?: return
        val req = current ?: return
        subtitle = url?.let { it to language }
        val pos = p.currentPosition
        p.setMediaItem(mediaItem(req), pos)
        p.prepare()
    }

    /**
     * Media3's own language preference: the first source frame already uses the preferred
     * language when the stream has it (no audible switch). Only languages the stream contains
     * can be selected; otherwise Media3 keeps its default track.
     */
    fun setPreferredAudioLanguages(languages: List<String>) {
        audioLanguages = languages
        player?.let {
            it.trackSelectionParameters = it.trackSelectionParameters.buildUpon()
                .setPreferredAudioLanguages(*languages.toTypedArray())
                .build()
        }
    }

    /**
     * Subtitle size, distance from the bottom and look, applied live through SubtitleView
     * (the native renderer: works for embedded and external subtitles alike).
     * [bottomFraction] includes the TV safe area; [textFraction] is relative to the view height.
     */
    fun setSubtitleStyle(textFraction: Float, bottomFraction: Float, background: Boolean) {
        subtitleBottom = bottomFraction
        // LUMIO's look wins over styles embedded in the file (ASS/SSA, styled VTT): the viewer's
        // size, box and outline always apply. Position is handled per cue in placeCues().
        subtitles.setApplyEmbeddedStyles(false)
        subtitles.setApplyEmbeddedFontSizes(false)
        subtitles.setFractionalTextSize(textFraction)
        subtitles.setBottomPaddingFraction(0f)
        subtitles.setStyle(
            CaptionStyleCompat(
                Color.WHITE,
                if (background) Color.argb(191, 0, 0, 0) else Color.TRANSPARENT,
                Color.TRANSPARENT,
                if (background) CaptionStyleCompat.EDGE_TYPE_NONE else CaptionStyleCompat.EDGE_TYPE_OUTLINE,
                Color.BLACK,
                null,
            ),
        )
        subtitles.setCues(placeCues(lastCues)) // a subtitle on screen moves at once
    }

    /**
     * Puts bottom subtitles at LUMIO's distance from the bottom edge, whatever the file says.
     * SRT/VTT cues without a position and ASS/SSA/embedded cues placed at the very bottom are
     * all moved; cues deliberately placed higher (signs, top captions) keep their place.
     * Picture-based subtitles (PGS/VobSub) are lifted the same way.
     */
    private fun placeCues(cues: List<Cue>): List<Cue> {
        val lineAt = 1f - subtitleBottom
        return cues.map { cue ->
            if (cue.bitmap != null) {
                val h = if (cue.bitmapHeight != Cue.DIMEN_UNSET) cue.bitmapHeight else 0f
                val top = if (cue.line != Cue.DIMEN_UNSET && cue.lineType == Cue.LINE_TYPE_FRACTION) cue.line else 1f
                val bottom = if (cue.lineAnchor == Cue.ANCHOR_TYPE_END) top else top + h
                if (bottom > lineAt) cue.buildUpon().setLine(lineAt, Cue.LINE_TYPE_FRACTION).setLineAnchor(Cue.ANCHOR_TYPE_END).build() else cue
            } else if (isBottomCue(cue)) {
                cue.buildUpon().setLine(lineAt, Cue.LINE_TYPE_FRACTION).setLineAnchor(Cue.ANCHOR_TYPE_END).build()
            } else cue
        }
    }

    private fun isBottomCue(cue: Cue): Boolean = when {
        cue.line == Cue.DIMEN_UNSET -> true
        cue.lineType == Cue.LINE_TYPE_NUMBER -> cue.line < 0 // negative = counted from the bottom
        cue.lineType == Cue.LINE_TYPE_FRACTION -> {
            val bottom = if (cue.lineAnchor == Cue.ANCHOR_TYPE_START) cue.line + 0.08f else cue.line
            bottom > 0.80f
        }
        else -> true
    }

    fun selectAudioTrack(id: String) {
        val p = player ?: return
        val (g, t) = id.removePrefix("a").split(':').mapNotNull(String::toIntOrNull).takeIf { it.size == 2 } ?: return
        val group = p.currentTracks.groups.getOrNull(g)?.takeIf { it.type == C.TRACK_TYPE_AUDIO } ?: return
        if (t !in 0 until group.length) return
        p.trackSelectionParameters = p.trackSelectionParameters.buildUpon()
            .setOverrideForType(TrackSelectionOverride(group.mediaTrackGroup, t))
            .build()
    }

    /** Stops and clears the current source but keeps the player (and its decoders' setup) for the next one. */
    fun unload() {
        main.removeCallbacks(ticker)
        player?.let {
            it.stop()
            it.clearMediaItems()
            it.trackSelectionParameters = it.trackSelectionParameters.buildUpon().clearOverrides().build()
        }
        current = null
        lastCues = emptyList()
        subtitles.setCues(emptyList())
        surface.visibility = View.INVISIBLE
    }

    /** Frees the decoder and buffers while the app is in the background or memory is short. */
    fun trimMemory() {
        if (current == null) releasePlayer()
    }

    /** Activity destroyed: release everything. */
    fun release() {
        unload()
        releasePlayer()
    }

    private fun releasePlayer() {
        player?.let {
            it.removeListener(this)
            it.release()
        }
        player = null
    }

    private fun mediaItem(req: LoadRequest): MediaItem {
        val b = MediaItem.Builder().setUri(Uri.parse(req.url))
        if (req.hls) b.setMimeType(MimeTypes.APPLICATION_M3U8)
        subtitle?.let { (url, lang) ->
            val mime = if (url.substringBefore('?').endsWith(".srt", ignoreCase = true)) MimeTypes.APPLICATION_SUBRIP else MimeTypes.TEXT_VTT
            b.setSubtitleConfigurations(listOf(
                MediaItem.SubtitleConfiguration.Builder(Uri.parse(url))
                    .setMimeType(mime)
                    .setLanguage(lang)
                    .setSelectionFlags(C.SELECTION_FLAG_DEFAULT or C.SELECTION_FLAG_FORCED)
                    .build(),
            ))
        }
        return b.build()
    }

    /* ------------------------------------------------------------ Player.Listener */

    override fun onPlaybackStateChanged(state: Int) {
        val p = player ?: return
        val req = current ?: return
        if (state == Player.STATE_READY && !loadedReported) {
            loadedReported = true
            listener?.onLoaded(req.requestId, durationSec(p))
        }
        reportState()
    }

    override fun onIsPlayingChanged(isPlaying: Boolean) {
        main.removeCallbacks(ticker)
        if (isPlaying) main.post(ticker) else reportState()
    }

    override fun onPlayerError(error: PlaybackException) {
        val kind = errorKind(error)
        val message = error.errorCodeName // no URLs or headers: they may carry tokens
        val req = current
        if (req != null && !loadedReported) listener?.onLoadError(req.requestId, kind, message)
        else listener?.onError(kind, message, kind != "unsupported-format")
    }

    override fun onCues(cueGroup: CueGroup) {
        lastCues = cueGroup.cues
        subtitles.setCues(placeCues(cueGroup.cues))
    }

    override fun onTracksChanged(tracks: Tracks) = reportAudioTracks(tracks)

    /** Last audio format reported as playing; the ticker re-reports when it changes. */
    private var lastActiveAudio: String? = null

    /**
     * Audio tracks for the web layer: language, label, channels, declared role and default flag,
     * the *selected* track, and the *active* one — the format Media3 is really rendering
     * (player.audioFormat). The UI shows "active", so it can never claim a language that isn't
     * the one being heard.
     */
    private fun reportAudioTracks(tracks: Tracks) {
        val p = player
        val playingFormat = p?.audioFormat
        lastActiveAudio = playingFormat?.let { "${it.id}|${it.language}|${it.sampleMimeType}" }
        val list = JSONArray()
        tracks.groups.forEachIndexed { g, group ->
            if (group.type != C.TRACK_TYPE_AUDIO) return@forEachIndexed
            for (t in 0 until group.length) {
                val f = group.getTrackFormat(t)
                val o = JSONObject().put("id", "a$g:$t").put("selected", group.isTrackSelected(t))
                // Tracks this box can't decode are reported too (marked), so LUMIO knows the
                // film's main soundtrack exists but can't be played here — instead of quietly
                // ending up on the only playable one, which is often a commentary.
                if (!group.isTrackSupported(t)) o.put("supported", false)
                f.sampleMimeType?.let { o.put("codec", it) }
                f.language?.let { o.put("language", it) }
                f.label?.let { o.put("label", it) }
                if (f.channelCount > 0) o.put("channels", f.channelCount)
                o.put("role", roleOf(f.roleFlags))
                if (f.selectionFlags and C.SELECTION_FLAG_DEFAULT != 0) o.put("isDefault", true)
                if (playingFormat != null) o.put("active", group.isTrackSelected(t) && sameFormat(f, playingFormat))
                list.put(o)
            }
        }
        listener?.onAudioTracks(list)
    }

    private fun sameFormat(a: androidx.media3.common.Format, b: androidx.media3.common.Format): Boolean =
        (a.id != null && a.id == b.id) || (a.language == b.language && a.sampleMimeType == b.sampleMimeType && a.channelCount == b.channelCount)

    private fun roleOf(flags: Int): String = when {
        flags and C.ROLE_FLAG_COMMENTARY != 0 -> "commentary"
        flags and C.ROLE_FLAG_DESCRIBES_VIDEO != 0 -> "description"
        flags and (C.ROLE_FLAG_SUPPLEMENTARY or C.ROLE_FLAG_EMERGENCY or C.ROLE_FLAG_ENHANCED_DIALOG_INTELLIGIBILITY) != 0 -> "supplementary"
        flags and C.ROLE_FLAG_MAIN != 0 -> "main"
        else -> "unknown"
    }

    /** Called by the ticker: if the format being rendered changed, report the tracks again. */
    private fun checkActiveAudio() {
        val p = player ?: return
        val now = p.audioFormat?.let { "${it.id}|${it.language}|${it.sampleMimeType}" }
        if (now != lastActiveAudio) reportAudioTracks(p.currentTracks)
    }

    private fun reportState() {
        val p = player ?: return
        val status = when (p.playbackState) {
            Player.STATE_IDLE -> if (p.playerError != null) "error" else "idle"
            Player.STATE_BUFFERING -> if (loadedReported) "buffering" else "loading"
            Player.STATE_READY -> if (p.isPlaying) "playing" else if (p.playWhenReady) "buffering" else "paused"
            Player.STATE_ENDED -> "ended"
            else -> "idle"
        }
        listener?.onState(status, p.currentPosition / 1000.0, durationSec(p), p.bufferedPosition / 1000.0, volume, muted, bandwidthMeter.bitrateEstimate)
    }

    private fun durationSec(p: ExoPlayer): Double = if (p.duration == C.TIME_UNSET) 0.0 else p.duration / 1000.0

    companion object {
        /** Buffer sizes per device tier (ms): min, max, for playback, after rebuffer; plus a byte cap. */
        fun loadControlFor(tier: String): DefaultLoadControl {
            val b = DefaultLoadControl.Builder()
            when (tier) {
                "low" -> b.setBufferDurationsMs(15_000, 30_000, 2_000, 4_000).setTargetBufferBytes(32 * 1024 * 1024)
                "high" -> b.setBufferDurationsMs(30_000, 60_000, 2_500, 5_000)
                else -> b.setBufferDurationsMs(20_000, 45_000, 2_500, 5_000).setTargetBufferBytes(64 * 1024 * 1024)
            }
            return b.setPrioritizeTimeOverSizeThresholds(false).build()
        }

        /** Maps Media3 error codes to LUMIO's PlaybackErrorKind, which drives Smart Play fallback. */
        fun errorKind(e: PlaybackException): String = when (e.errorCode) {
            PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED,
            PlaybackException.ERROR_CODE_IO_UNSPECIFIED -> "network"
            PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT,
            PlaybackException.ERROR_CODE_TIMEOUT -> "timeout"
            PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS,
            PlaybackException.ERROR_CODE_IO_FILE_NOT_FOUND,
            PlaybackException.ERROR_CODE_IO_NO_PERMISSION,
            PlaybackException.ERROR_CODE_IO_INVALID_HTTP_CONTENT_TYPE -> "source-unavailable"
            PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED,
            PlaybackException.ERROR_CODE_PARSING_MANIFEST_UNSUPPORTED,
            PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED,
            PlaybackException.ERROR_CODE_DECODING_FORMAT_EXCEEDS_CAPABILITIES -> "unsupported-format"
            PlaybackException.ERROR_CODE_DECODER_INIT_FAILED,
            PlaybackException.ERROR_CODE_DECODER_QUERY_FAILED,
            PlaybackException.ERROR_CODE_DECODING_FAILED,
            PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED,
            PlaybackException.ERROR_CODE_PARSING_MANIFEST_MALFORMED -> "decode"
            else -> "unknown"
        }
    }
}
