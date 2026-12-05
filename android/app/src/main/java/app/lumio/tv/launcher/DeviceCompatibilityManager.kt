package app.lumio.tv.launcher

// NOT YET BUILT OR TESTED: written without an Android SDK. See android/README.md.

import android.app.Activity
import android.app.UiModeManager
import android.content.Context
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject

/**
 * What this device can do for Launcher Mode, measured on the device (capabilities, not model
 * names). The web layer (src/launcher/compatibility.ts) turns this report into a compatibility
 * profile and the advice it shows; the logic lives there so it is unit-tested once for every
 * manufacturer. Nothing here changes the device.
 */
class DeviceCompatibilityManager(private val activity: Activity, private val launcher: LauncherController) {

    fun report(): JSONObject {
        val pm = activity.packageManager
        val ui = activity.getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager
        val config = activity.resources.configuration
        val homes = JSONArray()
        val default = launcher.defaultHome()
        for (r in launcher.homeActivities()) {
            val info = r.activityInfo ?: continue
            val system = (info.applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_SYSTEM) != 0
            homes.put(
                JSONObject()
                    .put("package", info.packageName)
                    .put("label", runCatching { r.loadLabel(pm).toString() }.getOrDefault(info.packageName))
                    .put("system", system)
                    .put("self", info.packageName == activity.packageName)
                    .put("default", default != null && default.packageName == info.packageName),
            )
        }
        val settings = JSONObject()
        for ((k, v) in launcher.settingsAvailability()) settings.put(k, v)
        return JSONObject()
            .put("manufacturer", Build.MANUFACTURER.take(60))
            .put("brand", Build.BRAND.take(60))
            .put("model", Build.MODEL.take(60))
            .put("device", Build.DEVICE.take(60))
            .put("androidVersion", Build.VERSION.RELEASE.take(20))
            .put("sdk", Build.VERSION.SDK_INT)
            .put("leanback", pm.hasSystemFeature(PackageManager.FEATURE_LEANBACK))
            .put("television", ui?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION)
            .put("touchscreen", pm.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN))
            .put("microphone", pm.hasSystemFeature(PackageManager.FEATURE_MICROPHONE))
            .put("dpad", config.navigation == Configuration.NAVIGATION_DPAD)
            .put("launcherEnabled", launcher.isEnabled())
            .put("isDefaultHome", launcher.isDefaultHome())
            .put("homes", homes)
            .put("settings", settings)
    }
}
