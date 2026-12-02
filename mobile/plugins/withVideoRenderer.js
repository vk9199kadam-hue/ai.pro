const fs = require('fs');
const path = require('path');
const {
  withAppBuildGradle,
  withMainApplication,
  withAndroidManifest,
  withGradleProperties,
  withDangerousMod,
} = require('@expo/config-plugins');

const STARTIO_APP_ID = '211333652';

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

/**
 * Expo Config Plugin to wire Media3 GPU dependencies, VideoRendererPackage,
 * and Google AdMob App ID automatically during `expo prebuild` / `eas build`.
 */
module.exports = function withVideoRenderer(config) {
  // 0. Inject Google AdMob App ID & allow HTTP traffic to Oracle backend IP
  config = withAndroidManifest(config, (mod) => {
    const mainApp = mod.modResults.manifest.application?.[0];
    if (mainApp) {
      mainApp.$ = mainApp.$ || {};
      mainApp.$['android:usesCleartextTraffic'] = 'true';
      if (mainApp.$['android:extractNativeLibs']) {
        delete mainApp.$['android:extractNativeLibs'];
      }
      mainApp['meta-data'] = mainApp['meta-data'] || [];
      const existing = mainApp['meta-data'].find(
        (m) => m.$?.['android:name'] === 'com.startapp.sdk.APPLICATION_ID'
      );
      if (existing) {
        existing.$['android:value'] = STARTIO_APP_ID;
      } else {
        mainApp['meta-data'].push({
          $: {
            'android:name': 'com.startapp.sdk.APPLICATION_ID',
            'android:value': STARTIO_APP_ID,
          },
        });
      }
    }
    return mod;
  });
  // 0b. Ensure legacy jniLibs packaging (for youtubedl-android) and disable R8 stripping of native reflection
  config = withGradleProperties(config, (mod) => {
    const props = mod.modResults;
    const setProp = (key, value) => {
      const existing = props.find((p) => p.type === 'property' && p.key === key);
      if (existing) {
        existing.value = value;
      } else {
        props.push({ type: 'property', key, value });
      }
    };
    setProp('expo.useLegacyPackaging', 'true');
    setProp('android.enableMinifyInReleaseBuilds', 'false');
    return mod;
  });

  // 1. Add AndroidX Media3 + youtubedl-android dependencies & jniLibs legacy packaging
  config = withAppBuildGradle(config, (mod) => {
    let contents = mod.modResults.contents;
    if (!contents.includes('useLegacyPackaging')) {
      contents = contents.replace(
        /android\s*\{/,
        `android {\n    packagingOptions {\n        jniLibs {\n            useLegacyPackaging = true\n        }\n    }`
      );
    }
    if (!contents.includes('androidx.media3:media3-transformer')) {
      const media3Deps = `
    // AndroidX Media3 Hardware-Accelerated Video Pipeline (aligned with expo-video 1.9.1)
    implementation "androidx.media3:media3-transformer:1.9.1"
    implementation "androidx.media3:media3-effect:1.9.1"
    implementation "androidx.media3:media3-common:1.9.1"
    implementation "androidx.media3:media3-exoplayer:1.9.1"
    // On-device yt-dlp + FFmpeg (sideloaded APK extraction on user's own IP)
    implementation "io.github.junkfood02.youtubedl-android:library:0.18.1"
    implementation "io.github.junkfood02.youtubedl-android:ffmpeg:0.18.1"
    // Start.io (StartApp) Ads SDK (works on website-distributed APKs)
    implementation "com.startapp:inapp-sdk:5.5.2"
`;
      contents = contents.replace(
        /dependencies\s*\{/,
        `dependencies {${media3Deps}`
      );
    }
    mod.modResults.contents = contents;
    return mod;
  });

  // 2. Register VideoRendererPackage in MainApplication.kt / MainApplication.java
  config = withMainApplication(config, (mod) => {
    let contents = mod.modResults.contents;
    if (!contents.includes('VideoRendererPackage')) {
      // Kotlin MainApplication
      if (mod.modResults.language === 'kt') {
        contents = contents.replace(
          /packages\.add\(/,
          'packages.add(com.aipro.viralshorts.VideoRendererPackage())\n      packages.add('
        );
        if (!contents.includes('VideoRendererPackage()')) {
          contents = contents.replace(
            /PackageList\(this\)\.packages\.apply\s*\{/,
            'PackageList(this).packages.apply {\n              add(com.aipro.viralshorts.VideoRendererPackage())'
          );
        }
      } else {
        // Java MainApplication
        contents = contents.replace(
          /return packages;/,
          'packages.add(new com.aipro.viralshorts.VideoRendererPackage());\n      return packages;'
        );
      }
      mod.modResults.contents = contents;
    }
    return mod;
  });

  // 3. Copy custom Kotlin native modules into generated android/ project during prebuild
  config = withDangerousMod(config, [
    'android',
    async (mod) => {
      const srcDir = path.join(mod.modRequest.projectRoot, 'plugins', 'native-android');
      const destDir = path.join(
        mod.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'java',
        'com',
        'aipro',
        'viralshorts'
      );
      if (fs.existsSync(srcDir)) {
        copyDirRecursive(srcDir, destDir);
      }
      return mod;
    },
  ]);

  return config;
};

