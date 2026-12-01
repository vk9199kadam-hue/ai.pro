import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  FlatList,
  Alert,
  Share,
  Platform,
  StatusBar,
  ActivityIndicator,
  Modal,
} from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { ViralClip } from '../types';
import { resolveMediaUrl, checkClipStatus } from '../services/api';
import { isOnDeviceYoutubeAvailable, ensureClipDownloadedOnDevice } from '../services/youtubeDownloader';

interface CarouselScreenProps {
  clips: ViralClip[];
  sourceUrl?: string;
  onSelectClip: (clip: ViralClip) => void;
  onBack: () => void;
}

const ClipVideoPlayerItem: React.FC<{
  videoUrl: string;
  clipFileId?: string;
  clip?: ViralClip;
  sourceUrl?: string;
  onStop: () => void;
}> = ({
  videoUrl,
  clipFileId,
  clip,
  sourceUrl,
  onStop,
}) => {
  const [isBuffering, setIsBuffering] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  const player = useVideoPlayer(
    {
      uri: videoUrl,
    },
    (p) => {
      p.loop = true;
      p.play();
    }
  );

  useEffect(() => {
    let isMounted = true;
    let pollInterval: any = null;
    let readyResolved = false;

    const verifyAndPlay = async () => {
      if (isOnDeviceYoutubeAvailable() && sourceUrl && clip) {
        const localUri = await ensureClipDownloadedOnDevice(sourceUrl, clip);
        if (!isMounted) return;
        if (localUri) {
          readyResolved = true;
          setLoadFailed(false);
          setIsBuffering(false);
          try {
            player.replace({ uri: localUri });
            player.play();
          } catch (e) {
            console.log('[ClipVideoPlayer] Play error:', e);
          }
          return;
        }
      }

      const targetId = clipFileId || videoUrl;
      const status = await checkClipStatus(targetId);
      if (!isMounted) return;

      if (status.ready) {
        readyResolved = true;
        setLoadFailed(false);
        setIsBuffering(false);
        try {
          player.replace({ uri: videoUrl });
          player.play();
        } catch (e) {
          console.log('[ClipVideoPlayer] Play error:', e);
        }
      } else {
        pollInterval = setInterval(async () => {
          const s = await checkClipStatus(targetId);
          if (s.ready && isMounted) {
            readyResolved = true;
            clearInterval(pollInterval);
            setLoadFailed(false);
            setIsBuffering(false);
            try {
              player.replace({ uri: videoUrl });
              player.play();
            } catch (e) {
              console.log('[ClipVideoPlayer] Play error:', e);
            }
          }
        }, 1500);
      }
    };

    verifyAndPlay();

    const maxTimeout = setTimeout(() => {
      if (isMounted && !readyResolved) {
        if (pollInterval) clearInterval(pollInterval);
        setIsBuffering(false);
        setLoadFailed(true);
      }
    }, 35000);

    return () => {
      isMounted = false;
      if (pollInterval) clearInterval(pollInterval);
      clearTimeout(maxTimeout);
    };
  }, [videoUrl, clipFileId]);

  return (
    <View style={styles.activeVideoContainer}>
      {isBuffering ? (
        <View style={styles.bufferingBox}>
          <ActivityIndicator size="large" color="#F5E24B" />
          <Text style={styles.bufferingTitle}>Downloading HD Clip...</Text>
          <Text style={styles.bufferingSub}>Trimming requested segment from YouTube</Text>
        </View>
      ) : loadFailed ? (
        <View style={styles.bufferingBox}>
          <Text style={styles.bufferingTitle}>⚠️ Clip Still Processing or Unavailable</Text>
          <Text style={styles.bufferingSub}>Try swiping to Clip 2 / Clip 3, or close and tap Play again.</Text>
        </View>
      ) : (
        <VideoView style={styles.activeVideoView} player={player} nativeControls={true} contentFit="contain" />
      )}
      <TouchableOpacity style={styles.closeVideoButton} onPress={onStop}>
        <Text style={styles.closeVideoText}>✕ Pause & Close Preview</Text>
      </TouchableOpacity>
    </View>
  );
};

