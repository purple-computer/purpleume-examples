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
        maven {
            url = uri("https://purpleume.com/maven")
            content { includeGroup("com.purpleume") }
        }
    }
}

rootProject.name = "dating-call-jetpack-compose"
include(":app")
