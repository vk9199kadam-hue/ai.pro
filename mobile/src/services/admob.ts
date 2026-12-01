/**
 * Google AdMob Monetization Configuration
 * Official Google Test Ad Unit IDs for Android
 * (Replace with production IDs before Play Store release)
 */

export const ADMOB_CONFIG = {
  // Production Google AdMob Android Ad Units (ClipSnap AI)
  BANNER_ID: 'ca-app-pub-7031012358166957/1775689350',
  INTERSTITIAL_ID: 'ca-app-pub-7031012358166957/8785444129',
  REWARDED_VIDEO_ID: 'ca-app-pub-7031012358166957/6159280780',
  
  // App ID from AdMob Console
  APP_ID: 'ca-app-pub-7031012358166957~5588435145',
};

/**
 * Simulates or triggers Google AdMob Interstitial Ad
 * Displayed while on-device Media3 rendering takes place.
 */
export async function showInterstitialAd(): Promise<boolean> {
  return new Promise((resolve) => {
    // In production, invoke MobileAds.showInterstitial()
    setTimeout(() => {
      resolve(true);
    }, 1500);
  });
}

/**
 * Simulates or triggers Google AdMob Rewarded Video
 * User watches 30s ad to unlock +1 free credit.
 */
export async function showRewardedVideoAd(): Promise<boolean> {
  return new Promise((resolve) => {
    // In production, invoke MobileAds.showRewarded()
    setTimeout(() => {
      resolve(true);
    }, 2000);
  });
}

