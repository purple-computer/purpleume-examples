import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

// The token server's address comes from local.properties (git-ignored):
//   tokenServer=https://your-token-server.example
// Without it, debug builds use the emulator's address of your computer.
val localProperties = Properties().apply {
    val file = rootProject.file("local.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}
val tokenServer: String = localProperties.getProperty("tokenServer") ?: "http://10.0.2.2:3001"

android {
    namespace = "com.purpleume.examples.moderationtiles"
    compileSdk {
        version = release(36) {
            // com.purpleume:rtc 0.1.0-beta.3 is compiled against 36.1.
            minorApiLevel = 1
        }
    }
    defaultConfig {
        applicationId = "com.purpleume.examples.moderationtiles"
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
    implementation(libs.lifecycle.viewmodel.compose)
    implementation(libs.lifecycle.runtime.compose)
    implementation(libs.coroutines.android)

    testImplementation(libs.junit)
    testImplementation(libs.coroutines.test)
    testImplementation(libs.org.json)
}
