import React from 'react';
import { View, Text, StyleSheet, requireNativeComponent } from 'react-native';
import { UNITY_ADS_CONFIG, isUnityAdsNativeAvailable } from '../services/admob';

interface AdBannerProps {
  placement?: 'bottom_dock' | 'inline';
}

const NativeUnityBanner = isUnityAdsNativeAvailable()
  ? requireNativeComponent<any>('UnityBannerView')
  : null;

export const AdBanner: React.FC<AdBannerProps> = ({ placement = 'inline' }) => {
  if (NativeUnityBanner) {
    return (
      <View style={[styles.nativeBannerWrap, placement === 'bottom_dock' && styles.bottomDock]}>
        <NativeUnityBanner style={styles.nativeBanner} />
      </View>
    );
  }

  return (
    <View style={[styles.container, placement === 'bottom_dock' && styles.bottomDock]}>
      <View style={styles.adPill}>
        <Text style={styles.adTag}>AD</Text>
        <Text style={styles.adTitle}>Unity Ads Banner</Text>
      </View>
      <Text style={styles.adUnit}>
        Game ID: {UNITY_ADS_CONFIG.GAME_ID} • {UNITY_ADS_CONFIG.BANNER_ID}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  nativeBannerWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 8,
    minHeight: 52,
  },
  nativeBanner: {
    width: 320,
    height: 50,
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
