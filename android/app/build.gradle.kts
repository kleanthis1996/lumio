plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "app.lumio.tv"
    compileSdk = 35

    defaultConfig {
        applicationId = "app.lumio.tv"
        // Initial target device: Xiaomi Mi Box S, Android 9 (API 28). 23+ for a usable WebView.
        minSdk = 23
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
        // Release-like build for Macrobenchmark (android/benchmark); debug-signed so it installs locally.
        create("benchmark") {
            initWith(getByName("release"))
            signingConfig = signingConfigs.getByName("debug")
            matchingFallbacks += listOf("release")
            isDebuggable = false
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    val media3 = "1.5.1"
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.media3:media3-exoplayer:$media3")
    implementation("androidx.media3:media3-exoplayer-hls:$media3")
    implementation("androidx.media3:media3-ui:$media3")
    // Frame timing of the whole window (WebView included), shown in Diagnostics. ~30 kB.
    implementation("androidx.metrics:metrics-performance:1.0.0-beta01")
    // Lets Android pre-compile the startup path from the baseline profile when present.
    implementation("androidx.profileinstaller:profileinstaller:1.4.1")
}

/**
 * Copies the LUMIO web build (../../dist, produced by `npm run build` in the repository root)
 * into the app's assets, served to the WebView by WebViewAssetLoader.
 */
val copyWebBundle by tasks.registering(Copy::class) {
    val dist = rootProject.file("../dist")
    from(dist)
    into(layout.projectDirectory.dir("src/main/assets/web"))
    doFirst {
        check(dist.resolve("index.html").exists()) { "Run `npm run build` in the repository root first (dist/index.html not found)." }
    }
}
tasks.named("preBuild") { dependsOn(copyWebBundle) }
