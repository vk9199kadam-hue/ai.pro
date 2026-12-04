import axios from 'axios';
import { AnalyzeResponse, RenderManifest } from '../types';
import { getCachedLocalClipUri, TranscriptSegment } from './youtubeDownloader';

// Production Oracle Cloud Backend (24/7, works from Wi-Fi and mobile 5G data)
export const LOCAL_SERVER_IP = '130.210.123.13';
export const LOCAL_BASE_URL = `http://${LOCAL_SERVER_IP}`;

// Active public tunnel (leave empty on local Wi-Fi dev so dead tunnels never cause fake 502s)
export const PUBLIC_TUNNEL_URL = '';

// Resolve streaming media URL: prefer local on-device file:// URI if downloaded, else Oracle Cloud HTTP
export const resolveMediaUrl = (path?: string | null): string => {
  if (!path) return '';
  if (path.startsWith('file://') || path.startsWith('content://')) {
    return path;
  }
  const clipIdMatch = path.match(/\/media\/clips\/([^/.]+)\.mp4/);
  if (clipIdMatch?.[1]) {
    const cachedLocal = getCachedLocalClipUri(clipIdMatch[1]);
    if (cachedLocal) return cachedLocal;
  }
  // Extract relative clip path regardless of any previous domain
  const cleanPath = path.includes('/media/clips/')
    ? path.substring(path.indexOf('/media/clips/'))
    : (path.startsWith('/') ? path : `/${path}`);

  return `${LOCAL_BASE_URL}${cleanPath}`;
};

export const apiClient = axios.create({
  baseURL: `${LOCAL_BASE_URL}/api/v1`,
  timeout: 180000, // 3 minutes: handles Gemini transient 503 failover cleanly
  headers: {
    'Content-Type': 'application/json',
  },
});

let currentAccessToken: string | null = null;
let currentRefreshToken: string | null = null;
let onSessionRefreshed: ((session: AuthResponse) => void) | null = null;

export const setApiAuthTokens = (
  accessToken: string | null,
  refreshToken: string | null = null,
  refreshCallback?: (session: AuthResponse) => void
) => {
  currentAccessToken = accessToken;
  currentRefreshToken = refreshToken;
  if (refreshCallback) onSessionRefreshed = refreshCallback;
};

apiClient.interceptors.request.use((config) => {
  if (currentAccessToken) {
    config.headers = config.headers || {};
    config.headers.Authorization = `Bearer ${currentAccessToken}`;
  }
  return config;
});

// Resilient Fallback + Automatic JWT Refresh Rotation on 401
apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error.config;
    if (
      error.response?.status === 401 &&
      currentRefreshToken &&
      config &&
      !config.__isRefreshRetry &&
      !String(config.url || '').includes('/auth/')
    ) {
      config.__isRefreshRetry = true;
      try {
        const res = await axios.post<AuthResponse>(`${LOCAL_BASE_URL}/api/v1/auth/refresh`, {
          refresh_token: currentRefreshToken,
        });
        currentAccessToken = res.data.token;
        currentRefreshToken = res.data.refresh_token || currentRefreshToken;
        if (onSessionRefreshed) onSessionRefreshed(res.data);
        config.headers = config.headers || {};
        config.headers.Authorization = `Bearer ${currentAccessToken}`;
        return apiClient(config);
      } catch {
        // Refresh failed; caller handles re-login
      }
    }
    if (PUBLIC_TUNNEL_URL && !error.response && config && !config.__isRetry) {
      config.__isRetry = true;
      config.baseURL = `${PUBLIC_TUNNEL_URL}/api/v1`;
      return axios(config);
    }
    return Promise.reject(error);
  }
);

export const analyzeYouTubeLink = async (
  url: string,
  numClips: number = 3,
  options?: { transcriptSegments?: TranscriptSegment[]; skipServerExtraction?: boolean }
): Promise<AnalyzeResponse> => {
  const response = await apiClient.post<AnalyzeResponse>('/analyze', {
    source_type: 'YOUTUBE_URL',
    url,
    num_clips: numClips,
    ...(options?.transcriptSegments?.length ? { transcript_segments: options.transcriptSegments } : {}),
    ...(options?.skipServerExtraction ? { skip_server_extraction: true } : {}),
  });
  return response.data;
};

