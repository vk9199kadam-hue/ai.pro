import * as SecureStore from 'expo-secure-store';
import { AuthResponse } from './api';

const AUTH_STORAGE_KEY = 'clipsnap_auth_session_v1';

export async function saveAuthSession(session: AuthResponse): Promise<void> {
  try {
    await SecureStore.setItemAsync(AUTH_STORAGE_KEY, JSON.stringify(session));
  } catch (e) {
    console.warn('[AuthStorage] Failed to save secure session:', e);
  }
}

export async function loadAuthSession(): Promise<AuthResponse | null> {
  try {
    const raw = await SecureStore.getItemAsync(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.token && parsed?.user?.user_id) {
      return parsed as AuthResponse;
    }
    return null;
  } catch {
    return null;
  }
}

export async function clearAuthSession(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(AUTH_STORAGE_KEY);
  } catch {
    // Ignore
  }
}
