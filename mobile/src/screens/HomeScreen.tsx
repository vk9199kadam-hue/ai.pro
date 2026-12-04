import React, { useState, useEffect } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator, Alert, ScrollView, Linking } from 'react-native';
import { analyzeYouTubeLink, getUserCredits, claimAdRewardCredit, getAppUpdates, AppUpdateItem } from '../services/api';
import {
  isOnDeviceYoutubeAvailable,
  extractTranscriptOnDevice,
  ensureClipDownloadedOnDevice,
} from '../services/youtubeDownloader';
import { ViralClip } from '../types';
import { AdBanner } from '../components/AdBanner';
import { showRewardedVideoAd } from '../services/admob';

interface HomeScreenProps {
  onClipsFound: (clips: ViralClip[], videoUrl: string) => void;
  userId: string;
  userName?: string;
  onLogout?: () => void;
}

const CLIP_COUNT_OPTIONS = [1, 2, 3, 4, 5] as const;

export const HomeScreen: React.FC<HomeScreenProps> = ({ onClipsFound, userId, userName, onLogout }) => {
  const [url, setUrl] = useState('');
  const [numClips, setNumClips] = useState<number>(3);
  const [loading, setLoading] = useState(false);
  const [credits, setCredits] = useState(5);
  const [appUpdates, setAppUpdates] = useState<AppUpdateItem[]>([]);

  useEffect(() => {
    getUserCredits(userId).then(setCredits).catch(() => setCredits(5));
    getAppUpdates().then(setAppUpdates).catch(() => setAppUpdates([]));
  }, [userId]);

  const handleAnalyze = async () => {
    const cleanUrl = url.trim().replace(/^['"]+|['"]+$/g, '');
    if (!cleanUrl) {
      Alert.alert('Missing URL', 'Please paste a valid YouTube video link.');
      return;
    }

    if (credits < numClips) {
      Alert.alert(
        'Not Enough Credits',
        `You need ${numClips} credits to generate ${numClips} clips (your balance: ${credits}). Watch an ad to earn +2 credits!`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Watch Ad (+2 Credits)', onPress: handleWatchAd },
        ]
      );
      return;
    }

    setLoading(true);
    try {
      const onDevice = isOnDeviceYoutubeAvailable();
      const transcriptSegments = await extractTranscriptOnDevice(cleanUrl);
      const data = await analyzeYouTubeLink(cleanUrl, numClips, {
        transcriptSegments,
        skipServerExtraction: onDevice,
      });
      if (typeof data.credits_remaining === 'number') {
        setCredits(data.credits_remaining);
      }
      if (data.clips && data.clips.length > 0) {
        if (onDevice) {
          // Pre-fetch clips directly on the phone using user's own IP (clip 1 first, rest in background)
          data.clips.forEach((clip) => {
            ensureClipDownloadedOnDevice(cleanUrl, clip).catch(() => {});
          });
        }
        onClipsFound(data.clips, cleanUrl);
      } else {
        Alert.alert('No Viral Moments Found', 'Try another video with clear spoken audio.');
      }
    } catch (err: any) {
      const errorMsg = err.response?.data?.detail || err.message || 'Could not analyze video. Check your connection.';
      Alert.alert('Analysis Failed', errorMsg);
    } finally {
      setLoading(false);
    }
  };

  const handleWatchAd = async () => {
    try {
      await showRewardedVideoAd();
      const newBal = await claimAdRewardCredit(userId);
      setCredits(newBal);
      Alert.alert('🎉 Bonus Earned!', '+2 Free Clip Credits added to your balance.');
    } catch (err: any) {
      Alert.alert('Ad Not Ready', err?.message || 'Could not load ad right now. Please try again in a moment.');
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* Header & Credit Balance */}
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.greetingText}>{userName ? `Hi, ${userName}` : 'ClipSnap Studio'}</Text>
          <Text style={styles.appTitle}>ClipSnap <Text style={styles.aiBadge}>AI</Text></Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <TouchableOpacity style={styles.creditPill} onPress={handleWatchAd}>
            <Text style={styles.creditText}>⚡ {credits} Credits (+2)</Text>
          </TouchableOpacity>
          {onLogout && (
            <TouchableOpacity style={styles.logoutPill} onPress={onLogout}>
              <Text style={styles.logoutText}>Logout</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      <Text style={styles.tagline}>Turn Long YouTube Videos into Viral 9:16 Shorts in Seconds</Text>

      {/* Paste YouTube Link + Clip Count (Max 5) */}
      <View style={styles.card}>
        <Text style={styles.cardLabel}>Paste YouTube / Podcast Link</Text>
        <View style={styles.inputRow}>
          <TextInput
            style={styles.input}
            placeholder="https://youtube.com/watch?v=..."
            placeholderTextColor="#94A3B8"
            value={url}
            onChangeText={setUrl}
            autoCapitalize="none"
            autoCorrect={false}
            multiline={false}
            numberOfLines={1}
          />
          {url.length > 0 && (
            <TouchableOpacity style={styles.clearBtn} onPress={() => setUrl('')}>
              <Text style={styles.clearBtnText}>✕</Text>
            </TouchableOpacity>
          )}
        </View>

        <Text style={styles.clipCountLabel}>Number of Shorts to Generate (Max 5)</Text>
        <View style={styles.clipCountRow}>
          {CLIP_COUNT_OPTIONS.map((count) => (
            <TouchableOpacity
              key={count}
              style={[styles.clipCountPill, numClips === count && styles.clipCountPillActive]}
              onPress={() => setNumClips(count)}
            >
              <Text style={[styles.clipCountText, numClips === count && styles.clipCountTextActive]}>
                {count} {count === 1 ? 'Clip' : 'Clips'}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <TouchableOpacity
          style={[styles.primaryButton, loading && styles.buttonDisabled]}
          onPress={handleAnalyze}
          disabled={loading}
        >
          {loading ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>
              <ActivityIndicator color="#14171F" style={{ marginRight: 8 }} />
              <Text style={styles.primaryButtonText}>AI Finding {numClips} Hooks (~30s)...</Text>
            </View>
          ) : (
            <Text style={styles.primaryButtonText}>✨ Generate {numClips} Clips ({numClips} Credits)</Text>
          )}
        </TouchableOpacity>
      </View>

      {/* Live App Updates & News Panel */}
      {appUpdates.length > 0 && (
        <View style={styles.updatesCard}>
          <View style={styles.updatesHeader}>
            <Text style={styles.updatesBadge}>LIVE UPDATES & NEWS</Text>
            {appUpdates[0].version_tag ? (
              <Text style={styles.updatesVersion}>{appUpdates[0].version_tag}</Text>
            ) : null}
          </View>
          <Text style={styles.updatesTitle}>{appUpdates[0].title}</Text>
          <Text style={styles.updatesMessage}>{appUpdates[0].message}</Text>
          {appUpdates[0].update_url ? (
            <TouchableOpacity
              style={styles.updatesLinkBtn}
              onPress={() => Linking.openURL(appUpdates[0].update_url!).catch(() => {})}
            >
              <Text style={styles.updatesLinkText}>View Update Details →</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      )}

      {/* Feature Highlights Pastel Cards */}
      <View style={styles.featureRow}>
        <View style={[styles.featureCard, { backgroundColor: '#F3FBF4' }]}>
          <Text style={styles.featureIcon}>🎯</Text>
          <Text style={styles.featureTitle}>AI Hooks</Text>
          <Text style={styles.featureSub}>Auto captions & titles</Text>
        </View>
        <View style={[styles.featureCard, { backgroundColor: '#F5F3FF' }]}>
          <Text style={styles.featureIcon}>📱</Text>
          <Text style={styles.featureTitle}>9:16 Ready</Text>
          <Text style={styles.featureSub}>Blur, logo & handle</Text>
        </View>
      </View>

      {/* AdMob Banner Dock */}
      <View style={{ marginTop: 18 }}>
        <AdBanner placement="inline" />
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8F9FB' },
  content: { padding: 20, paddingBottom: 16 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 18, marginBottom: 12 },
  greetingText: { fontSize: 12, color: '#64748B', fontWeight: '600' },
  appTitle: { fontSize: 26, fontWeight: '800', color: '#14171F' },
  aiBadge: { color: '#D97706' },
  creditPill: { backgroundColor: '#FFFDF0', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 24, borderWidth: 1.5, borderColor: '#F5E24B' },
  creditText: { color: '#14171F', fontWeight: '800', fontSize: 12 },
  logoutPill: { backgroundColor: '#FFFFFF', paddingHorizontal: 10, paddingVertical: 8, borderRadius: 20, borderWidth: 1, borderColor: '#E2E8F0' },
  logoutText: { color: '#64748B', fontWeight: '700', fontSize: 11 },
  updatesCard: {
    marginTop: 14,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1.5,
    borderColor: '#FFE500',
  },
  updatesHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  updatesBadge: { fontSize: 10, fontWeight: '800', color: '#B45309', letterSpacing: 0.6 },
  updatesVersion: { fontSize: 11, fontWeight: '700', color: '#14171F', backgroundColor: '#FFF9D6', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10 },
  updatesTitle: { fontSize: 14, fontWeight: '800', color: '#14171F' },
  updatesMessage: { fontSize: 12, color: '#475569', marginTop: 4, lineHeight: 18 },
  updatesLinkBtn: { marginTop: 8, alignSelf: 'flex-start', backgroundColor: '#FFE500', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14 },
  updatesLinkText: { fontSize: 12, fontWeight: '700', color: '#14171F' },
  tagline: { fontSize: 14, color: '#64748B', marginBottom: 20, lineHeight: 20 },
  card: {
    backgroundColor: '#FFFDF0',
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    borderColor: '#EDE7C8',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  cardLabel: { color: '#14171F', fontSize: 15, fontWeight: '700', marginBottom: 10 },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E5E9F0',
    marginBottom: 14,
    paddingRight: 8,
  },
  input: {
    flex: 1,
    height: 48,
    paddingHorizontal: 14,
    color: '#14171F',
    fontSize: 15,
  },
  clearBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearBtnText: {
    color: '#64748B',
    fontSize: 13,
    fontWeight: '700',
  },
  clipCountLabel: { color: '#475569', fontSize: 12, fontWeight: '700', marginBottom: 8 },
  clipCountRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 6, marginBottom: 18 },
  clipCountPill: { flex: 1, backgroundColor: '#FFFFFF', borderRadius: 10, paddingVertical: 9, alignItems: 'center', borderWidth: 1, borderColor: '#E2E8F0' },
  clipCountPillActive: { backgroundColor: '#F5E24B', borderColor: '#E5CE20' },
  clipCountText: { color: '#64748B', fontSize: 11, fontWeight: '700' },
  clipCountTextActive: { color: '#14171F', fontWeight: '800' },
  primaryButton: { backgroundColor: '#F5E24B', borderRadius: 24, paddingVertical: 14, alignItems: 'center' },
  buttonDisabled: { opacity: 0.6 },
  primaryButtonText: { color: '#14171F', fontSize: 15, fontWeight: '800' },
  featureRow: { flexDirection: 'row', gap: 12, marginTop: 16 },
  featureCard: { flex: 1, borderRadius: 16, padding: 14, borderWidth: 1, borderColor: '#E5E9F0' },
  featureIcon: { fontSize: 20, marginBottom: 6 },
  featureTitle: { fontSize: 14, fontWeight: '800', color: '#14171F' },
  featureSub: { fontSize: 12, color: '#64748B', marginTop: 2 },
});
