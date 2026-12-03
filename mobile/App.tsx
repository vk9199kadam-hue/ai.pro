import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, SafeAreaView, StatusBar, StyleSheet, View, TouchableOpacity, Text } from 'react-native';
import { HomeScreen } from './src/screens/HomeScreen';
import { DownloadsScreen } from './src/screens/DownloadsScreen';
import { CarouselScreen } from './src/screens/CarouselScreen';
import { EditorScreen } from './src/screens/EditorScreen';
import { ExportScreen } from './src/screens/ExportScreen';
import { AuthScreen } from './src/screens/AuthScreen';
import { ViralClip, RenderManifest } from './src/types';
import { AuthResponse, authDeleteAccount, authGetMe, setApiAuthTokens } from './src/services/api';
import { clearAuthSession, loadAuthSession, saveAuthSession } from './src/services/authStorage';

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [session, setSession] = useState<AuthResponse | null>(null);
  const [currentScreen, setCurrentScreen] = useState<'HOME' | 'CAROUSEL' | 'EDITOR' | 'EXPORT'>('HOME');
  const [activeTab, setActiveTab] = useState<'HOME' | 'DOWNLOADS'>('HOME');
  const [clips, setClips] = useState<ViralClip[]>([]);
  const [selectedClip, setSelectedClip] = useState<ViralClip | null>(null);
  const [videoUrl, setVideoUrl] = useState<string>('');
  const [renderManifest, setRenderManifest] = useState<RenderManifest | null>(null);

  const applySession = (next: AuthResponse | null) => {
    setSession(next);
    if (next) {
      setApiAuthTokens(next.token, next.refresh_token || null, (refreshed) => {
        setSession(refreshed);
        saveAuthSession(refreshed);
      });
    } else {
      setApiAuthTokens(null, null);
    }
  };

  useEffect(() => {
    loadAuthSession()
      .then(async (saved) => {
        if (saved) {
          applySession(saved);
          try {
            const freshUser = await authGetMe(saved.token);
            const updated = { ...saved, user: freshUser };
            applySession(updated);
            saveAuthSession(updated);
          } catch {
            // Keep cached session if offline; expired access tokens auto-refresh via interceptor
          }
        }
      })
      .finally(() => setAuthReady(true));
  }, []);

  const handleAuthenticated = (newSession: AuthResponse) => {
    applySession(newSession);
    saveAuthSession(newSession);
  };

  const handleLogout = () => {
    Alert.alert('Account Options', `Signed in as ${session?.user.email || ''}`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Logout',
        onPress: async () => {
          await clearAuthSession();
          applySession(null);
          setCurrentScreen('HOME');
          setActiveTab('HOME');
        },
      },
      {
        text: 'Delete Account',
        style: 'destructive',
        onPress: () => {
          Alert.alert(
            'Delete Account Permanently?',
            'This will permanently delete your account, credits, and history.',
            [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Delete Forever',
                style: 'destructive',
                onPress: async () => {
                  try {
                    await authDeleteAccount();
                    await clearAuthSession();
                    applySession(null);
                    setCurrentScreen('HOME');
                    setActiveTab('HOME');
                  } catch (err: any) {
                    Alert.alert('Error', err?.response?.data?.detail || 'Could not delete account.');
                  }
                },
              },
            ]
          );
        },
      },
    ]);
  };

  const userId = session?.user.user_id || 'usr_dev_01';

  const handleClipsFound = (foundClips: ViralClip[], sourceUrl: string) => {
    setClips(foundClips);
    setVideoUrl(sourceUrl);
    setCurrentScreen('CAROUSEL');
  };

  const handleSelectClip = (clip: ViralClip) => {
    setSelectedClip(clip);
    setCurrentScreen('EDITOR');
  };

  const handleStartExport = (manifest: RenderManifest) => {
    setRenderManifest(manifest);
    setCurrentScreen('EXPORT');
  };

  const handleExportFinish = () => {
    setActiveTab('DOWNLOADS');
    setCurrentScreen('HOME');
  };

  if (!authReady) {
    return (
      <SafeAreaView style={[styles.container, { justifyContent: 'center', alignItems: 'center' }]}>
        <StatusBar barStyle="dark-content" />
        <ActivityIndicator size="large" color="#F5E24B" />
      </SafeAreaView>
    );
  }

  if (!session) {
    return (
      <SafeAreaView style={styles.container}>
        <StatusBar barStyle="dark-content" />
        <AuthScreen onAuthenticated={handleAuthenticated} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="dark-content" />

      {currentScreen === 'HOME' && (
        <View style={styles.mainShell}>
          <View style={styles.tabContent}>
            {activeTab === 'HOME' ? (
              <HomeScreen
                onClipsFound={handleClipsFound}
                userId={userId}
                userName={session.user.full_name}
                onLogout={handleLogout}
              />
            ) : (
              <DownloadsScreen />
            )}
          </View>

          {/* Floating Lifted 2-Tab Pill Navigation Bar (safe above phone system buttons) */}
          <View style={styles.bottomNavWrapper}>
            <View style={styles.bottomNav}>
              <TouchableOpacity
                style={[styles.navItem, activeTab === 'HOME' && styles.navItemActive]}
                onPress={() => setActiveTab('HOME')}
                activeOpacity={0.85}
              >
                <Text style={styles.navIcon}>🏠</Text>
                <Text style={[styles.navLabel, activeTab === 'HOME' && styles.navLabelActive]}>
                  Home
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.navItem, activeTab === 'DOWNLOADS' && styles.navItemActive]}
                onPress={() => setActiveTab('DOWNLOADS')}
                activeOpacity={0.85}
              >
                <Text style={styles.navIcon}>🎬</Text>
                <Text style={[styles.navLabel, activeTab === 'DOWNLOADS' && styles.navLabelActive]}>
                  Downloads
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      )}

      {currentScreen === 'CAROUSEL' && (
        <CarouselScreen
          clips={clips}
          sourceUrl={videoUrl}
          onSelectClip={handleSelectClip}
          onBack={() => setCurrentScreen('HOME')}
        />
      )}
      {currentScreen === 'EDITOR' && selectedClip && (
        <EditorScreen
          clip={selectedClip}
          videoUrl={videoUrl}
          onStartExport={handleStartExport}
          onBack={() => setCurrentScreen('CAROUSEL')}
        />
      )}
      {currentScreen === 'EXPORT' && renderManifest && selectedClip && (
        <ExportScreen
          manifest={renderManifest}
          clip={selectedClip}
          userId={userId}
          onFinish={handleExportFinish}
          onBackToCarousel={() => setCurrentScreen('CAROUSEL')}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8F9FB',
  },
  mainShell: {
    flex: 1,
  },
  tabContent: {
    flex: 1,
  },
  bottomNavWrapper: {
    paddingHorizontal: 28,
    paddingBottom: 22,
    paddingTop: 6,
    backgroundColor: '#F8F9FB',
  },
  bottomNav: {
    flexDirection: 'row',
    backgroundColor: '#F5E24B',
    borderRadius: 32,
    padding: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.12,
    shadowRadius: 12,
    elevation: 8,
  },
  navItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: 26,
    gap: 6,
  },
  navItemActive: {
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  navIcon: {
    fontSize: 16,
  },
  navLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#4B4828',
  },
  navLabelActive: {
    color: '#14171F',
    fontWeight: '800',
  },
});
