package app.lumio.tv

// NOT YET BUILT OR TESTED: written without an Android SDK. See android/README.md.

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.ComponentCallbacks2
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.KeyEvent
import android.view.SurfaceView
import android.view.WindowManager
import android.os.Build
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebChromeClient
import android.graphics.Bitmap
import androidx.metrics.performance.JankStats
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import app.lumio.tv.bridge.LumioBridge
import app.lumio.tv.launcher.DeviceCompatibilityManager
import app.lumio.tv.launcher.LauncherController
import app.lumio.tv.playback.Media3Player
import app.lumio.tv.voice.SpeechInput
import android.Manifest
import android.content.pm.PackageManager
import org.json.JSONObject

/**
 * Hosts the LUMIO web app (built from the repository root and copied into assets/web) in a
 * WebView, and gives it a native Media3 player through [LumioBridge] (protocol v1).
 *
 * Security notes (see docs/SECURITY.md):
 *  - The app is served from https://appassets.androidplatform.net via WebViewAssetLoader; file
 *    access is disabled, so pages cannot read the device's storage.
 *  - The page can never navigate away from that origin; external links open in another app.
 *  - The bridge only answers while the top frame is on the app origin.
 */
class MainActivity : Activity() {

    private lateinit var web: WebView
    private lateinit var player: Media3Player
    private lateinit var bridge: LumioBridge
    private var jankStats: JankStats? = null
    private lateinit var speech: SpeechInput
    private var pendingSpeechLanguage: String? = null
    private lateinit var launcher: LauncherController

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        if (!checkWebViewVersion()) return

        setContentView(R.layout.activity_main)
        web = findViewById(R.id.web)
        val surface = findViewById<SurfaceView>(R.id.video_surface)