export const prepareRenderManifest = async (
  clipId: string,
  captionStyle: string = 'hype_yellow',
  creatorTag?: string
): Promise<RenderManifest> => {
  const response = await apiClient.post<RenderManifest>(`/clips/${clipId}/prepare`, {
    clip_id: clipId,
    caption_style: captionStyle,
    creator_tag: creatorTag,
  });
  return response.data;
};

export const getUserCredits = async (userId: string): Promise<number> => {
  try {
    const response = await apiClient.get<{ user_id: string; balance: number }>(`/credits/balance/${userId}`);
    return response.data.balance;
  } catch {
    return 5; // Default fallback
  }
};

export const claimAdRewardCredit = async (userId: string): Promise<number> => {
  const response = await apiClient.post<{ user_id: string; balance: number }>('/credits/claim-ad-reward', {
    user_id: userId,
    idempotency_key: `ad_${Date.now()}_${Math.random()}`,
  });
  return response.data.balance;
};

export const deductExportCredit = async (userId: string, clipId: string): Promise<number> => {
  const response = await apiClient.post<{ user_id: string; balance: number }>('/credits/deduct-export', {
    user_id: userId,
    clip_id: clipId,
    idempotency_key: `exp_${clipId}_${Date.now()}`,
  });
  return response.data.balance;
};

export const checkClipStatus = async (clipFileId: string): Promise<{ ready: boolean; url: string; file_size: number }> => {
  try {
    const cleanId = clipFileId.replace(/^.*\/media\/clips\//, '').replace('.mp4', '');
    const response = await apiClient.get<{ ready: boolean; url: string; file_size: number }>(`/clips/${cleanId}/status`);
    return response.data;
  } catch {
    return { ready: false, url: '', file_size: 0 };
  }
};

export const renderEditedVideo = async (
  manifest: RenderManifest
): Promise<{ rendered_url: string; duration_seconds: number; width: number; height: number }> => {
  const response = await apiClient.post<{
    rendered_url: string;
    duration_seconds: number;
    width: number;
    height: number;
  }>('/clips/render', manifest);
  return response.data;
};

export const cleanupRenderedVideo = async (renderedUrl: string): Promise<void> => {
  try {
    if (!renderedUrl) return;
    await apiClient.post('/clips/cleanup', { rendered_url: renderedUrl });
  } catch {
    // Non-critical cleanup; server background sweep handles leftovers
  }
};

export interface AuthUser {
  user_id: string;
  email: string;
  full_name: string;
  balance: number;
}

export interface AuthResponse {
  token: string;
  refresh_token?: string;
  user: AuthUser;
}

export const authSignup = async (fullName: string, email: string, password: string) => {
  const res = await apiClient.post<{ ok: boolean; message: string; email: string }>('/auth/signup', {
    full_name: fullName,
    email,
    password,
  });
  return res.data;
};

export const authVerifyOtp = async (email: string, otp: string): Promise<AuthResponse> => {
  const res = await apiClient.post<AuthResponse>('/auth/verify-otp', { email, otp });
  return res.data;
};

export const authLogin = async (email: string, password: string): Promise<AuthResponse> => {
  const res = await apiClient.post<AuthResponse>('/auth/login', { email, password });
  return res.data;
};

export const authForgotPassword = async (email: string) => {
  const res = await apiClient.post<{ ok: boolean; message: string }>('/auth/forgot-password', { email });
  return res.data;
};

export const authResetPassword = async (email: string, otp: string, newPassword: string) => {
  const res = await apiClient.post<{ ok: boolean; message: string }>('/auth/reset-password', {
    email,
    otp,
    new_password: newPassword,
  });
  return res.data;
};

export const authGetMe = async (token: string): Promise<AuthUser> => {
  const res = await apiClient.get<AuthUser>('/auth/me', {
    headers: { Authorization: `Bearer ${token}` },
  });
  return res.data;
};

export const authDeleteAccount = async (): Promise<void> => {
  await apiClient.delete('/auth/account');
};

export interface AppUpdateItem {
  id: string;
  title: string;
  message: string;
  version_tag?: string | null;
  update_url?: string | null;
  created_at?: string | null;
}

export const getAppUpdates = async (): Promise<AppUpdateItem[]> => {
  const res = await apiClient.get<{ updates: AppUpdateItem[] }>('/app/updates');
  return res.data.updates || [];
};


