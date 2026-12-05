package app.lumio.tv.launcher

// NOT YET BUILT OR TESTED: written without an Android SDK. See android/README.md.

import android.app.Activity
import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ResolveInfo
import android.provider.Settings
import android.util.Log

/**
 * LUMIO Launcher Mode (docs/LUMIO_LAUNCHER_MODE.md), with Android's supported mechanisms only:
 *  - the `.LauncherHome` activity-alias (HOME + DEFAULT) is enabled or disabled for this app;
 *  - choosing the default home screen is always the user's action (Android's Home settings or its
 *    "Use LUMIO as Home" chooser); LUMIO never changes it silently and cannot without that;
 *  - the other home screens are found with PackageManager, never by hard-coded package names;
 *  - nothing is ever disabled or removed: Android's own launcher always stays installed.
 * Every call is wrapped so a missing screen on some device shows a message instead of crashing.
 */
class LauncherController(private val activity: Activity) {

    private val pm: PackageManager = activity.packageManager
    private val alias = ComponentName(activity, ALIAS)

    /** LUMIO is offered as a home screen (Launcher Mode on). */
    fun isEnabled(): Boolean = pm.getComponentEnabledSetting(alias) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED

    /** Turns Launcher Mode on or off. Off: LUMIO is no longer a home screen; Android's comes back. */
    fun setEnabled(enabled: Boolean): Boolean = runCatching {
        pm.setComponentEnabledSetting(
            alias,
            if (enabled) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
            PackageManager.DONT_KILL_APP,
        )
        Log.i(TAG, "Launcher Mode ${if (enabled) "on" else "off"}")
        true
    }.getOrElse { Log.w(TAG, "Launcher Mode change failed", it); false }

    /** Every home screen installed, this one included (via PackageManager, any manufacturer). */
    fun homeActivities(): List<ResolveInfo> = runCatching {
        @Suppress("DEPRECATION")
        pm.queryIntentActivities(homeIntent(), 0)
    }.getOrDefault(emptyList())

    /** The home screen Android opens for HOME right now (null: none set, Android will ask). */
    fun defaultHome(): ComponentName? = runCatching {
        @Suppress("DEPRECATION")
        val r = pm.resolveActivity(homeIntent(), PackageManager.MATCH_DEFAULT_ONLY)?.activityInfo ?: return null
        // "android/ResolverActivity" means "no default yet": Android will show its chooser.
        if (r.packageName == "android") null else ComponentName(r.packageName, r.name)
    }.getOrNull()

    fun isDefaultHome(): Boolean = defaultHome()?.packageName == activity.packageName

    /**
     * Lets the user make LUMIO the default home screen: Android's Home settings where the device
     * has them, otherwise HOME itself, which makes Android ask "Use LUMIO as Home: Always / Just once"
     * when no default is set. Returns which way was opened, or "none".
     */
    fun chooseDefault(): String {
        if (!isEnabled()) setEnabled(true)
        if (start(Intent(Settings.ACTION_HOME_SETTINGS))) return "home-settings"
        if (start(homeIntent().addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))) return "chooser"
        return "none"
    }

    /** Opens another home screen (the device's own launcher), found dynamically. */
    fun openOtherHome(): Boolean {
        val other = homeActivities().map { it.activityInfo }.firstOrNull { it.packageName != activity.packageName && it.packageName != "android" } ?: return false
        return start(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME).setComponent(ComponentName(other.packageName, other.name)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    /** Android Settings screens, by standard intents; false (and a message in LUMIO) if missing. */
    fun openSettings(target: String): Boolean {
        val actions = when (target) {
            "settings" -> listOf(Settings.ACTION_SETTINGS)
            "wifi" -> listOf(Settings.ACTION_WIFI_SETTINGS, Settings.ACTION_WIRELESS_SETTINGS, Settings.ACTION_SETTINGS)
            "bluetooth" -> listOf(Settings.ACTION_BLUETOOTH_SETTINGS, Settings.ACTION_SETTINGS)
            "apps" -> listOf(Settings.ACTION_APPLICATION_SETTINGS, Settings.ACTION_MANAGE_APPLICATIONS_SETTINGS, Settings.ACTION_SETTINGS)
            "storage" -> listOf(Settings.ACTION_INTERNAL_STORAGE_SETTINGS, Settings.ACTION_SETTINGS)
            "network" -> listOf(Settings.ACTION_WIRELESS_SETTINGS, Settings.ACTION_WIFI_SETTINGS, Settings.ACTION_SETTINGS)
            "about" -> listOf(Settings.ACTION_DEVICE_INFO_SETTINGS, Settings.ACTION_SETTINGS)
            "this-app" -> return start(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.fromParts("package", activity.packageName, null)))
            else -> return false
        }
        return actions.any { start(Intent(it)) }
    }

    /** Which Settings screens this device has (shown in the administrator menu). */
    fun settingsAvailability(): Map<String, Boolean> = mapOf(
        "settings" to resolves(Settings.ACTION_SETTINGS),
        "wifi" to (resolves(Settings.ACTION_WIFI_SETTINGS) || resolves(Settings.ACTION_WIRELESS_SETTINGS)),
        "bluetooth" to resolves(Settings.ACTION_BLUETOOTH_SETTINGS),
        "apps" to (resolves(Settings.ACTION_APPLICATION_SETTINGS) || resolves(Settings.ACTION_MANAGE_APPLICATIONS_SETTINGS)),
        "storage" to resolves(Settings.ACTION_INTERNAL_STORAGE_SETTINGS),
        "network" to (resolves(Settings.ACTION_WIRELESS_SETTINGS) || resolves(Settings.ACTION_WIFI_SETTINGS)),
        "about" to resolves(Settings.ACTION_DEVICE_INFO_SETTINGS),
        "home-settings" to resolves(Settings.ACTION_HOME_SETTINGS),
    )

    private fun resolves(action: String): Boolean = runCatching {
        @Suppress("DEPRECATION")
        pm.resolveActivity(Intent(action), PackageManager.MATCH_DEFAULT_ONLY) != null
    }.getOrDefault(false)

    private fun start(intent: Intent): Boolean = runCatching {
        @Suppress("DEPRECATION")
        if (pm.resolveActivity(intent, 0) == null) return false
        activity.startActivity(intent)
        true
    }.getOrElse { Log.w(TAG, "Could not open ${intent.action}", it); false }

    companion object {
        private const val TAG = "LumioLauncher"
        const val ALIAS = "app.lumio.tv.LauncherHome"

        fun homeIntent(): Intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
    }
}
