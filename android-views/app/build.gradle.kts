import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    // Kotlin comes with AGP 9; no kotlin-android plugin.
}

// The address of the server in server/. The emulator reaches your computer as
// 10.0.2.2. For a phone or a deployed server, set server.url in
// local.properties or pass -PserverUrl=https://... to Gradle.
val localProperties = Properties().apply {
    val file = rootProject.file("local.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}
val serverUrl: String = (findProperty("serverUrl") as String?)
    ?: localProperties.getProperty("server.url")
    ?: "http://10.0.2.2:3001"

android {
    namespace = "com.purpleume.examples.views"
    // com.purpleume:rtc asks for 36.1 or later.
    compileSdk {
        version = release(36) {
            minorApiLevel = 1
        }
    }

    defaultConfig {
        applicationId = "com.purpleume.examples.views"
        minSdk = 24
        targetSdk = 36
        versionCode = 1
        versionName = "1.0"
        buildConfigField("String", "SERVER_URL", "\"$serverUrl\"")
    }
    buildFeatures {
        viewBinding = true
        buildConfig = true
    }
    buildTypes {
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation(libs.purpleume.rtc)
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.ktx)
    implementation(libs.androidx.appcompat)
    implementation(libs.material)
    implementation(libs.androidx.recyclerview)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.viewmodel.ktx)
    implementation(libs.kotlinx.coroutines.android)

    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.json)
}
