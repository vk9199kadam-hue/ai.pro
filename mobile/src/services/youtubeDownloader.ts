import { NativeModules, Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { ViralClip } from '../types';

export interface TranscriptSegment {
  text: string;
  start: number;
  duration: number;
}

const { YoutubeDownloaderModule } = NativeModules;

// Cache local file:// URIs and deduplicate concurrent downloads per clip_id
const localClipCache = new Map<string, string>();
const inFlightDownloads = new Map<string, Promise<string | null>>();

export function isOnDeviceYoutubeAvailable(): boolean {
  return Platform.OS === 'android' && !!YoutubeDownloaderModule;
}

export async function extractTranscriptOnDevice(url: string): Promise<TranscriptSegment[]> {
  if (!isOnDeviceYoutubeAvailable()) return [];
  try {
    const rawJson: string = await YoutubeDownloaderModule.extractTranscript(url);
    const parsed = JSON.parse(rawJson);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err: any) {
    console.warn('[YoutubeDownloader] On-device transcript failed:', err?.message || err);
    return [];
  }
}

export function getCachedLocalClipUri(clipId?: string | null): string | null {
  if (!clipId) return null;
  return localClipCache.get(clipId) || null;
}

export async function ensureClipDownloadedOnDevice(
  youtubeUrl: string,
  clip: Pick<ViralClip, 'clip_id' | 'clip_number' | 'start_time_seconds' | 'end_time_seconds'>
): Promise<string | null> {
  if (!isOnDeviceYoutubeAvailable() || !youtubeUrl) return null;

  const clipKey = clip.clip_id || `clip_${clip.clip_number}`;
  const cached = localClipCache.get(clipKey);
  if (cached) {
    const info = await FileSystem.getInfoAsync(cached).catch(() => ({ exists: false }));
    if (info.exists) return cached;
    localClipCache.delete(clipKey);
  }

  const existingPromise = inFlightDownloads.get(clipKey);
  if (existingPromise) return existingPromise;

  const task = (async () => {
    try {
      const localUri: string = await YoutubeDownloaderModule.downloadClipSection(
        youtubeUrl,
        clip.start_time_seconds,
        clip.end_time_seconds,
        clipKey
      );
      if (localUri && localUri.startsWith('file://')) {
        localClipCache.set(clipKey, localUri);
        return localUri;
      }
      return null;
    } catch (err: any) {
      console.warn(`[YoutubeDownloader] On-device clip download failed (${clipKey}):`, err?.message || err);
      return null;
    } finally {
      inFlightDownloads.delete(clipKey);
    }
  })();

  inFlightDownloads.set(clipKey, task);
  return task;
}
