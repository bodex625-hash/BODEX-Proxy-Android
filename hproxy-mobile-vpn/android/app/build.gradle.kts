plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val bodexApiBaseUrl = providers.gradleProperty("bodexApiBaseUrl")
    .orElse("https://YOUR-WORKER.workers.dev").get()

android {
    namespace = "com.bodex.mobilevpn"
    compileSdk = 35
    ndkVersion = "27.2.12479018"

    defaultConfig {
        applicationId = "com.bodex.mobilevpn"
        minSdk = 29
        targetSdk = 35
        versionCode = 3
        versionName = "0.3.1"

        buildConfigField("String", "BODEX_API_BASE_URL", "\"$bodexApiBaseUrl\"")

        ndk {
            abiFilters += listOf("arm64-v8a", "armeabi-v7a")
        }
    }

    buildFeatures {
        buildConfig = true
    }

    externalNativeBuild {
        ndkBuild {
            path = file("src/main/jni/Android.mk")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions { jvmTarget = "17" }
}
