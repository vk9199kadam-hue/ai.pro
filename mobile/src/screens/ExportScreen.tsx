import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Share, ActivityIndicator, Alert, ScrollView } from 'react-native';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';
import { RenderManifest, ViralClip } from '../types';
import { renderVideoOnDevice } from '../services/nativeRenderer';
import { showInterstitialAd } from '../services/admob';
import { saveExportedVideo } from '../services/storage';
import { deductExportCredit } from '../services/api';

interface ExportScreenProps {
  manifest: RenderManifest;
  clip: ViralClip;
  userId: string;
  onFinish: () => void;
  onBackToCarousel: () => void;
}

export const ExportScreen: React.FC<ExportScreenProps> = ({ manifest, clip, userId, onBackToCarousel }) => {
  const [progress, setProgress] = useState(0);
  const [isRendering, setIsRendering] = useState(true);
  const [outputPath, setOutputPath] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;

    async function runExportPipeline() {
      try {
        // 1. Trigger non-intrusive AdMob Interstitial during render phase
        showInterstitialAd().catch(() => {});

        // 2. Execute Render Pipeline
        const result = await renderVideoOnDevice(manifest, (pct) => {
          if (isMounted) setProgress(pct);
        });

        // 3. Persist exported video record and remove any previous local version for this clip
        if (result.outputPath) {
          const kit = clip.social_kit;
          const replacedUris = await saveExportedVideo({
            id: `${manifest.clip_id}_${Date.now()}`,
            clip_id: manifest.clip_id,
            hook_title: kit?.viral_title || clip.hook_title || 'Viral Short',
            local_uri: result.outputPath,
            duration_seconds: Math.round((result.durationMs || 0) / 1000),
            created_at: Date.now(),
            social_caption: kit?.caption || clip.key_quote || '',
            social_hashtags: kit?.hashtags_formatted || '#ViralShorts #Reels #Trending',
          });
          for (const oldUri of replacedUris) {
            if (oldUri.startsWith('file://')) {
              await FileSystem.deleteAsync(oldUri, { idempotent: true }).catch(() => {});
            }
          }
        }

        // 4. Deduct 1 credit for this completed export
        deductExportCredit(userId, manifest.clip_id).catch(() => {});

        if (isMounted) {
          setOutputPath(result.outputPath);
          setIsRendering(false);
        }
      } catch (err: any) {
        alert(`Render Error: ${err.message || 'On-device render failed'}`);
        if (isMounted) setIsRendering(false);
      }
    }

    runExportPipeline();

    return () => {
      isMounted = false;
    };
  }, [manifest]);

  const handleShareGeneral = async () => {
    if (!outputPath) return;
    try {
      const isAvailable = await Sharing.isAvailableAsync();
      if (isAvailable) {
        await Sharing.shareAsync(outputPath, {
          mimeType: 'video/mp4',
          dialogTitle: 'Share Video Short',
          UTI: 'public.movie',
        });
      } else {
        await Share.share({
          title: clip.hook_title,
          message: `Check out this viral short generated with ClipSnap AI: ${clip.hook_title}`,
          url: outputPath,
        });
      }
    } catch (err: any) {
      console.log('Share canceled or failed', err);
    }
  };

  const handleCopySocialKit = async () => {
    const kit = clip.social_kit;
    const title = kit?.viral_title || clip.hook_title;
    const caption = kit?.caption || clip.key_quote || '';
    const hashtags = kit?.hashtags_formatted || '#ViralShorts #Reels #Trending';
    const textToShare = `${title}\n\n${caption}\n\n${hashtags}`.trim();
    try {
      await Share.share({
        title,
        message: textToShare,
      });
    } catch {
      Alert.alert('AI Social Media Kit', textToShare);
    }
  };

  return (
    <View style={styles.container}>
      {isRendering ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color="#D97706" />
          <Text style={styles.titleText}>
            {progress < 50 ? 'Composing 9:16 Short...' : progress < 95 ? 'Saving to Phone Gallery...' : 'Finalizing Video...'}
          </Text>
          <Text style={styles.subtitleText}>
            {progress < 50 ? 'Applying background blur, subtitles & hook banner' : 'Saving 1080×1920 MP4 to phone'}
          </Text>

          <View style={styles.progressBarTrack}>
            <View style={[styles.progressBarFill, { width: `${progress}%` }]} />
          </View>
          <Text style={styles.percentText}>{progress}% Completed</Text>

          <View style={styles.badgeBox}>
            <Text style={styles.badgeText}>⚡ 1080×1920 Full HD · Hardware Video Engine</Text>
          </View>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.scrollCenterBox} showsVerticalScrollIndicator={false}>
          <Text style={styles.successIcon}>🎉</Text>
          <Text style={styles.titleText}>Short Ready & Saved!</Text>
          <Text style={styles.savedLocation}>Saved to your phone Gallery & ready to share</Text>

          {/* Render Stats Card */}
          <View style={styles.statsCard}>
            <View style={styles.statRow}>
              <Text style={styles.statLabel}>Resolution</Text>
              <Text style={styles.statVal}>1080 × 1920 (9:16)</Text>
            </View>
            <View style={styles.statRow}>
              <Text style={styles.statLabel}>Edits Applied</Text>
              <Text style={styles.statVal}>✅ Blur + Subtitles + Hook</Text>
            </View>
            <View style={styles.statRow}>
              <Text style={styles.statLabel}>Viral Hook</Text>
              <Text style={[styles.statVal, { flex: 1, textAlign: 'right', marginLeft: 12 }]} numberOfLines={1}>
                {clip.hook_title}
              </Text>
            </View>
          </View>

          {/* AI Social Media Kit Card */}
          <View style={styles.socialKitCard}>
            <View style={styles.socialKitHeader}>
              <Text style={styles.socialKitTitle}>📱 AI Social Media Kit</Text>
              <TouchableOpacity style={styles.copyKitBtn} onPress={handleCopySocialKit}>
                <Text style={styles.copyKitBtnText}>📋 Copy / Share</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.kitLabel}>Title:</Text>
            <Text selectable style={styles.kitText}>{clip.social_kit?.viral_title || clip.hook_title}</Text>
            <Text style={styles.kitLabel}>Caption:</Text>
            <Text selectable style={styles.kitText}>{clip.social_kit?.caption || clip.key_quote}</Text>
            <Text style={styles.kitHashtags} selectable>
              {clip.social_kit?.hashtags_formatted || '#ViralShorts #Reels #Trending'}
            </Text>
          </View>

          {/* Save / Share MP4 */}
          <TouchableOpacity style={styles.shareNowBtn} onPress={handleShareGeneral}>
            <Text style={styles.shareNowBtnText}>📥 Save Video to Phone / Share (MP4)</Text>
          </TouchableOpacity>

          <Text style={styles.expoGoNote}>
            💡 Tap above to save the MP4 file to your Downloads or send directly to WhatsApp / Instagram
          </Text>

          {/* Primary Button: Choose Another Moment from this Video */}
          <TouchableOpacity style={styles.chooseAnotherBtn} onPress={onBackToCarousel}>
            <Text style={styles.chooseAnotherBtnText}>🎬 Choose Another Moment from this Video</Text>
          </TouchableOpacity>
        </ScrollView>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8F9FB',
    justifyContent: 'center',
    padding: 24,
  },
  centerBox: {
    alignItems: 'center',
  },
  scrollCenterBox: {
    alignItems: 'center',
    paddingVertical: 18,
  },
  titleText: {
    color: '#14171F',
    fontSize: 22,
    fontWeight: '800',
    marginTop: 14,
    textAlign: 'center',
  },
  subtitleText: {
    color: '#64748B',
    fontSize: 13,
    marginTop: 6,
    textAlign: 'center',
  },
  progressBarTrack: {
    width: '100%',
    height: 12,
    backgroundColor: '#E2E8F0',
    borderRadius: 6,
    overflow: 'hidden',
    marginTop: 28,
  },
  progressBarFill: {
    height: '100%',
    backgroundColor: '#F5E24B',
    borderRadius: 6,
  },
  percentText: {
    color: '#14171F',
    fontSize: 16,
    fontWeight: '800',
    marginTop: 12,
  },
  badgeBox: {
    marginTop: 24,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E5E9F0',
  },
  badgeText: {
    color: '#64748B',
    fontSize: 12,
    fontWeight: '600',
  },
  successIcon: {
    fontSize: 52,
  },
  savedLocation: {
    color: '#64748B',
    fontSize: 13,
    marginTop: 6,
  },
  statsCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E9F0',
    borderRadius: 16,
    padding: 16,
    width: '100%',
    marginTop: 20,
  },
  statRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 6,
  },
  statLabel: {
    color: '#64748B',
    fontSize: 13,
  },
  statVal: {
    color: '#14171F',
    fontSize: 13,
    fontWeight: '700',
  },
  socialKitCard: {
    backgroundColor: '#FFFDF0',
    borderWidth: 1,
    borderColor: '#EDE7C8',
    borderRadius: 16,
    padding: 14,
    width: '100%',
    marginTop: 14,
  },
  socialKitHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  socialKitTitle: {
    color: '#14171F',
    fontSize: 13,
    fontWeight: '800',
  },
  copyKitBtn: {
    backgroundColor: '#F5E24B',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  copyKitBtnText: {
    color: '#14171F',
    fontSize: 11,
    fontWeight: '800',
  },
  kitLabel: {
    color: '#64748B',
    fontSize: 11,
    fontWeight: '700',
    marginTop: 4,
  },
  kitText: {
    color: '#1E293B',
    fontSize: 12,
    lineHeight: 17,
    marginTop: 2,
  },
  kitHashtags: {
    color: '#2563EB',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 6,
  },
  shareNowBtn: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    paddingVertical: 15,
    width: '100%',
    alignItems: 'center',
    marginTop: 20,
    borderWidth: 2,
    borderColor: '#F5E24B',
  },
  shareNowBtnText: {
    color: '#14171F',
    fontSize: 15,
    fontWeight: '800',
  },
  expoGoNote: {
    color: '#64748B',
    fontSize: 12,
    textAlign: 'center',
    marginTop: 8,
    marginBottom: 6,
    paddingHorizontal: 10,
    lineHeight: 16,
  },
  chooseAnotherBtn: {
    backgroundColor: '#F5E24B',
    borderRadius: 24,
    paddingVertical: 16,
    width: '100%',
    alignItems: 'center',
    marginTop: 12,
  },
  chooseAnotherBtnText: {
    color: '#14171F',
    fontSize: 14,
    fontWeight: '800',
  },
});
