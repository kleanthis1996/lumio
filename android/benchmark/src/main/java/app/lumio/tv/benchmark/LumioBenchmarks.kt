package app.lumio.tv.benchmark

// NOT YET BUILT OR RUN: written without an Android SDK. See docs/PERFORMANCE.md.

import androidx.benchmark.macro.CompilationMode
import androidx.benchmark.macro.FrameTimingMetric
import androidx.benchmark.macro.MemoryUsageMetric
import androidx.benchmark.macro.StartupMode
import androidx.benchmark.macro.StartupTimingMetric
import androidx.benchmark.macro.junit4.MacrobenchmarkRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

private const val PACKAGE = "app.lumio.tv"

/**
 * Run on each device of the test matrix (docs/PERFORMANCE.md). Results land in
 * benchmark/build/outputs/connected_android_test_additional_output/ with Perfetto traces.
 * Onboarding must be completed once on the device before running.
 */
@RunWith(AndroidJUnit4::class)
class LumioBenchmarks {
    @get:Rule
    val rule = MacrobenchmarkRule()

    private fun startup(mode: StartupMode) = rule.measureRepeated(
        packageName = PACKAGE,
        metrics = listOf(StartupTimingMetric(), FrameTimingMetric()),
        compilationMode = CompilationMode.Partial(),
        startupMode = mode,
        iterations = 8,
    ) {
        pressHome()
        startActivityAndWait()
        // "Usable": the WebView has content (the app marks lumio:first-usable inside the page too).
        device.wait(Until.hasObject(By.clazz("android.webkit.WebView")), 10_000)
    }

    @Test fun coldStartup() = startup(StartupMode.COLD)
    @Test fun warmStartup() = startup(StartupMode.WARM)
    @Test fun hotStartup() = startup(StartupMode.HOT)

    /** D-pad browsing on Home: 20× right along a row, then down through the rows. */
    @OptIn(androidx.benchmark.macro.ExperimentalMetricApi::class)
    @Test
    fun browseHome() = rule.measureRepeated(
        packageName = PACKAGE,
        metrics = listOf(FrameTimingMetric(), MemoryUsageMetric(MemoryUsageMetric.Mode.Max)),
        compilationMode = CompilationMode.Partial(),
        startupMode = StartupMode.WARM,
        iterations = 5,
        setupBlock = {
            pressHome()
            startActivityAndWait()
            Thread.sleep(3_000)
            device.pressDPadDown()
        },
    ) {
        repeat(20) { device.pressDPadRight(); Thread.sleep(120) }
        repeat(8) { device.pressDPadDown(); Thread.sleep(300) }
    }
}
