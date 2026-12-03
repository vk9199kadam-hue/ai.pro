import * as FileSystem from 'expo-file-system/legacy';
import { AuthResponse } from './api';

const AUTH_FILE = `${FileSystem.documentDirectory}clipsnap_auth.json`;

export async function saveAuthSession(session: AuthResponse): Promise<void> {
  try {
    await FileSystem.writeAsStringAsync(AUTH_FILE, JSON.stringify(session));
  } catch (e) {
    console.warn('[AuthStorage] Failed to save session:', e);
  }
}

export async function loadAuthSession(): Promise<AuthResponse | null> {
  try {
    const info = await FileSystem.getInfoAsync(AUTH_FILE);
    if (!info.exists) return null;
    const raw = await FileSystem.readAsStringAsync(AUTH_FILE);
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
    await FileSystem.deleteAsync(AUTH_FILE, { idempotent: true });
  } catch {
    // Ignore
  }
}
