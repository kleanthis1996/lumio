# Methods called from JavaScript must keep their names.
-keepclassmembers class app.lumio.tv.bridge.LumioBridge {
    @android.webkit.JavascriptInterface <methods>;
}
