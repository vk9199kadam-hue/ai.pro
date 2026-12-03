import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  AuthResponse,
  authForgotPassword,
  authLogin,
  authResetPassword,
  authSignup,
  authVerifyOtp,
} from '../services/api';

type AuthMode = 'LOGIN' | 'SIGNUP' | 'VERIFY_OTP' | 'FORGOT_PASSWORD' | 'RESET_PASSWORD';

interface AuthScreenProps {
  onAuthenticated: (session: AuthResponse) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onAuthenticated }) => {
  const [mode, setMode] = useState<AuthMode>('LOGIN');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const handleLogin = async () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      Alert.alert('Missing Details', 'Please enter your email and password.');
      return;
    }
    setLoading(true);
    try {
      const session = await authLogin(cleanEmail, password);
      onAuthenticated(session);
    } catch (err: any) {
      const detail = err?.response?.data?.detail;
      if (detail === 'ACCOUNT_NOT_VERIFIED') {
        Alert.alert('Verify Email', 'We sent a 6-digit OTP to your email. Enter it below.');
        setMode('VERIFY_OTP');
      } else {
        Alert.alert('Login Failed', detail || err?.message || 'Could not log in.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSignup = async () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!fullName.trim() || !cleanEmail || password.length < 6) {
      Alert.alert('Invalid Details', 'Enter your name, valid email, and a password (min 6 characters).');
      return;
    }
    setLoading(true);
    try {
      await authSignup(fullName.trim(), cleanEmail, password);
      Alert.alert('OTP Sent', 'Check your email for the 6-digit verification code.');
      setMode('VERIFY_OTP');
    } catch (err: any) {
      Alert.alert('Sign Up Failed', err?.response?.data?.detail || err?.message || 'Could not sign up.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!otp.trim()) {
      Alert.alert('Missing Code', 'Enter the 6-digit OTP sent to your email.');
      return;
    }
    setLoading(true);
    try {
      const session = await authVerifyOtp(cleanEmail, otp.trim());
      onAuthenticated(session);
    } catch (err: any) {
      Alert.alert('Verification Failed', err?.response?.data?.detail || 'Invalid or expired OTP.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      Alert.alert('Missing Email', 'Please enter your registered email address.');
      return;
    }
    setLoading(true);
    try {
      await authForgotPassword(cleanEmail);
      Alert.alert('Reset Code Sent', 'If an account exists, a 6-digit reset code was sent to your email.');
      setMode('RESET_PASSWORD');
    } catch (err: any) {
      Alert.alert('Request Failed', err?.response?.data?.detail || 'Could not send reset code.');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!otp.trim() || newPassword.length < 6) {
      Alert.alert('Invalid Input', 'Enter the 6-digit OTP and a new password (min 6 characters).');
      return;
    }
    setLoading(true);
    try {
      await authResetPassword(cleanEmail, otp.trim(), newPassword);
      Alert.alert('Password Updated', 'Your password has been reset. You can now log in.');
      setOtp('');
      setPassword('');
      setNewPassword('');
      setMode('LOGIN');
    } catch (err: any) {
      Alert.alert('Reset Failed', err?.response?.data?.detail || 'Invalid or expired code.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <View style={styles.brandBox}>
          <Text style={styles.brandSub}>VK Organization</Text>
          <Text style={styles.brandTitle}>
            ClipSnap <Text style={styles.brandAccent}>AI</Text>
          </Text>
          <Text style={styles.brandDesc}>
            Sign in to sync your credits and turn long videos into viral 9:16 Shorts.
          </Text>
        </View>

        <View style={styles.card}>
          {(mode === 'LOGIN' || mode === 'SIGNUP') && (
            <View style={styles.tabRow}>
              <TouchableOpacity
                style={[styles.tabBtn, mode === 'LOGIN' && styles.tabBtnActive]}
                onPress={() => setMode('LOGIN')}
              >
                <Text style={[styles.tabText, mode === 'LOGIN' && styles.tabTextActive]}>Login</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.tabBtn, mode === 'SIGNUP' && styles.tabBtnActive]}
                onPress={() => setMode('SIGNUP')}
              >
                <Text style={[styles.tabText, mode === 'SIGNUP' && styles.tabTextActive]}>Sign Up</Text>
              </TouchableOpacity>
            </View>
          )}

          {mode === 'SIGNUP' && (
            <>
              <Text style={styles.label}>Full Name</Text>
              <TextInput
                style={styles.input}
                placeholder="Viraj Kadam"
                placeholderTextColor="#94A3B8"
                value={fullName}
                onChangeText={setFullName}
              />
            </>
          )}

          {(mode === 'LOGIN' || mode === 'SIGNUP' || mode === 'FORGOT_PASSWORD') && (
            <>
              <Text style={styles.label}>Email Address</Text>
              <TextInput
                style={styles.input}
                placeholder="you@example.com"
                placeholderTextColor="#94A3B8"
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
              />
            </>
          )}

          {(mode === 'LOGIN' || mode === 'SIGNUP') && (
            <>
              <Text style={styles.label}>Password</Text>
              <TextInput
                style={styles.input}
                placeholder="Min 6 characters"
                placeholderTextColor="#94A3B8"
                value={password}
                onChangeText={setPassword}
                secureTextEntry
              />
            </>
          )}

          {(mode === 'VERIFY_OTP' || mode === 'RESET_PASSWORD') && (
            <>
              <Text style={styles.infoBanner}>
                Enter the 6-digit verification code sent to {email.trim().toLowerCase()}
              </Text>
              <Text style={styles.label}>6-Digit OTP</Text>
              <TextInput
                style={styles.input}
                placeholder="123456"
                placeholderTextColor="#94A3B8"
                value={otp}
                onChangeText={setOtp}
                keyboardType="number-pad"
                maxLength={6}
              />
            </>
          )}

          {mode === 'RESET_PASSWORD' && (
            <>
              <Text style={styles.label}>New Password</Text>
              <TextInput
                style={styles.input}
                placeholder="Min 6 characters"
                placeholderTextColor="#94A3B8"
                value={newPassword}
                onChangeText={setNewPassword}
                secureTextEntry
              />
            </>
          )}

          <TouchableOpacity
            style={[styles.primaryBtn, loading && styles.btnDisabled]}
            disabled={loading}
            onPress={() => {
              if (mode === 'LOGIN') handleLogin();
              else if (mode === 'SIGNUP') handleSignup();
              else if (mode === 'VERIFY_OTP') handleVerifyOtp();
              else if (mode === 'FORGOT_PASSWORD') handleForgotPassword();
              else handleResetPassword();
            }}
          >
            {loading ? (
              <ActivityIndicator color="#14171F" />
            ) : (
              <Text style={styles.primaryBtnText}>
                {mode === 'LOGIN'
                  ? 'Login to ClipSnap AI'
                  : mode === 'SIGNUP'
                  ? 'Create Account & Send OTP'
                  : mode === 'VERIFY_OTP'
                  ? 'Verify OTP & Continue'
                  : mode === 'FORGOT_PASSWORD'
                  ? 'Send Password Reset OTP'
                  : 'Reset Password'}
              </Text>
            )}
          </TouchableOpacity>

          {mode === 'LOGIN' && (
            <TouchableOpacity style={styles.linkBtn} onPress={() => setMode('FORGOT_PASSWORD')}>
              <Text style={styles.linkText}>Forgot Password?</Text>
            </TouchableOpacity>
          )}

          {(mode === 'VERIFY_OTP' || mode === 'FORGOT_PASSWORD' || mode === 'RESET_PASSWORD') && (
            <TouchableOpacity style={styles.linkBtn} onPress={() => setMode('LOGIN')}>
              <Text style={styles.linkText}>← Back to Login</Text>
            </TouchableOpacity>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F8F9FB' },
  scrollContent: { flexGrow: 1, justifyContent: 'center', padding: 22 },
  brandBox: { alignItems: 'center', marginBottom: 24 },
  brandSub: { fontSize: 12, fontWeight: '700', color: '#64748B', letterSpacing: 0.6 },
  brandTitle: { fontSize: 32, fontWeight: '900', color: '#14171F', marginTop: 2 },
  brandAccent: { color: '#D97706' },
  brandDesc: { fontSize: 13, color: '#64748B', textAlign: 'center', marginTop: 6, maxWidth: 290 },
  card: {
    backgroundColor: '#FFFDF0',
    borderRadius: 22,
    padding: 20,
    borderWidth: 1,
    borderColor: '#EDE7C8',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  tabRow: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 4,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 16,
  },
  tabBtn: { flex: 1, paddingVertical: 9, borderRadius: 9, alignItems: 'center' },
  tabBtnActive: { backgroundColor: '#F5E24B' },
  tabText: { fontSize: 13, fontWeight: '700', color: '#64748B' },
  tabTextActive: { color: '#14171F', fontWeight: '800' },
  label: { fontSize: 12, fontWeight: '700', color: '#475569', marginBottom: 6 },
  input: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 14,
    height: 48,
    fontSize: 15,
    color: '#14171F',
    marginBottom: 14,
  },
  infoBanner: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#F5E24B',
    padding: 10,
    fontSize: 12,
    color: '#14171F',
    marginBottom: 14,
  },
  primaryBtn: {
    backgroundColor: '#F5E24B',
    borderRadius: 14,
    paddingVertical: 15,
    alignItems: 'center',
    marginTop: 4,
  },
  btnDisabled: { opacity: 0.65 },
  primaryBtnText: { fontSize: 15, fontWeight: '800', color: '#14171F' },
  linkBtn: { marginTop: 14, alignItems: 'center' },
  linkText: { fontSize: 13, fontWeight: '700', color: '#475569' },
});
