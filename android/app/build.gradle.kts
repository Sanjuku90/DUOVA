plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

import java.io.File

val repoRoot = rootProject.projectDir.parentFile
val generatedDuovaAssetsDir = layout.buildDirectory.dir("generated/duovaAssets")

val syncDuovaAssets by tasks.registering(Sync::class) {
    into(generatedDuovaAssetsDir.map { it.dir("duova") })
    from(repoRoot) {
        include("index.html", "ludo.html", "pool.html")
    }
    from(File(repoRoot, "public")) {
        into("public")
        exclude("assets/aistudio/**")
        exclude("google-services*.json")
    }
}

android {
    namespace = "com.duova.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.duova.app"
        minSdk = 26
        targetSdk = 35
        versionCode = 3
        versionName = "1.1.1"

        buildConfigField("String", "DEFAULT_SERVER_URL", "\"https://duova-zeta.vercel.app\"")
    }

    sourceSets {
        getByName("main") {
            assets.srcDirs("src/main/assets", generatedDuovaAssetsDir)
        }
    }

    val keystoreFile = file("release.jks")
    val hasReleaseKeystore = keystoreFile.exists() &&
        !System.getenv("KEYSTORE_PASSWORD").isNullOrBlank() &&
        !System.getenv("KEY_ALIAS").isNullOrBlank() &&
        !System.getenv("KEY_PASSWORD").isNullOrBlank()

    signingConfigs {
        if (hasReleaseKeystore) {
            create("release") {
                storeFile = keystoreFile
                storePassword = System.getenv("KEYSTORE_PASSWORD")
                keyAlias = System.getenv("KEY_ALIAS")
                keyPassword = System.getenv("KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            signingConfig = if (hasReleaseKeystore) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        buildConfig = true
        compose = true
    }
}

tasks.named("preBuild").configure {
    dependsOn(syncDuovaAssets)
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.fragment:fragment-ktx:1.8.5")
    implementation("androidx.webkit:webkit:1.12.1")

    implementation(platform("androidx.compose:compose-bom:2024.10.01"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-core")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.compose.runtime:runtime")

    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("androidx.work:work-runtime-ktx:2.10.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    implementation(platform("com.google.firebase:firebase-bom:33.7.0"))
    implementation("com.google.firebase:firebase-messaging-ktx")
}

if (file("google-services.json").exists()) {
    apply(plugin = "com.google.gms.google-services")
}
