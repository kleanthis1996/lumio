# LUMIO Launcher Mode (Android TV)

LUMIO can become the home screen of an Android TV or Google TV device: the TV starts straight into LUMIO, and HOME on the remote brings LUMIO back. The device owner keeps protected access to Android Settings and Android's own home screen, and can switch everything back at any time.

> **Status:** implemented and tested in the web layer (unit and browser tests with a stand-in for the Android host). The Android code was written without an Android SDK and **has not yet been built or run on a device**. The first target is the Xiaomi Mi Box S (MIBOX4, Android 9). See [LUMIO_DEVICE_COMPATIBILITY.md](LUMIO_DEVICE_COMPATIBILITY.md).

Launcher Mode is **not kiosk mode**. A home-screen app cannot lock a device: the remote's Settings button (on remotes that have one), notifications, other apps and ADB keep working. A full kiosk needs Device Owner provisioning and Lock Task Mode, which LUMIO does not do.

## 1. Architecture

| Part | File | What it does |
| --- | --- | --- |
| Home-screen entry | `android/app/src/main/AndroidManifest.xml` (`.LauncherHome` activity-alias) | `MAIN` + `HOME` + `DEFAULT` for `MainActivity`. Disabled until Launcher Mode is turned on. |
| Launcher control | `android/…/launcher/LauncherController.kt` | Turns the alias on or off; finds home screens and Settings screens with `PackageManager`; opens them with standard intents; never changes the default home screen by itself. |
| Device report | `android/…/launcher/DeviceCompatibilityManager.kt` | Manufacturer, model, Android version, Leanback/TV mode, D-pad, microphone, home screens, which Settings screens exist. |
| Bridge | `android/…/bridge/LumioBridge.kt` | `launcherStatus`, `setLauncherMode`, `chooseDefaultHome`, `openOtherHome`, `openSystemSettings`, `restartApp` (only for the app's own page). |
| Host behaviour | `android/…/MainActivity.kt` | HOME while in LUMIO goes to LUMIO's Home page; Back on the Home page does not close LUMIO when it is the home screen; "Restart LUMIO". |
| Compatibility rules | `src/launcher/compatibility.ts` | Profile (Google TV, Android TV, Xiaomi, NVIDIA, generic) and the advice shown, from capabilities first. Unit-tested. |
| Administrator PIN | `src/launcher/adminPin.ts` | PBKDF2-SHA-256 (150 000 rounds, random salt), growing wait after wrong PINs, never permanent. Unit-tested. |
| Administrator screen | `src/features/admin/AdminScreen.tsx` | PIN setup and entry (remote number keys or the on-screen pad), Launcher Mode, Android Settings, other home screen, restart, change PIN. |

There is **no** `BOOT_COMPLETED` receiver and no background service. Android itself starts the default home screen when the device boots and after a crash. The standard Android TV launcher is never disabled or removed.

## 2. Supported Android versions

Android 6.0 (API 23) and later, the same as the LUMIO app. Choosing the home screen with ADB (`cmd package set-home-activity`) needs Android 7.0 (API 24) or later.

## 3. Device compatibility

See [LUMIO_DEVICE_COMPATIBILITY.md](LUMIO_DEVICE_COMPATIBILITY.md). No device is marked as supported until it has been tested.

## 4. How to turn Launcher Mode on

1. Open LUMIO → **Settings → About LUMIO**.
2. Move to the **LUMIO logo** and press **OK five times** (within about four seconds).
3. The first time, create the administrator PIN (below). Afterwards, enter it.
4. Under **LUMIO Launcher Mode**, choose **Use LUMIO as the home screen**.
5. Android then either opens its Home settings (choose LUMIO), or, when HOME is pressed, asks which app to use: choose **LUMIO** and **Always**.
6. The menu shows **On: LUMIO is this TV's home screen** when it worked.

If Android never asks (some devices always open their own launcher), use ADB (section 8).

**Modes:**
- **Developer mode** (Launcher Mode off): Android's home screen stays; LUMIO is an ordinary app.
- **LUMIO mode** (Launcher Mode on and chosen as default): LUMIO opens at start-up and on HOME.

## 5. Administrator PIN

- There is no default PIN. The first time you open the administrator menu, you choose one: 4 to 8 digits, entered twice.
- Type with the remote's number keys, or move over the on-screen pad and press OK.
- The PIN is never stored: only a salted PBKDF2-SHA-256 hash, in LUMIO's own storage. It is never logged.
- After 3 wrong PINs in a row there is a wait: 30 seconds, then 1, 2, 4 minutes, and never more than 5 minutes. The right PIN resets it. It never locks permanently.
- To change it: administrator menu → **Change PIN**.
- Forgotten PIN: clear LUMIO's data (Android Settings → Apps → LUMIO → Clear data, or `adb shell pm clear app.lumio.tv`). This also removes LUMIO's settings on that TV, and you will sign in again.

## 6. Android Settings

In the administrator menu: **Android Settings, Wi-Fi, Bluetooth, Apps, Storage, Network, Device information**, plus **Go to Android TV Home** and **Restart LUMIO**. Screens a device does not have are hidden, and if one fails to open LUMIO says so. HOME on the remote returns to LUMIO (when it is the home screen).

## 7. Restoring Android's own home screen

- **From LUMIO:** administrator menu → **Turn off (Developer mode)**. LUMIO stops being a home screen; Android's launcher is used again.
- **Just for now:** administrator menu → **Go to Android TV Home**.
- **Without LUMIO:** use ADB (section 9), or uninstall LUMIO.

## 8. ADB: installing and choosing the home screen

On the Mac, with the TV's network debugging on and the Mac on the same network:

```sh
adb connect <tv-ip>:5555
cd ~/Documents/lumio && npm run build && cd android && ./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk        # -r keeps LUMIO's data
```

Turn Launcher Mode on in LUMIO first (section 4). Then, if the TV never asks which home app to use:

```sh
adb shell cmd package set-home-activity app.lumio.tv/.LauncherHome
adb shell cmd package resolve-activity -a android.intent.action.MAIN -c android.intent.category.HOME   # shows the current home screen
```

**Updates:** install new builds with `adb install -r` from **the same Mac** (the same signing key). Data and Launcher Mode are kept. A build signed with a different key cannot update LUMIO; Android refuses it and the installed LUMIO keeps working. LUMIO never installs updates by itself.

## 9. ADB recovery

```sh
# Which home screens exist (package/activity):
adb shell cmd package query-activities -a android.intent.action.MAIN -c android.intent.category.HOME

# Make Android's own launcher the home screen again (use the name from the list above), e.g.:
adb shell cmd package set-home-activity com.google.android.tvlauncher/.MainActivity

# Take LUMIO off the home screens without opening it:
adb shell pm disable app.lumio.tv/app.lumio.tv.LauncherHome

# Forgotten administrator PIN (also clears LUMIO's settings on this TV):
adb shell pm clear app.lumio.tv

# Remove LUMIO entirely:
adb uninstall app.lumio.tv
```

## 10. Known limitations

- **Google TV** devices have been reported to open Google TV on HOME even when another home app is chosen. LUMIO still starts as an app; test HOME on each model.
- **Android TV 9 (e.g. Mi Box S)** has no "Home app" setting. Android may ask when HOME is pressed; if it never does, use ADB (section 8).
- Some remotes have a **Settings** or **Apps** button that opens Android screens directly. Launcher Mode cannot block it (that would need kiosk mode).
- Clearing LUMIO's data removes the PIN, by design, as the owner's recovery path.
- The release build has no signing key yet; preview builds are debug builds signed by the Mac that built them. Moving to a release key later requires uninstalling the debug build once (LUMIO's data on that TV is lost).
