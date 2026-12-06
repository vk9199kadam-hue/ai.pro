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
  if (isOnDeviceYoutubeAvailable()) {
    try {
      const rawJson: string = await YoutubeDownloaderModule.extractTranscript(url);
      const parsed = JSON.parse(rawJson);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch (err: any) {
      console.warn('[YoutubeDownloader] Native transcript failed, trying JS fallback:', err?.message || err);
    }
  }
  return extractTranscriptInJs(url);
}

function extractYoutubeVideoId(url: string): string | null {
  const m = url.match(/(?:v=|\/shorts\/|\/live\/|\/embed\/|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m?.[1] || null;
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 8000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

interface InnertubeTrack {
  baseUrl: string;
  languageCode?: string;
  userAgent?: string;
}

const INNERTUBE_CLIENTS = [
  {
    name: 'ANDROID',
    userAgent: 'com.google.android.youtube/20.10.38 (Linux; U; Android 14)',
    context: { clientName: 'ANDROID', clientVersion: '20.10.38', hl: 'en', gl: 'US' },
  },
  {
    name: 'IOS',
    userAgent: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_1 like Mac OS X)',
    context: { clientName: 'IOS', clientVersion: '20.10.4', deviceMake: 'Apple', deviceModel: 'iPhone16,2', hl: 'en', gl: 'US' },
  },
];

async function fetchCaptionTracksViaInnertube(videoId: string): Promise<{ tracks: InnertubeTrack[]; html: string }> {
  let html = '';
  try {
    const watchRes = await fetchWithTimeout(
      `https://www.youtube.com/watch?v=${videoId}`,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/124.0 Safari/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
          Cookie: 'SOCS=CAI',
        },
      },
      9000
    );
    html = await watchRes.text();
  } catch (err: any) {
    console.warn('[YoutubeDownloader] Watch page fetch failed:', err?.message || err);
    return { tracks: [], html: '' };
  }

  const keyMatch = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/);
  if (!keyMatch?.[1]) return { tracks: [], html };

  for (const clientCfg of INNERTUBE_CLIENTS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetchWithTimeout(
          `https://www.youtube.com/youtubei/v1/player?key=${keyMatch[1]}`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'User-Agent': clientCfg.userAgent,
            },
            body: JSON.stringify({
              videoId,
              context: { client: clientCfg.context },
            }),
          },
          8000
        );
        const data = await res.json();
        const tracks = data?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
        if (Array.isArray(tracks) && tracks.length > 0) {
          console.log(`[YoutubeDownloader] Captions via ${clientCfg.name}: ${tracks.length} tracks`);
          return {
            tracks: tracks.map((t: any) => ({ ...t, userAgent: clientCfg.userAgent })),
            html,
          };
        }
        break; // No tracks for this client; try next client
      } catch (err: any) {
        console.warn(`[YoutubeDownloader] ${clientCfg.name} attempt ${attempt + 1} failed:`, err?.message || err);
      }
    }
  }
  return { tracks: [], html };
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'");
}

function parseTimedTextXml(xml: string): TranscriptSegment[] {
  const segments: TranscriptSegment[] = [];
  // Format 3: <p t="1234" d="567">...text or <s>...</s>...</p>
  const pRegex = /<p\b[^>]*\bt="(\d+)"[^>]*\bd="(\d+)"[^>]*>([\s\S]*?)<\/p>/g;
  let m: RegExpExecArray | null;
  while ((m = pRegex.exec(xml)) !== null) {
    const text = decodeXmlEntities(m[3].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    if (!text || text === '[Music]' || text === '[Applause]') continue;
    segments.push({
      text,
      start: Number(m[1]) / 1000,
      duration: Math.max(0.5, Number(m[2]) / 1000),
    });
  }
  if (segments.length > 0) return segments;

  // Fallback format: <text start="1.23" dur="4.56">...</text>
  const tRegex = /<text\b[^>]*\bstart="([\d.]+)"(?:\s+dur="([\d.]+)")?[^>]*>([\s\S]*?)<\/text>/g;
  while ((m = tRegex.exec(xml)) !== null) {
    const text = decodeXmlEntities(m[3].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    if (!text || text === '[Music]' || text === '[Applause]') continue;
    segments.push({
      text,
      start: Number(m[1]),
      duration: Math.max(0.5, Number(m[2] || '3.0')),
    });
  }
  return segments;
}

async function extractTranscriptInJs(url: string): Promise<TranscriptSegment[]> {
  try {
    let tracks: InnertubeTrack[] = [];
    let watchHtml = '';
    const videoId = extractYoutubeVideoId(url);
    if (videoId) {
      const result = await fetchCaptionTracksViaInnertube(videoId);
      tracks = result.tracks;
      watchHtml = result.html;
    }

    if (tracks.length === 0) {
      let html = watchHtml;
      if (!html) {
        const res = await fetchWithTimeout(
          url,
          {
            headers: {
              'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/124.0 Safari/537.36',
              Cookie: 'SOCS=CAI',
            },
          },
          8000
        );
        html = await res.text();
      }
      const match = html.match(/"captionTracks":(\[.*?\])/);
      if (match?.[1]) {
        tracks = JSON.parse(match[1]);
      }
    }

    if (tracks.length === 0) return [];
    const preferred =
      tracks.find((t) => t.languageCode?.startsWith('en')) ||
      tracks.find((t) => t.languageCode?.startsWith('hi')) ||
      tracks[0];
    if (!preferred?.baseUrl) return [];

    const cleanBaseUrl = preferred.baseUrl.replace(/\\u0026/g, '&');
    const ytHeaders = {
      'User-Agent': preferred.userAgent || 'com.google.android.youtube/20.10.38 (Linux; U; Android 14)',
    };
    try {
      const subRes = await fetchWithTimeout(`${cleanBaseUrl}&fmt=json3`, { headers: ytHeaders }, 8000);
      const rawJson = await subRes.text();
      if (rawJson.trim().startsWith('{')) {
        const subJson = JSON.parse(rawJson);
        const events: any[] = subJson?.events || [];
        const segments: TranscriptSegment[] = [];
        for (const ev of events) {
          if (!Array.isArray(ev.segs)) continue;
          const text = ev.segs.map((s: any) => s.utf8 || '').join('').replace(/\n/g, ' ').trim();
          if (!text || text === '[Music]' || text === '[Applause]') continue;
          segments.push({
            text,
            start: (ev.tStartMs || 0) / 1000,
            duration: Math.max(0.5, (ev.dDurationMs || 3000) / 1000),
          });
        }
        if (segments.length > 0) return segments;
      }
    } catch {
      // Fall through to XML timedtext fetch
    }

    const xmlRes = await fetchWithTimeout(cleanBaseUrl, { headers: ytHeaders }, 8000);
    const xmlText = await xmlRes.text();
    return parseTimedTextXml(xmlText);
  } catch (err: any) {
    console.warn('[YoutubeDownloader] JS transcript fallback failed:', err?.message || err);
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

