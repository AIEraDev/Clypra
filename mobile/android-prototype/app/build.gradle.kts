plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "com.clypra.mobile.prototype"
    compileSdk = 34

    defaultConfig {
        val sharedVersionFile = rootProject.file("../VERSION")
        val sharedVersion = if (sharedVersionFile.exists()) {
            sharedVersionFile.readText().trim().removePrefix("v").ifEmpty { "0.1.0" }
        } else {
            "0.1.0"
        }
        applicationId = "com.clypra.mobile.prototype"
        minSdk = 24
        targetSdk = 34
        versionCode = 1
        versionName = sharedVersion
    }

    buildTypes {
        release {
            isMinifyEnabled = false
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
    val composeBom = platform("androidx.compose:compose-bom:2025.02.00")
    implementation(composeBom)
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.compose.animation:animation")
}
