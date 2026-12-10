import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

// The token server's address: `-PtokenServer=...` on the command line, or
// a line in local.properties (git-ignored):
//   tokenServer=https://your-server.example.com
// Without it: the server in server/ on your computer, as the emulator sees it.
val localProperties = Properties().apply {
    val file = rootProject.file("local.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}
val tokenServer = providers.gradleProperty("tokenServer").orNull
    ?: localProperties.getProperty("tokenServer")
    ?: "http://10.0.2.2:3001"

android {
    namespace = "com.example.composecall"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.example.composecall"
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
    implementation(libs.compose.foundation)
    implementation(libs.compose.material3)
    implementation(libs.activity.compose)
    implementation(libs.lifecycle.viewmodel.compose)
    implementation(libs.lifecycle.runtime.compose)

    testImplementation(libs.junit)
    testImplementation(libs.org.json)
}
