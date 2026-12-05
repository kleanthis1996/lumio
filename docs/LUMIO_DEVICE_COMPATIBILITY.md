# LUMIO Launcher Mode: device compatibility

**No device has been tested with Launcher Mode yet.** The code was written without an Android SDK; it must be built and run on each device before any row below says "Supported". The administrator menu shows each device's own report (model, Android version, home screens, compatibility profile).

| Manufacturer | Device | Android | Launcher support | HOME button | Start-up | Administrator exit | Testing status | Known limitations |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Xiaomi | Mi Box S (MIBOX4) | 9 | Expected (standard HOME activity) | Expected after choosing LUMIO, or via ADB | Expected (Android starts the default home) | Settings → About → logo ×5 → PIN | **Not yet tested** (first target) | No "Home app" setting on Android TV 9; ADB may be needed |
| Xiaomi | Mi Box (MDZ-16-AB) | 8–9 | Expected | Unknown | Unknown | Same | Not tested | As above |
| NVIDIA | Shield TV | 9–11 | Expected | Unknown | Unknown | Same | Not tested | — |
| Google | Chromecast with Google TV, other Google TV | 10–14 | Possible | Reported to keep opening Google TV on some builds | Unknown | Same | Not tested | HOME may ignore third-party home apps |
| Homatics | Box R and others | 11–12 | Expected | Unknown | Unknown | Same | Not tested | — |
| Others | Certified Android TV | 9+ | Expected | Unknown | Unknown | Same | Not tested | Varies by manufacturer |
| Others | AOSP-based TV boxes | 7+ | Expected | Usually the Android chooser | Unknown | Same | Not tested | Settings screens may be missing (hidden in the menu) |

**How to test a device** (record the results in this table):
1. Fresh install, then upgrade with `adb install -r` from an older LUMIO: data kept.
2. Administrator menu: create the PIN, wrong PIN ×3 (wait appears), right PIN.
3. Turn Launcher Mode on; choose LUMIO; the menu says "On: LUMIO is this TV's home screen".
4. Restart the device: LUMIO appears. Press HOME from another app: LUMIO returns. Back on LUMIO's Home: LUMIO stays.
5. Open each Android Settings shortcut and return with HOME.
6. Go to Android TV Home; Restart LUMIO; turn Launcher Mode off; Android's launcher is back.
7. Force-stop LUMIO and restart the device: recovery works; Android's launcher still installed.
8. Play a film and a series episode (source choice, fallback, subtitles, audio language), including after returning from Android Settings.
