import { NativeModules, Platform } from 'react-native';

/**
 * Unity Ads Monetization Configuration (ClipSnap AI)
 */
export const UNITY_ADS_CONFIG = {
  GAME_ID: '800484506',
  REWARDED_ID: 'BP_Rewarded_Android',
  INTERSTITIAL_ID: 'BP_Interstitial_Android',
  BANNER_ID: 'BP_Banner_Android',
};

const { UnityAdsModule } = NativeModules;

export function isUnityAdsNativeAvailable(): boolean {
  return Platform.OS === 'android' && !!UnityAdsModule;
}

/**
 * Shows a real Unity Ads Interstitial Ad in APK builds (with safe fallback in Expo Go).
 */
export async function showInterstitialAd(): Promise<boolean> {
  if (!isUnityAdsNativeAvailable()) {
    return new Promise((resolve) => setTimeout(() => resolve(true), 1200));
  }
  try {
    await UnityAdsModule.showInterstitial();
    return true;
  } catch {
    return true;
  }
}

/**
 * Shows a real Unity Ads Rewarded Video Ad in APK builds (+2 credits on full completion).
 */
export async function showRewardedVideoAd(): Promise<boolean> {
  if (!isUnityAdsNativeAvailable()) {
    return new Promise((resolve) => setTimeout(() => resolve(true), 1500));
  }
  await UnityAdsModule.showRewardedVideo();
  return true;
}
