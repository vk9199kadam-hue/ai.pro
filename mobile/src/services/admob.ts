import { NativeModules, Platform } from 'react-native';

/**
 * Start.io (StartApp) Monetization Configuration (ClipSnap AI)
 * Works directly on website-distributed APKs without requiring Play Store.
 */
export const STARTIO_CONFIG = {
  APP_ID: '211333652',
};

const { StartIoAdsModule } = NativeModules;

export function isStartIoNativeAvailable(): boolean {
  return Platform.OS === 'android' && !!StartIoAdsModule;
}

/**
 * Shows a real Start.io Interstitial Ad in APK builds (with safe fallback in Expo Go).
 */
export async function showInterstitialAd(): Promise<boolean> {
  if (!isStartIoNativeAvailable()) {
    return new Promise((resolve) => setTimeout(() => resolve(true), 1200));
  }
  try {
    await StartIoAdsModule.showInterstitial();
    return true;
  } catch {
    return true;
  }
}

/**
 * Shows a real Start.io Rewarded Video Ad in APK builds (+2 credits on completion).
 */
export async function showRewardedVideoAd(): Promise<boolean> {
  if (!isStartIoNativeAvailable()) {
    return new Promise((resolve) => setTimeout(() => resolve(true), 1500));
  }
  await StartIoAdsModule.showRewardedVideo();
  return true;
}
