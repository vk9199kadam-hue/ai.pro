import { NativeModules, Platform } from 'react-native';
import Constants from 'expo-constants';

/**
 * Google AdMob Monetization Configuration (ClipSnap AI)
 */
export const ADMOB_CONFIG = {
  BANNER_ID: 'ca-app-pub-7031012358166957/1775689350',
  INTERSTITIAL_ID: 'ca-app-pub-7031012358166957/8785444129',
  REWARDED_VIDEO_ID: 'ca-app-pub-7031012358166957/6159280780',
  APP_ID: 'ca-app-pub-7031012358166957~5588435145',
};

let adsInitialized = false;

export function isAdMobNativeAvailable(): boolean {
  if (Platform.OS !== 'android') return false;
  // In Expo Go (storeClient), native AdMob module is not present
  if (Constants.executionEnvironment === 'storeClient') return false;
  if (NativeModules.RNGoogleMobileAdsModule) return true;
  // Support RN New Architecture (TurboModules) where NativeModules proxy may be lazy
  try {
    require('react-native-google-mobile-ads');
    return true;
  } catch {
    return false;
  }
}

function getMobileAdsSdk(): any | null {
  if (!isAdMobNativeAvailable()) return null;
  try {
    return require('react-native-google-mobile-ads');
  } catch {
    return null;
  }
}

export async function ensureAdsInitialized(): Promise<any | null> {
  const sdk = getMobileAdsSdk();
  if (!sdk) return null;
  if (!adsInitialized) {
    try {
      await sdk.default().initialize();
      adsInitialized = true;
    } catch (e) {
      console.warn('[AdMob] Init warning:', e);
    }
  }
  return sdk;
}

/**
 * Shows a real Google AdMob Interstitial Ad in APK builds (with safe timeout fallback
 * so export is never blocked if no ad inventory is available).
 */
export async function showInterstitialAd(): Promise<boolean> {
  const sdk = await ensureAdsInitialized();
  if (!sdk) {
    // Expo Go fallback
    return new Promise((resolve) => setTimeout(() => resolve(true), 1200));
  }

  const { InterstitialAd, AdEventType } = sdk;
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        resolve(true);
      }
    };

    const timeout = setTimeout(finish, 8000);
    try {
      const interstitial = InterstitialAd.createForAdRequest(ADMOB_CONFIG.INTERSTITIAL_ID);
      const unsubLoaded = interstitial.addAdEventListener(AdEventType.LOADED, () => {
        try {
          interstitial.show();
        } catch {
          finish();
        }
      });
      const unsubClosed = interstitial.addAdEventListener(AdEventType.CLOSED, () => {
        unsubLoaded();
        unsubClosed();
        unsubError();
        finish();
      });
      const unsubError = interstitial.addAdEventListener(AdEventType.ERROR, () => {
        unsubLoaded();
        unsubClosed();
        unsubError();
        finish();
      });
      interstitial.load();
    } catch {
      finish();
    }
  });
}

/**
 * Shows a real Google AdMob Rewarded Video Ad in APK builds (+2 credits on reward).
 */
export async function showRewardedVideoAd(): Promise<boolean> {
  const sdk = await ensureAdsInitialized();
  if (!sdk) {
    // Expo Go fallback
    return new Promise((resolve) => setTimeout(() => resolve(true), 1500));
  }

  const { RewardedAd, RewardedAdEventType, AdEventType } = sdk;
  return new Promise((resolve, reject) => {
    let earned = false;
    let settled = false;

    const cleanup = (unsubs: Array<() => void>, timer: ReturnType<typeof setTimeout>) => {
      clearTimeout(timer);
      unsubs.forEach((fn) => {
        try {
          fn();
        } catch {}
      });
    };

    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('Ad timed out. Please try again.'));
      }
    }, 15000);

    try {
      const rewarded = RewardedAd.createForAdRequest(ADMOB_CONFIG.REWARDED_VIDEO_ID);
      const unsubs: Array<() => void> = [];

      unsubs.push(
        rewarded.addAdEventListener(RewardedAdEventType.LOADED, () => {
          try {
            rewarded.show();
          } catch (err) {
            if (!settled) {
              settled = true;
              cleanup(unsubs, timeout);
              reject(err);
            }
          }
        })
      );
      unsubs.push(
        rewarded.addAdEventListener(RewardedAdEventType.EARNED_REWARD, () => {
          earned = true;
        })
      );
      unsubs.push(
        rewarded.addAdEventListener(AdEventType.CLOSED, () => {
          if (!settled) {
            settled = true;
            cleanup(unsubs, timeout);
            if (earned) resolve(true);
            else reject(new Error('Watch the full ad to earn +2 credits.'));
          }
        })
      );
      unsubs.push(
        rewarded.addAdEventListener(AdEventType.ERROR, (err: any) => {
          if (!settled) {
            settled = true;
            cleanup(unsubs, timeout);
            reject(err || new Error('Ad failed to load.'));
          }
        })
      );

      rewarded.load();
    } catch (err) {
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        reject(err);
      }
    }
  });
}
