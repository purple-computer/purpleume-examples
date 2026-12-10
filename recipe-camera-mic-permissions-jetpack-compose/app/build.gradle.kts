import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

// Where the app asks for tokens: -PtokenServer=... on the command line, or
// tokenServer=... in local.properties. The default is your computer as the
// Android emulator sees it (server/ listens on 3001).
val localProps = Properties().apply {
    rootProject.file("local.properties").takeIf { it.isFile }?.inputStream()?.use { load(it) }
}
val tokenServer = (findProperty("tokenServer") as String?)
    ?: localProps.getProperty("tokenServer")
    ?: "http://10.0.2.2:3001"

android {
    namespace = "com.example.cameramicpermissions"
    // The purpleUMe SDK is compiled against Android 16 QPR2 (API 36.1).
    compileSdk {
        version = release(36) {
            minorApiLevel = 1
        }
    }

    defaultConfig {
        applicationId = "com.example.cameramicpermissions"
        minSdk = 24
        targetSdk = 36
        versionCode = 1
        versionName = "1.0"
        buildConfigField("String", "TOKEN_SERVER", "\"$tokenServer\"")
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
    implementation(libs.lifecycle.runtime.compose)
    implementation(libs.lifecycle.viewmodel.compose)
    implementation(libs.coroutines.android)

    testImplementation(libs.junit)
    testImplementation(libs.coroutines.test)
    testImplementation(libs.json)
}
