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

// Single source of truth for version: root package.json (with optional CI env overrides).
val rootPackageJson = rootProject.file("../package.json")
val defaultVersionName: String = run {
    val parsed = groovy.json.JsonSlurper().parse(rootPackageJson) as? Map<*, *>
    val version = (parsed?.get("version") as? String)?.trim()
    require(!version.isNullOrEmpty()) { "Missing version in ${rootPackageJson.path}" }
    version
}
val defaultVersionCode: Int = run {
    val match = Regex("""^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$""").matchEntire(defaultVersionName)
        ?: error("Invalid version '$defaultVersionName' in ${rootPackageJson.path}")
    val major = match.groupValues[1].toInt()
    val minor = match.groupValues[2].toInt()
    val patch = match.groupValues[3].toInt()
    require(minor in 0..99 && patch in 0..99) {
        "versionCode formula requires minor and patch <= 99, got '$defaultVersionName'"
    }
    val code = major * 10000 + minor * 100 + patch
    require(code > 0) { "Invalid Android versionCode $code for '$defaultVersionName'" }
    code
}
val appVersionName: String = System.getenv("ANDROID_VERSION_NAME")?.trim()?.takeIf { it.isNotEmpty() } ?: defaultVersionName
val appVersionCode: Int = System.getenv("ANDROID_VERSION_CODE")?.trim()?.takeIf { it.isNotEmpty() }?.let { raw ->
    val parsed = raw.toIntOrNull()
    require(parsed != null && parsed > 0) { "ANDROID_VERSION_CODE must be a positive integer, got '$raw'" }
    parsed
} ?: defaultVersionCode

val bridgeAssets = layout.buildDirectory.dir("generated/bridgeAssets")
val compileBridge by tasks.registering(Exec::class) {
    val script = rootProject.file("../scripts/build-bridge.mjs")
    val output = bridgeAssets.get().file("extensions/dsh-carry-bridge/content.js").asFile
    inputs.files(script, rootProject.file("bridge/content.ts"), rootProject.file("../src/shared/host-dom.ts"))
    outputs.file(output)
    commandLine("node", script.absolutePath, output.absolutePath)
}

tasks.named("preBuild") { dependsOn(compileBridge) }

android {
    sourceSets["main"].assets.srcDir(bridgeAssets)
    namespace = "com.winlin926.dshcarry"
    compileSdk = 36
    buildToolsVersion = providers.gradleProperty("carryBuildToolsVersion").get()

    defaultConfig {
        applicationId = "com.winlin926.dshcarry"
        minSdk = 26
        targetSdk = 36
        versionCode = appVersionCode
        versionName = appVersionName
        ndk {
            abiFilters += listOf("arm64-v8a")
        }
    }

    signingConfigs {
        if (hasEnvSigning) {
            create("release") {
                storeFile = file(envKeystorePath!!)
                storePassword = envKeystorePassword
                keyAlias = envKeyAlias
                keyPassword = envKeyPassword
                enableV1Signing = true
                enableV2Signing = true
                enableV3Signing = true
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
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
        jniLibs {
            useLegacyPackaging = true
        }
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

dependencies {
    implementation("androidx.core:core-ktx:1.13.0")
    implementation("androidx.activity:activity-compose:1.8.0")
    implementation(platform("androidx.compose:compose-bom:2024.09.03"))
    implementation("androidx.compose.material3:material3")
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
    implementation("org.mozilla.geckoview:geckoview-arm64-v8a:150.0.20260511200624") {
        exclude(group = "com.google.android.gms", module = "play-services-fido")
    }
    testImplementation("junit:junit:4.13.2")
    // Android provides JSONObject on-device. The local JVM stub cannot parse discovery documents.
    testImplementation("org.json:json:20250517")
}
