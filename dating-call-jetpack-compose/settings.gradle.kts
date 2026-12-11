pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
        // The purpleUMe Android SDK (com.purpleume:rtc). Its own dependencies
        // come from the two repositories above.
        // Only here: Gradle never asks the other repositories for com.purpleume.
        exclusiveContent {
            forRepository { maven { url = uri("https://purpleume.com/maven") } }
            filter { includeGroup("com.purpleume") }
        }
    }
}

rootProject.name = "dating-call-jetpack-compose"
include(":app")
