pluginManagement {
    repositories {
        google {
            content {
                includeGroupByRegex("com\\.android.*")
                includeGroupByRegex("com\\.google.*")
                includeGroupByRegex("androidx.*")
            }
        }
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
        // The purpleUMe Android SDK (com.purpleume:rtc).
        // Only here: Gradle never asks the other repositories for com.purpleume.
        exclusiveContent {
            forRepository { maven { url = uri("https://purpleume.com/maven") } }
            filter { includeGroup("com.purpleume") }
        }
    }
}

rootProject.name = "recipe-camera-mic-permissions-jetpack-compose"
include(":app")