        val profile = DeviceProfile.detect(this)
        player = Media3Player(this, surface, profile.tier)
        bridge = LumioBridge(web, player, profile)
        player.listener = bridge
        speech = SpeechInput(this) { state, text, error -> bridge.emitSpeech(state, text, error) }
        bridge.voice = object : LumioBridge.VoiceHost {
            override fun speechAvailable() = speech.available()
            override fun startSpeech(language: String) {
                // The microphone is asked for only when the user presses "Speak" the first time.
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                    pendingSpeechLanguage = language
                    requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), REQUEST_MIC)
                } else speech.start(language)
            }
            override fun stopSpeech() = speech.stop()
        }

        launcher = LauncherController(this)
        val compat = DeviceCompatibilityManager(this, launcher)
        bridge.launcher = object : LumioBridge.LauncherHost {
            override fun launcherStatus() = compat.report().toString()
            override fun setLauncherMode(enabled: Boolean) = launcher.setEnabled(enabled)
            override fun chooseDefaultHome() = launcher.chooseDefault()
            override fun openOtherHome() = launcher.openOtherHome()
            override fun openSettings(target: String) = launcher.openSettings(target)
            override fun restartApp() {
                startActivity(Intent(this@MainActivity, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK).putExtra(EXTRA_FRESH, true))
                finish()
            }
        }

        val assets = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        web.setBackgroundColor(Color.TRANSPARENT)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true // localStorage keeps library, settings and progress.
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = false
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = false
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                if (request.url.host == APP_HOST) assets.shouldInterceptRequest(request.url) else null

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url
                if (url.host == APP_HOST) return false
                // Sub-frames (the embedded trailer player) load inside their own frame only.
                if (!request.isForMainFrame) return false
                // Never navigate the app WebView elsewhere. User-initiated https links open outside.
                if (request.isForMainFrame && request.hasGesture() && url.scheme == "https") {
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, url)) }
                }
                return true
            }

            override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
                bridge.trusted = Uri.parse(url).host == APP_HOST
            }

            /** The WebView renderer was killed (usually low memory): restart cleanly instead of crashing. */
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                player.release()
                recreate()
                return true
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            // No default "play" placeholder over web videos (the intro film): a transparent poster.
            override fun getDefaultVideoPoster(): Bitmap = Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            // Keep the UI renderer alive while LUMIO is in the foreground.
            web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, true)
        }
        web.addJavascriptInterface(bridge, "LumioNative")
        // Counts slow frames of the whole window; read on demand by Diagnostics (no periodic bridge traffic).
        jankStats = JankStats.createAndTrack(window) { frame -> bridge.recordFrame(frame.isJank) }
        // "Restart LUMIO" (administrator menu) starts from a fresh page.
        if (savedInstanceState != null && !intent.getBooleanExtra(EXTRA_FRESH, false)) web.restoreState(savedInstanceState) else web.loadUrl(APP_URL)
        web.requestFocus()
    }

    /**
     * The remote's Back goes to the web app first; it returns false only on the Home root. There
     * LUMIO closes, except when it is the home screen (Launcher Mode): a home screen stays.
     */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (::web.isInitialized && event.keyCode == KeyEvent.KEYCODE_BACK) {
            if (event.action == KeyEvent.ACTION_UP) {
                web.evaluateJavascript("(window.__lumioHandleBack ? window.__lumioHandleBack() : false)") { result ->
                    if (result != "true" && !isHomeScreen()) finish()
                }
            }
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    /** True when Android started LUMIO as its home screen, or LUMIO is the default home screen. */
    private fun isHomeScreen(): Boolean =
        intent?.hasCategory(Intent.CATEGORY_HOME) == true || (::launcher.isInitialized && runCatching { launcher.isDefaultHome() }.getOrDefault(false))

    /** HOME pressed while LUMIO is the home screen (singleTask): back to LUMIO's own Home page. */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent.hasCategory(Intent.CATEGORY_HOME) && ::bridge.isInitialized) {
            bridge.emitAppEvent(JSONObject().put("type", "home"))
        }
    }

    /** Android memory pressure → free native resources and tell the page to trim its caches. */
    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (!::bridge.isInitialized) return
        val critical = level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL || level >= ComponentCallbacks2.TRIM_MEMORY_COMPLETE
        val moderate = level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW || level == ComponentCallbacks2.TRIM_MEMORY_MODERATE
        if (level >= ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN) player.trimMemory()
        if (critical || moderate) bridge.emitAppEvent(JSONObject().put("type", "memory").put("level", if (critical) "critical" else "moderate"))
    }

    override fun onPause() {
        super.onPause()
        jankStats?.isTrackingEnabled = false
        if (::player.isInitialized) player.pause()
        if (::speech.isInitialized) speech.stop()
        if (::web.isInitialized) web.onPause()
    }

    override fun onResume() {
        super.onResume()
        jankStats?.isTrackingEnabled = true
        if (::web.isInitialized) web.onResume()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (::web.isInitialized) web.saveState(outState)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != REQUEST_MIC) return
        val language = pendingSpeechLanguage ?: return
        pendingSpeechLanguage = null
        if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) speech.start(language)
        else {
            bridge.emitSpeech("error", null, "permission")
            bridge.emitSpeech("end", null, null)
        }
    }

    override fun onDestroy() {
        if (::speech.isInitialized) speech.stop()
        if (::player.isInitialized) player.release()
        if (::web.isInitialized) {
            web.removeJavascriptInterface("LumioNative")
            web.destroy()
        }
        super.onDestroy()
    }

    /** LUMIO's web build targets Chrome 88+. Older WebViews get a clear, localized message. */
    private fun checkWebViewVersion(): Boolean {
        val pkg = WebViewCompat.getCurrentWebViewPackage(this)
        val version = pkg?.versionName
        val major = version?.substringBefore('.')?.toIntOrNull()
        if (major != null && major >= MIN_WEBVIEW_MAJOR) return true
        val body = if (version == null) getString(R.string.webview_missing_body)
        else getString(R.string.webview_outdated_body, MIN_WEBVIEW_MAJOR, version)
        AlertDialog.Builder(this)
            .setTitle(R.string.webview_outdated_title)
            .setMessage(body)
            .setCancelable(false)
            .setPositiveButton(R.string.action_close) { _, _ -> finish() }
            .show()
        return false
    }

    companion object {
        const val APP_HOST = "appassets.androidplatform.net"
        const val APP_URL = "https://$APP_HOST/assets/web/index.html"
        const val MIN_WEBVIEW_MAJOR = 88
        const val REQUEST_MIC = 41
        const val EXTRA_FRESH = "app.lumio.tv.FRESH"
    }
}
