import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { ADMOB_CONFIG, isAdMobNativeAvailable, ensureAdsInitialized } from '../services/admob';

interface AdBannerProps {
  placement?: 'bottom_dock' | 'inline';
}

export const AdBanner: React.FC<AdBannerProps> = ({ placement = 'inline' }) => {
  const [adFailed, setAdFailed] = useState(false);
  const [sdkReady, setSdkReady] = useState(false);

  useEffect(() => {
    let mounted = true;
    if (isAdMobNativeAvailable()) {
      ensureAdsInitialized()
        .then((sdk) => {
          if (mounted && sdk) setSdkReady(true);
        })
        .catch(() => {
          if (mounted) setAdFailed(true);
        });
    }
    return () => {
      mounted = false;
    };
  }, []);

  if (sdkReady && isAdMobNativeAvailable() && !adFailed) {
    try {
      const { BannerAd, BannerAdSize } = require('react-native-google-mobile-ads');
      return (
        <View style={[styles.nativeBannerWrap, placement === 'bottom_dock' && styles.bottomDock]}>
          <BannerAd
            unitId={ADMOB_CONFIG.BANNER_ID}
            size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
            onAdFailedToLoad={() => setAdFailed(true)}
          />
        </View>
      );
    } catch {
      // Fallback to placeholder below
    }
  }

  return (
    <View style={[styles.container, placement === 'bottom_dock' && styles.bottomDock]}>
      <View style={styles.adPill}>
        <Text style={styles.adTag}>AD</Text>
        <Text style={styles.adTitle}>Google AdMob Banner</Text>
      </View>
      <Text style={styles.adUnit}>Unit: {ADMOB_CONFIG.BANNER_ID.slice(0, 28)}...</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  nativeBannerWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 8,
  },
  container: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E9F0',
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 16,
    alignItems: 'center',
    marginVertical: 8,
  },
  bottomDock: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    borderRadius: 0,
    marginVertical: 0,
    borderTopWidth: 1,
    borderTopColor: '#E5E9F0',
    backgroundColor: '#FFFFFF',
  },
  adPill: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 3,
  },
  adTag: {
    backgroundColor: '#F5E24B',
    color: '#14171F',
    fontSize: 9,
    fontWeight: '900',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    marginRight: 6,
  },
  adTitle: {
    color: '#14171F',
    fontSize: 12,
    fontWeight: '700',
  },
  adUnit: {
    color: '#8D95A5',
    fontSize: 10,
  },
});
