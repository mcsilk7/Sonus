import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  mobileApiClient,
  updateMobileApiBaseUrl,
  useMobileAuthStore,
} from '../lib/sonus';
import { colors } from '../theme';

export function AuthScreen(): React.JSX.Element {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [editingServer, setEditingServer] = useState(false);
  const [serverInput, setServerInput] = useState(() => mobileApiClient.getBaseUrl());
  const [activeServer, setActiveServer] = useState(() => mobileApiClient.getBaseUrl());

  const login = useMobileAuthStore((s) => s.login);
  const register = useMobileAuthStore((s) => s.register);
  const isSubmitting = useMobileAuthStore((s) => s.isSubmitting);
  const authError = useMobileAuthStore((s) => s.error);
  const clearError = useMobileAuthStore((s) => s.clearError);

  const switchMode = (next: 'login' | 'register') => {
    setMode(next);
    clearError();
  };

  const handleSubmit = async () => {
    try {
      if (mode === 'login') {
        await login({ identifier: identifier.trim(), password });
      } else {
        await register({
          email: email.trim(),
          username: username.trim(),
          password,
        });
      }
    } catch {
      // Displayed via authError
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.container}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.logoMark}>
            <Text style={styles.logoGlyph}>♫</Text>
          </View>

          <View style={styles.headingWrap}>
            <Text style={styles.title}>
              {mode === 'login' ? 'Witaj z powrotem' : 'Dołącz do Sonus'}
            </Text>
            <Text style={styles.subtitle}>
              {mode === 'login'
                ? 'Zaloguj się, aby wrócić do swojej muzyki'
                : 'Utwórz konto i słuchaj muzyki z jednego miejsca'}
            </Text>
          </View>

          {authError ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{authError}</Text>
            </View>
          ) : null}

          <View style={styles.form}>
            {mode === 'login' ? (
              <View>
                <Text style={styles.label}>E-mail lub nazwa użytkownika</Text>
                <TextInput
                  style={styles.input}
                  placeholder="ty@przyklad.pl"
                  placeholderTextColor={colors.textSubtle}
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={identifier}
                  onChangeText={setIdentifier}
                />
              </View>
            ) : (
              <>
                <View>
                  <Text style={styles.label}>E-mail</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="ty@przyklad.pl"
                    placeholderTextColor={colors.textSubtle}
                    autoCapitalize="none"
                    keyboardType="email-address"
                    value={email}
                    onChangeText={setEmail}
                  />
                </View>
                <View>
                  <Text style={styles.label}>Nazwa użytkownika</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="kuba"
                    placeholderTextColor={colors.textSubtle}
                    autoCapitalize="none"
                    value={username}
                    onChangeText={setUsername}
                  />
                </View>
              </>
            )}

            <View>
              <Text style={styles.label}>Hasło</Text>
              <TextInput
                style={styles.input}
                placeholder="••••••••"
                placeholderTextColor={colors.textSubtle}
                secureTextEntry
                value={password}
                onChangeText={setPassword}
              />
            </View>

            <TouchableOpacity
              style={[styles.btnPrimary, isSubmitting && styles.btnDisabled]}
              disabled={isSubmitting}
              onPress={() => void handleSubmit()}
            >
              <Text style={styles.btnPrimaryText}>
                {isSubmitting
                  ? 'Przetwarzanie...'
                  : mode === 'login'
                    ? 'Zaloguj się'
                    : 'Zarejestruj się'}
              </Text>
            </TouchableOpacity>
          </View>

          <View style={styles.serverWrap}>
            {editingServer ? (
              <View style={styles.serverEditRow}>
                <TextInput
                  style={[styles.input, { flex: 1 }]}
                  placeholder="http://192.168.1.100:8080/api/v1"
                  placeholderTextColor={colors.textSubtle}
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={serverInput}
                  onChangeText={setServerInput}
                />
                <TouchableOpacity
                  style={styles.serverSaveBtn}
                  onPress={() => {
                    void updateMobileApiBaseUrl(serverInput).then((saved) => {
                      setActiveServer(saved);
                      setServerInput(saved);
                      setEditingServer(false);
                      clearError();
                    });
                  }}
                >
                  <Text style={styles.serverSaveText}>Zapisz</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity
                style={styles.serverBadge}
                onPress={() => {
                  setServerInput(mobileApiClient.getBaseUrl());
                  setEditingServer(true);
                }}
              >
                <Text style={styles.serverText} numberOfLines={1}>
                  API: {activeServer} · Zmień
                </Text>
              </TouchableOpacity>
            )}
          </View>

          <View style={styles.spacer} />

          <View style={styles.footer}>
            <Text style={styles.footerText}>
              {mode === 'login' ? 'Nie masz konta? ' : 'Masz już konto? '}
            </Text>
            <TouchableOpacity
              onPress={() => switchMode(mode === 'login' ? 'register' : 'login')}
            >
              <Text style={styles.footerLink}>
                {mode === 'login' ? 'Zarejestruj się' : 'Zaloguj się'}
              </Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bgBase },
  flex: { flex: 1 },
  container: {
    flexGrow: 1,
    paddingHorizontal: 28,
    paddingTop: 56,
    paddingBottom: 36,
    backgroundColor: colors.bgBase,
  },
  logoMark: {
    width: 52,
    height: 52,
    borderRadius: 14,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoGlyph: {
    fontSize: 24,
    fontWeight: '800',
    color: colors.bgBase,
  },
  headingWrap: { marginTop: 28 },
  title: {
    fontSize: 26,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  subtitle: {
    fontSize: 14,
    color: colors.textDim,
    marginTop: 6,
  },
  errorBox: {
    marginTop: 20,
    padding: 12,
    borderRadius: 10,
    backgroundColor: 'rgba(229, 100, 90, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(229, 100, 90, 0.35)',
  },
  errorText: {
    color: '#F39A93',
    fontSize: 13,
  },
  form: {
    marginTop: 32,
    gap: 16,
  },
  label: {
    fontSize: 12,
    color: colors.textMuted,
    marginBottom: 6,
  },
  input: {
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderInput,
    borderRadius: 10,
    color: colors.textPrimary,
    fontSize: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  btnPrimary: {
    backgroundColor: colors.accent,
    borderRadius: 12,
    paddingVertical: 15,
    alignItems: 'center',
    marginTop: 8,
  },
  btnDisabled: { opacity: 0.6 },
  btnPrimaryText: {
    color: colors.bgBase,
    fontSize: 15,
    fontWeight: '700',
  },
  serverWrap: { marginTop: 18 },
  serverBadge: {
    alignSelf: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgSurface,
  },
  serverText: { fontSize: 11, color: colors.textDim },
  serverEditRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  serverSaveBtn: {
    backgroundColor: colors.bgControl,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  serverSaveText: { fontSize: 13, fontWeight: '600', color: colors.textPrimary },
  spacer: { flex: 1, minHeight: 28 },
  footer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  footerText: {
    fontSize: 13,
    color: colors.textDim,
  },
  footerLink: {
    fontSize: 13,
    color: colors.accent,
    fontWeight: '600',
  },
});
