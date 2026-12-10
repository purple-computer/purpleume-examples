import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

// The server's address: `-PserverUrl=...` on the command line, or a line in
// local.properties (git-ignored):
//   serverUrl=https://your-server.example.com
// Without it: the server in server/ on your computer, as the emulator sees it.
val localProperties = Properties().apply {
    val file = rootProject.file("local.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}
val serverUrl = providers.gradleProperty("serverUrl").orNull
    ?: localProperties.getProperty("serverUrl")
    ?: "http://10.0.2.2:3001"

android {
    namespace = "com.example.randomchat"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.example.randomchat"
        minSdk = 24
        targetSdk = 36
        versionCode = 1
        versionName = "1.0"
        buildConfigField("String", "SERVER_URL", "\"$serverUrl\"")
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
