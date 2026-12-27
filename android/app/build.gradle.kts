import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val keystorePropsFile = rootProject.file("keystore.properties")
val keystoreProps = Properties().apply {
    if (keystorePropsFile.exists()) {
        keystorePropsFile.inputStream().use { load(it) }
    }
}

fun signingProp(propKey: String, envKey: String): String {
    return (System.getenv(envKey)?.takeIf { it.isNotBlank() }
        ?: keystoreProps.getProperty(propKey)?.takeIf { it.isNotBlank() }
        ?: "")
}

val resolvedKeystorePath = signingProp("storeFile", "ANDROID_KEYSTORE_PATH")
val resolvedKeystoreFile = if (resolvedKeystorePath.isNotBlank()) rootProject.file(resolvedKeystorePath) else null
val hasReleaseKeystore = resolvedKeystoreFile != null && resolvedKeystoreFile.exists()

android {
    namespace = "app.sonora.android"
    compileSdk = 35

    defaultConfig {
        applicationId = "app.sonora.android"
        minSdk = 24
        targetSdk = 35
        versionCode = 10110
        versionName = "1.1.10"
    }

    buildFeatures {
        buildConfig = true
    }

    signingConfigs {
        create("release") {
            if (hasReleaseKeystore) {
                storeFile = resolvedKeystoreFile
                storePassword = signingProp("storePassword", "ANDROID_KEYSTORE_PASSWORD")
                keyAlias = signingProp("keyAlias", "ANDROID_KEY_ALIAS")
                keyPassword = signingProp("keyPassword", "ANDROID_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            signingConfig = if (hasReleaseKeystore) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        isCoreLibraryDesugaringEnabled = true
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    packaging {
        resources {
            excludes += setOf(
                "META-INF/DEPENDENCIES",
                "META-INF/LICENSE",
                "META-INF/LICENSE.txt",
                "META-INF/NOTICE",
                "META-INF/NOTICE.txt"
            )
        }
    }
}

val syncWebAssets by tasks.registering(Copy::class) {
    from(rootProject.projectDir.parentFile) {
        include("index.html", "manifest.webmanifest", "css/**", "js/**", "icons/**")
    }
    into(layout.projectDirectory.dir("src/main/assets/www"))
}

val syncLauncherIcon by tasks.registering(Copy::class) {
    from(rootProject.projectDir.parentFile.resolve("icons/icon-512.png"))
    into(layout.projectDirectory.dir("src/main/res/mipmap-xxxhdpi"))
    rename { "ic_launcher.png" }
}

tasks.named("preBuild") {
    dependsOn(syncWebAssets, syncLauncherIcon)
}

dependencies {
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs_nio:2.1.5")

    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.media:media:1.7.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.nanohttpd:nanohttpd:2.3.1")
    implementation("com.github.teamnewpipe:NewPipeExtractor:v0.27.1")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
