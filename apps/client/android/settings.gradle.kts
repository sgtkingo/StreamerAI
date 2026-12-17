// Gradle resolves build plugins before project dependencies. The release
// retry must change both repositories, including the plugin classpath.
pluginManagement {
    repositories {
        google()
        if (providers.gradleProperty("streamerCentralMirror").orNull == "true") {
            maven("https://maven-central.storage-download.googleapis.com/maven2/")
        }
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        if (providers.gradleProperty("streamerCentralMirror").orNull == "true") {
            maven("https://maven-central.storage-download.googleapis.com/maven2/")
        }
        mavenCentral()
    }
}
rootProject.name = "StreamerAIClient"
include(":app")