export const CarouselScreen: React.FC<CarouselScreenProps> = ({ clips, sourceUrl, onSelectClip, onBack }) => {
  const [activePlayingClip, setActivePlayingClip] = useState<number | null>(null);
  const [expandedTranscript, setExpandedTranscript] = useState<{ [key: number]: boolean }>({});
  const [showPrepPopup, setShowPrepPopup] = useState<boolean>(true);

  // Poll first clip readiness and auto-dismiss the "Please wait" popup when ready
  useEffect(() => {
    let isMounted = true;
    const firstClip = clips[0];
    if (!firstClip) {
      setShowPrepPopup(false);
      return;
    }

    if (isOnDeviceYoutubeAvailable() && sourceUrl) {
      ensureClipDownloadedOnDevice(sourceUrl, firstClip).finally(() => {
        if (isMounted) setShowPrepPopup(false);
      });
      return () => {
        isMounted = false;
      };
    }

    const targetId = firstClip.clip_id || firstClip.preview_url || '';
    if (!targetId) {
      setShowPrepPopup(false);
      return;
    }

    let timer: any = null;
    const checkFirst = async () => {
      const status = await checkClipStatus(targetId);
      if (status.ready && isMounted) {
        setShowPrepPopup(false);
        if (timer) clearInterval(timer);
      }
    };

    checkFirst();
    timer = setInterval(checkFirst, 1500);

    const maxWait = setTimeout(() => {
      if (isMounted) {
        setShowPrepPopup(false);
        if (timer) clearInterval(timer);
      }
    }, 15000);

    return () => {
      isMounted = false;
      if (timer) clearInterval(timer);
      clearTimeout(maxWait);
    };
  }, [clips]);

  const togglePlay = (clipNum: number) => {
    if (activePlayingClip === clipNum) {
      setActivePlayingClip(null);
    } else {
      setActivePlayingClip(clipNum);
    }
  };

  const toggleTranscript = (clipNum: number) => {
    setExpandedTranscript((prev) => ({ ...prev, [clipNum]: !prev[clipNum] }));
  };

  const handleCopySocialKit = async (clip: ViralClip) => {
    const kit = clip.social_kit;
    const textToShare = kit
      ? `${kit.viral_title}\n\n${kit.caption}\n\n${kit.hashtags_formatted}`
      : `${clip.hook_title}\n\n#ViralShorts #Reels #Trending`;

    try {
      await Share.share({
        title: clip.hook_title,
        message: textToShare,
      });
    } catch {
      Alert.alert('Social Kit Ready', textToShare);
    }
  };

  return (
    <View style={styles.container}>
      {/* Top Header */}
      <View style={styles.topBar}>
        <TouchableOpacity onPress={onBack} style={styles.backButton}>
          <Text style={styles.backText}>← Back</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>🎯 {clips.length} Viral Moments Found</Text>
        <View style={{ width: 60 }} />
      </View>

      {/* Preparing Clips Wait Popup */}
      <Modal visible={showPrepPopup} transparent animationType="fade" onRequestClose={() => setShowPrepPopup(false)}>
        <View style={styles.popupBackdrop}>
          <View style={styles.popupCard}>
            <ActivityIndicator size="large" color="#D97706" />
            <Text style={styles.popupTitle}>⏳ Preparing Your HD Clips...</Text>
            <Text style={styles.popupSub}>
              AI found {clips.length} viral moments! Please wait a few seconds while we download and trim your clips.
            </Text>
            <TouchableOpacity style={styles.popupOkBtn} onPress={() => setShowPrepPopup(false)}>
              <Text style={styles.popupOkText}>OK, Browse Clips</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Clips List */}
      <FlatList
        data={clips}
        keyExtractor={(item) => item.clip_number.toString()}
        contentContainerStyle={styles.listContent}
        ListFooterComponent={
          <View style={styles.footerWrap}>
            <TouchableOpacity style={styles.createAnotherBtn} onPress={onBack}>
              <Text style={styles.createAnotherText}>⚡ Create Another Short (New Video Link)</Text>
            </TouchableOpacity>
          </View>
        }
        renderItem={({ item }) => {
          const isPlaying = activePlayingClip === item.clip_number;
          const isTranscriptOpen = !!expandedTranscript[item.clip_number];
          const kit = item.social_kit;
          const streamUrl = resolveMediaUrl(item.preview_url);

          return (
            <View style={styles.card}>
              {/* Header Badge */}
              <View style={styles.cardHeader}>
                <View style={styles.scoreBadge}>
                  <Text style={styles.scoreText}>🔥 {item.viral_score}/100 VIRAL</Text>
                </View>
                <Text style={styles.durationText}>
                  ⏱️ {item.start_time_formatted} - {item.end_time_formatted} ({item.duration_seconds}s)
                </Text>
              </View>

              <Text style={styles.hookTitle}>"{item.hook_title}"</Text>

              {/* Inline Video Preview Player */}
              {isPlaying && streamUrl ? (
                <ClipVideoPlayerItem
                  videoUrl={streamUrl}
                  clipFileId={item.clip_id || item.preview_url}
                  clip={item}
                  sourceUrl={sourceUrl}
                  onStop={() => setActivePlayingClip(null)}
                />
              ) : (
                <TouchableOpacity style={styles.previewBox} onPress={() => togglePlay(item.clip_number)}>
                  <View style={styles.playCircle}>
                    <Text style={styles.playIcon}>▶</Text>
                  </View>
                  <Text style={styles.previewLabel}>Tap to Play & Listen to Clip</Text>
                </TouchableOpacity>
              )}

              {/* Viral Quote & Reasoning */}
              <View style={styles.quoteBox}>
                <Text style={styles.quoteLabel}>Attention Hook:</Text>
                <Text style={styles.quoteText}>{item.key_quote}</Text>
              </View>

              <Text style={styles.reasonText}>💡 {item.virality_reason}</Text>

              {/* AI Social Media Kit Section */}
              <View style={styles.socialKitBox}>
                <View style={styles.socialKitHeader}>
                  <Text style={styles.socialKitTitle}>📱 AI Social Media Kit</Text>
                  <TouchableOpacity style={styles.copyBtn} onPress={() => handleCopySocialKit(item)}>
                    <Text style={styles.copyButtonText}>📋 Share / Copy Kit</Text>
                  </TouchableOpacity>
                </View>

                <Text style={styles.captionText}>
                  {kit?.caption || 'Check out this viral moment! Would you try this? 👇'}
                </Text>

                <Text style={styles.hashtagsText}>
                  {kit?.hashtags_formatted || '#ViralShorts #Reels #Trending #MustWatch'}
                </Text>

                <TouchableOpacity style={styles.transcriptToggle} onPress={() => toggleTranscript(item.clip_number)}>
                  <Text style={styles.transcriptToggleText}>
                    {isTranscriptOpen ? '▲ Hide Full Spoken Text' : '▼ View Full Spoken Text'}
                  </Text>
                </TouchableOpacity>

                {isTranscriptOpen && (
                  <View style={styles.transcriptContent}>
                    <Text style={styles.transcriptBodyText}>{kit?.full_transcript || item.key_quote}</Text>
                  </View>
                )}
              </View>

              {/* Select & Edit Button */}
              <TouchableOpacity style={styles.selectButton} onPress={() => onSelectClip(item)}>
                <Text style={styles.selectButtonText}>✂️ Select & Edit This Video</Text>
              </TouchableOpacity>
            </View>
          );
        }}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8F9FB' },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight || 24) + 12 : 16,
    paddingBottom: 14,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E5E9F0',
  },
  backButton: { padding: 8, backgroundColor: '#F1F5F9', borderRadius: 10 },
  backText: { color: '#14171F', fontSize: 13, fontWeight: '800' },
  headerTitle: { color: '#14171F', fontSize: 15, fontWeight: '800' },
  listContent: { padding: 16, paddingBottom: 32 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 18,
    marginBottom: 18,
    borderWidth: 1,
    borderColor: '#E5E9F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  scoreBadge: { backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FECACA', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  scoreText: { color: '#DC2626', fontSize: 11, fontWeight: '800' },
  durationText: { color: '#64748B', fontSize: 12, fontWeight: '600' },
  hookTitle: { color: '#14171F', fontSize: 18, fontWeight: '800', marginBottom: 14, lineHeight: 24 },

  previewBox: {
    backgroundColor: '#14171F',
    height: 150,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 14,
  },
  playCircle: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#F5E24B', justifyContent: 'center', alignItems: 'center', marginBottom: 8 },
  playIcon: { color: '#14171F', fontSize: 18, marginLeft: 3 },
  previewLabel: { color: '#E2E8F0', fontSize: 12, fontWeight: '600' },
  activeVideoContainer: {
    width: '100%',
    height: 220,
    backgroundColor: '#000',
    borderRadius: 14,
    overflow: 'hidden',
    marginBottom: 14,
  },
  activeVideoView: { width: '100%', flex: 1 },
  bufferingBox: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 16, backgroundColor: '#14171F' },
  bufferingTitle: { color: '#F5E24B', fontSize: 14, fontWeight: '800', marginTop: 12, textAlign: 'center' },
  bufferingSub: { color: '#94A3B8', fontSize: 11, marginTop: 4, textAlign: 'center' },
  closeVideoButton: { backgroundColor: '#1E293B', paddingVertical: 8, alignItems: 'center' },
  closeVideoText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },

  quoteBox: { backgroundColor: '#FFFDF0', borderRadius: 12, padding: 12, borderLeftWidth: 3, borderLeftColor: '#F5E24B', marginBottom: 12 },
  quoteLabel: { color: '#64748B', fontSize: 11, fontWeight: '700', marginBottom: 3 },
  quoteText: { color: '#14171F', fontSize: 13, fontStyle: 'italic', lineHeight: 19 },
  reasonText: { color: '#475569', fontSize: 13, lineHeight: 18, marginBottom: 14 },

  socialKitBox: { backgroundColor: '#F8FAFC', borderRadius: 12, padding: 12, borderWidth: 1, borderColor: '#E2E8F0', marginBottom: 14 },
  socialKitHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  socialKitTitle: { color: '#14171F', fontSize: 12, fontWeight: '800' },
  copyBtn: { backgroundColor: '#FFFDF0', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, borderWidth: 1, borderColor: '#E5CE20' },
  copyButtonText: { color: '#14171F', fontSize: 11, fontWeight: '700' },
  captionText: { color: '#334155', fontSize: 12, lineHeight: 18, marginBottom: 6 },
  hashtagsText: { color: '#2563EB', fontSize: 12, fontWeight: '600', marginBottom: 8 },
  transcriptToggle: { alignItems: 'center', paddingVertical: 6, borderTopWidth: 1, borderTopColor: '#E2E8F0' },
  transcriptToggleText: { color: '#64748B', fontSize: 11, fontWeight: '700' },
  transcriptContent: { backgroundColor: '#FFFFFF', padding: 10, borderRadius: 8, marginTop: 6, borderWidth: 1, borderColor: '#E2E8F0' },
  transcriptBodyText: { color: '#334155', fontSize: 11, lineHeight: 16 },

  selectButton: { backgroundColor: '#F5E24B', borderRadius: 24, paddingVertical: 14, alignItems: 'center' },
  selectButtonText: { color: '#14171F', fontSize: 15, fontWeight: '800' },

  footerWrap: { paddingTop: 6, paddingBottom: 24 },
  createAnotherBtn: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    paddingVertical: 15,
    alignItems: 'center',
    borderWidth: 2,
    borderColor: '#F5E24B',
  },
  createAnotherText: { color: '#14171F', fontSize: 15, fontWeight: '800' },

  popupBackdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.55)', justifyContent: 'center', padding: 26 },
  popupCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E5E9F0',
  },
  popupTitle: { color: '#14171F', fontSize: 17, fontWeight: '800', marginTop: 14, textAlign: 'center' },
  popupSub: { color: '#64748B', fontSize: 13, textAlign: 'center', marginTop: 8, lineHeight: 19 },
  popupOkBtn: {
    backgroundColor: '#F5E24B',
    borderRadius: 20,
    paddingHorizontal: 24,
    paddingVertical: 11,
    marginTop: 18,
  },
  popupOkText: { color: '#14171F', fontSize: 13, fontWeight: '800' },
});
