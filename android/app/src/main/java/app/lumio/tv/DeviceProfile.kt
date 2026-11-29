package app.lumio.tv

// NOT YET BUILT OR TESTED: written without an Android SDK. See android/README.md.

import android.app.ActivityManager
import android.content.Context
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.os.Build
import android.view.WindowManager
import org.json.JSONArray
import org.json.JSONObject

/**
 * What this particular TV can do, measured once at start-up. Sent to the web layer
 * (LumioNative.getDeviceProfile → src/performance/profile.ts) and used here to size the
 * player's buffers. Nothing is assumed from the model name.
 */
data class DeviceProfile(
    val totalRamMb: Long,
    val lowRamDevice: Boolean,
    val memoryClassMb: Int,
    val cpuCores: Int,
    val refreshRates: List<Float>,
    val maxHwDecodeHeight: Int,
    val sdkInt: Int,
    val model: String,
) {
    /** Same thresholds as classifyDevice() in src/performance/profile.ts. */
    val tier: String
        get() = when {
            lowRamDevice || totalRamMb <= 1536 || memoryClassMb <= 128 || cpuCores <= 2 -> "low"
            totalRamMb >= 4096 && cpuCores >= 6 && memoryClassMb >= 256 -> "high"
            else -> "mid"
        }

    fun toJson(): JSONObject = JSONObject()
        .put("totalRamMb", totalRamMb)
        .put("lowRamDevice", lowRamDevice)
        .put("memoryClassMb", memoryClassMb)
        .put("cpuCores", cpuCores)
        .put("refreshRates", JSONArray(refreshRates.map { it.toDouble() }))
        .put("maxHwDecodeHeight", maxHwDecodeHeight)
        .put("sdkInt", sdkInt)
        .put("model", model.take(60))

    companion object {
        fun detect(context: Context): DeviceProfile {
            val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
            val mem = ActivityManager.MemoryInfo().also(am::getMemoryInfo)
            @Suppress("DEPRECATION")
            val display = (context.getSystemService(Context.WINDOW_SERVICE) as WindowManager).defaultDisplay
            val rates = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                display.supportedModes.map { it.refreshRate }.distinct().sorted()
            } else {
                listOf(display.refreshRate)
            }
            return DeviceProfile(
                totalRamMb = mem.totalMem / (1024 * 1024),
                lowRamDevice = am.isLowRamDevice,
                memoryClassMb = am.memoryClass,
                cpuCores = Runtime.getRuntime().availableProcessors(),
                refreshRates = rates,
                maxHwDecodeHeight = maxHardwareDecodeHeight(),
                sdkInt = Build.VERSION.SDK_INT,
                model = "${Build.MANUFACTURER} ${Build.MODEL}",
            )
        }

        private fun isHardware(info: MediaCodecInfo): Boolean =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) info.isHardwareAccelerated
            else !info.name.startsWith("OMX.google.") && !info.name.startsWith("c2.android.")

        /** Tallest video any hardware video decoder accepts (e.g. 1080 or 2160). */
        private fun maxHardwareDecodeHeight(): Int = runCatching {
            MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos
                .filter { !it.isEncoder && isHardware(it) }
                .flatMap { info ->
                    info.supportedTypes.filter { it.startsWith("video/") }.mapNotNull { type ->
                        runCatching { info.getCapabilitiesForType(type).videoCapabilities?.supportedHeights?.upper }.getOrNull()
                    }
                }
                .maxOrNull() ?: 0
        }.getOrDefault(0)
    }
}
