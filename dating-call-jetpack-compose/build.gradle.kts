// Versions live in gradle/libs.versions.toml, each one exact.
plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.kotlin.compose) apply false
}
