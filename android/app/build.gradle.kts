plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

// Optional CI signing: ANDROID_KEYSTORE_PATH / ANDROID_KEYSTORE_PASSWORD / ANDROID_KEY_ALIAS / ANDROID_KEY_PASSWORD.
// When unset, AGP injected signing (-Pandroid.injected.signing.*) still works; otherwise release is unsigned.
val envKeystorePath: String? = System.getenv("ANDROID_KEYSTORE_PATH")
val envKeystorePassword: String? = System.getenv("ANDROID_KEYSTORE_PASSWORD")
val envKeyAlias: String? = System.getenv("ANDROID_KEY_ALIAS")
val envKeyPassword: String? = System.getenv("ANDROID_KEY_PASSWORD")
val hasEnvSigning = listOf(envKeystorePath, envKeystorePassword, envKeyAlias, envKeyPassword).all { !it.isNullOrBlank() }

// Optional version override (used by publish.yml for signed releases).
val defaultVersionName = "0.1.0"
val defaultVersionCode = 1
val appVersionName: String = System.getenv("ANDROID_VERSION_NAME")?.trim()?.takeIf { it.isNotEmpty() } ?: defaultVersionName
val appVersionCode: Int = System.getenv("ANDROID_VERSION_CODE")?.trim()?.takeIf { it.isNotEmpty() }?.let { raw ->
    val parsed = raw.toIntOrNull()
    require(parsed != null && parsed > 0) { "ANDROID_VERSION_CODE must be a positive integer, got '$raw'" }
    parsed
} ?: defaultVersionCode

android {
    namespace = "com.winlin926.dshcarry"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.winlin926.dshcarry"
        minSdk = 26
        targetSdk = 36
        versionCode = appVersionCode
        versionName = appVersionName
    }

    flavorDimensions += "engine"
    productFlavors {
        create("standard") {
            dimension = "engine"
            buildConfigField("String", "BROWSER_ENGINE", "\"webview\"")
            buildConfigField("long", "UPDATE_MAX_APK_BYTES", "67108864L")
            buildConfigField("String", "UPDATE_MANIFEST_ASSET", "\"android-update.json\"")
            buildConfigField("String", "UPDATE_MIRROR_URL", "\"https://cdn.jsdelivr.net/gh/winlin926/dsh-carry@main/android/update-latest.json\"")
        }
        create("gecko") {
            dimension = "engine"
            applicationIdSuffix = ".gecko"
            ndk {
                abiFilters += listOf("arm64-v8a")
            }
            buildConfigField("String", "BROWSER_ENGINE", "\"gecko\"")
            buildConfigField("long", "UPDATE_MAX_APK_BYTES", "167772160L")
            buildConfigField("String", "UPDATE_MANIFEST_ASSET", "\"android-update-gecko.json\"")
            buildConfigField("String", "UPDATE_MIRROR_URL", "\"https://cdn.jsdelivr.net/gh/winlin926/dsh-carry@main/android/update-gecko-latest.json\"")
        }
    }

    signingConfigs {
        if (hasEnvSigning) {
            create("release") {
                storeFile = file(envKeystorePath!!)
                storePassword = envKeystorePassword
                keyAlias = envKeyAlias
                keyPassword = envKeyPassword
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            if (hasEnvSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

androidComponents {
    onVariants(selector().withFlavor("engine" to "gecko")) { variant ->
        variant.packaging.jniLibs.useLegacyPackaging.set(true)
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.0")
    implementation("androidx.webkit:webkit:1.11.0")
    implementation("androidx.activity:activity-compose:1.8.0")
    implementation(platform("androidx.compose:compose-bom:2024.09.03"))
    implementation("androidx.compose.material3:material3")
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
    "geckoImplementation"("org.mozilla.geckoview:geckoview-arm64-v8a:150.0.20260511200624") {
        exclude(group = "com.google.android.gms", module = "play-services-fido")
    }
    testImplementation("junit:junit:4.13.2")
}
