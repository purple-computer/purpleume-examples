import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

// The token server's address and the room the join screen starts with, from
// local.properties (tokenServer=..., room=...) or -PtokenServer=... on the
// command line. The Android emulator reaches your computer as 10.0.2.2.
val local = Properties().apply {
    val file = rootProject.file("local.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}
fun setting(name: String, default: String): String =
    (findProperty(name) as String?) ?: local.getProperty(name) ?: default

android {
    namespace = "com.purpleume.examples.reconnect"
    // 36.1: the purpleUMe SDK is compiled against it.
    compileSdk {
        version = release(36) {
            minorApiLevel = 1
        }
    }

    defaultConfig {
        applicationId = "com.purpleume.examples.reconnect"
        minSdk = 24
        targetSdk = 36
        versionCode = 1
        versionName = "1.0"
        buildConfigField("String", "TOKEN_SERVER", "\"${setting("tokenServer", "http://10.0.2.2:3001")}\"")
        buildConfigField("String", "DEFAULT_ROOM", "\"${setting("room", "reconnect-demo")}\"")
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation(libs.purpleume.rtc)
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.material3)
    implementation(libs.activity.compose)
    implementation(libs.lifecycle.viewmodel.compose)
    implementation(libs.lifecycle.runtime.compose)
    implementation(libs.core.ktx)

    testImplementation(libs.junit)
    testImplementation(libs.json)
}
