export type AndroidPackageGroup =
  | 'voice'
  | 'ui'
  | 'tools'
  | 'data'
  | 'service'
  | 'config';

export interface AndroidProjectFile {
  path: string;
  fileName: string;
  packageGroup: AndroidPackageGroup;
  language: 'kotlin' | 'gradle' | 'xml' | 'toml' | 'properties' | 'gitignore' | 'markdown';
  summary: string;
  code: string;
}

export const GRADLE_AND_CONFIG_FILES: AndroidProjectFile[] = [
  {
    path: '.gitignore',
    fileName: '.gitignore',
    packageGroup: 'config',
    language: 'gitignore',
    summary: 'Ignores local.properties so the Gemini API key is never committed to version control.',
    code: `# Gradle & Android build outputs
.gradle/
build/
app/build/
captures/
.cxx/

# Local secrets & machine-specific SDK paths (NEVER commit local.properties)
local.properties
*.keystore
*.jks

# IDE files
.idea/
*.iml
.DS_Store
`,
  },
  {
    path: 'local.properties.example',
    fileName: 'local.properties.example',
    packageGroup: 'config',
    language: 'properties',
    summary: 'Template for local.properties — copy to local.properties and add your Gemini API key locally.',
    code: `# Copy this file to local.properties (which is gitignored) and fill in your key.
# Android Studio automatically populates sdk.dir on open.
sdk.dir=/Users/you/Library/Android/sdk
GEMINI_API_KEY=your_gemini_api_key_here
`,
  },
  {
    path: 'settings.gradle.kts',
    fileName: 'settings.gradle.kts',
    packageGroup: 'config',
    language: 'gradle',
    summary: 'Root Gradle settings declaring repositories and the :app module.',
    code: `pluginManagement {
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
    }
}

rootProject.name = "Aurelia"
include(":app")
`,
  },
  {
    path: 'gradle.properties',
    fileName: 'gradle.properties',
    packageGroup: 'config',
    language: 'properties',
    summary: 'Standard AndroidX and Kotlin Gradle build flags.',
    code: `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
kotlin.code.style=official
android.nonTransitiveRClass=true
`,
  },
  {
    path: 'build.gradle.kts',
    fileName: 'build.gradle.kts',
    packageGroup: 'config',
    language: 'gradle',
    summary: 'Root build script applying AGP, Kotlin Android, Compose compiler, and Serialization plugins.',
    code: `plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.kotlin.android) apply false
    alias(libs.plugins.kotlin.compose) apply false
    alias(libs.plugins.kotlin.serialization) apply false
}
`,
  },
  {
    path: 'gradle/libs.versions.toml',
    fileName: 'libs.versions.toml',
    packageGroup: 'config',
    language: 'toml',
    summary: 'Centralized Gradle version catalog for Jetpack Compose, Coroutines, OkHttp, and Kotlinx Serialization.',
    code: `[versions]
agp = "8.7.3"
kotlin = "2.1.0"
coreKtx = "1.15.0"
lifecycle = "2.8.7"
activityCompose = "1.10.0"
composeBom = "2025.01.00"
coroutines = "1.9.0"
okhttp = "4.12.0"
serializationJson = "1.7.3"

[libraries]
androidx-core-ktx = { group = "androidx.core", name = "core-ktx", version.ref = "coreKtx" }
androidx-lifecycle-runtime-ktx = { group = "androidx.lifecycle", name = "lifecycle-runtime-ktx", version.ref = "lifecycle" }
androidx-lifecycle-runtime-compose = { group = "androidx.lifecycle", name = "lifecycle-runtime-compose", version.ref = "lifecycle" }
androidx-lifecycle-viewmodel-compose = { group = "androidx.lifecycle", name = "lifecycle-viewmodel-compose", version.ref = "lifecycle" }
androidx-activity-compose = { group = "androidx.activity", name = "activity-compose", version.ref = "activityCompose" }

androidx-compose-bom = { group = "androidx.compose", name = "compose-bom", version.ref = "composeBom" }
androidx-compose-ui = { group = "androidx.compose.ui", name = "ui" }
androidx-compose-ui-graphics = { group = "androidx.compose.ui", name = "ui-graphics" }
androidx-compose-ui-tooling-preview = { group = "androidx.compose.ui", name = "ui-tooling-preview" }
androidx-compose-ui-tooling = { group = "androidx.compose.ui", name = "ui-tooling" }
androidx-compose-material3 = { group = "androidx.compose.material3", name = "material3" }
androidx-compose-material-icons = { group = "androidx.compose.material", name = "material-icons-extended" }

kotlinx-coroutines-android = { group = "org.jetbrains.kotlinx", name = "kotlinx-coroutines-android", version.ref = "coroutines" }
kotlinx-serialization-json = { group = "org.jetbrains.kotlinx", name = "kotlinx-serialization-json", version.ref = "serializationJson" }
okhttp = { group = "com.squareup.okhttp3", name = "okhttp", version.ref = "okhttp" }

[plugins]
android-application = { id = "com.android.application", version.ref = "agp" }
kotlin-android = { id = "org.jetbrains.kotlin.android", version.ref = "kotlin" }
kotlin-compose = { id = "org.jetbrains.kotlin.plugin.compose", version.ref = "kotlin" }
kotlin-serialization = { id = "org.jetbrains.kotlin.plugin.serialization", version.ref = "kotlin" }
`,
  },
  {
    path: 'app/build.gradle.kts',
    fileName: 'app/build.gradle.kts',
    packageGroup: 'config',
    language: 'gradle',
    summary: 'App module Gradle config reading GEMINI_API_KEY from local.properties into BuildConfig securely.',
    code: `import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

val localProps = Properties().apply {
    val file = rootProject.file("local.properties")
    if (file.exists()) {
        file.inputStream().use { load(it) }
    }
}

val geminiApiKey: String = (localProps.getProperty("GEMINI_API_KEY")
    ?: System.getenv("GEMINI_API_KEY")
    ?: "")
    .trim()
    .replace("\\\\", "\\\\\\\\")
    .replace("\\"", "\\\\\\"")

android {
    namespace = "com.aurelia.assistant"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.aurelia.assistant"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0"

        buildConfigField("String", "GEMINI_API_KEY", "\\"$geminiApiKey\\"")
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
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
        compose = true
        buildConfig = true
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.activity.compose)

    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.graphics)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.material.icons)

    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.okhttp)

    debugImplementation(libs.androidx.compose.ui.tooling)
}
`,
  },
  {
    path: 'app/src/main/AndroidManifest.xml',
    fileName: 'AndroidManifest.xml',
    packageGroup: 'config',
    language: 'xml',
    summary: 'Declares microphone, network, audio settings, and microphone foreground service permissions.',
    code: `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.RECORD_AUDIO" />
    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_MICROPHONE" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />

    <application
        android:name=".AureliaApplication"
        android:allowBackup="false"
        android:label="Aurelia"
        android:supportsRtl="true"
        android:theme="@android:style/Theme.Material.NoActionBar">

        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:launchMode="singleTop"
            android:windowSoftInputMode="adjustResize">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>

        <service
            android:name=".service.VoiceAssistantService"
            android:exported="false"
            android:foregroundServiceType="microphone" />
    </application>
</manifest>
`,
  },
];
