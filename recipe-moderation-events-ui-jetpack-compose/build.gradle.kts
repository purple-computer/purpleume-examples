// Versions are pinned in gradle/libs.versions.toml.
// AGP 9 compiles Kotlin by itself, so only the Compose compiler plugin is added.
plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.kotlin.compose) apply false
}
