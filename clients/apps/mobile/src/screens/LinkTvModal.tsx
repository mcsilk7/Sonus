import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { extractDeviceUserCode, SonusApiError } from '@sonus/shared';
import { mobileApiClient } from '../lib/sonus';
import { colors } from '../theme';

interface LinkTvModalProps {
  visible: boolean;
  initialCode?: string;
  onClose: () => void;
  onApproved?: (userCode: string) => void;
}

export function LinkTvModal({
  visible,
  initialCode = '',
  onClose,
  onApproved,
}: LinkTvModalProps): React.JSX.Element {
  const [codeInput, setCodeInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [approvedCode, setApprovedCode] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) {
      return;
    }
    setCodeInput(initialCode ? extractDeviceUserCode(initialCode) : '');
    setError(null);
    setApprovedCode(null);
  }, [initialCode, visible]);

  const normalized = extractDeviceUserCode(codeInput);
  const isCodeComplete = normalized.replace('-', '').length === 6;

  const handleApprove = async () => {
    if (!isCodeComplete || submitting) {
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await mobileApiClient.approveDeviceCode(normalized);
      setApprovedCode(res.userCode);
      onApproved?.(res.userCode);
    } catch (err) {
      if (err instanceof SonusApiError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Nie udało się zatwierdzić kodu. Sprawdź kod wyświetlony na telewizorze.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => {
        if (!submitting) onClose();
      }}
    >
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <TouchableOpacity
          style={styles.backdropTap}
          activeOpacity={1}
          onPress={() => {
            if (!submitting) onClose();
          }}
        />

        <View style={styles.card}>
          <View style={styles.iconCircle}>
            <View style={styles.tvScreen} />
            <View style={styles.tvStand} />
          </View>

          <Text style={styles.title}>
            {approvedCode ? 'Telewizor połączony!' : 'Połącz telewizor'}
          </Text>

          {approvedCode ? (
            <>
              <Text style={styles.desc}>
                Kod {approvedCode} został zatwierdzony. Sonus TV zaloguje się automatycznie za
                chwilę i pojawi się w menu „Odtwarzaj na”.
              </Text>
              <TouchableOpacity style={styles.primaryBtn} onPress={onClose}>
                <Text style={styles.primaryBtnText}>Gotowe</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <Text style={styles.desc}>
                Wpisz 6-znakowy kod z ekranu telewizora lub wklej link z kodu QR:
              </Text>

              <TextInput
                style={styles.pinInput}
                value={codeInput}
                onChangeText={(text) => {
                  setCodeInput(extractDeviceUserCode(text));
                  if (error) setError(null);
                }}
                placeholder="K7M-9P2"
                placeholderTextColor="#5C5B6E"
                autoCapitalize="characters"
                autoCorrect={false}
                autoFocus
                editable={!submitting}
                returnKeyType="done"
                onSubmitEditing={() => void handleApprove()}
              />

              {error ? <Text style={styles.errorText}>{error}</Text> : null}

              <View style={styles.btnRow}>
                <TouchableOpacity
                  style={styles.secondaryBtn}
                  disabled={submitting}
                  onPress={onClose}
                >
                  <Text style={styles.secondaryBtnText}>Anuluj</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.primaryBtn,
                    { flex: 1 },
                    (!isCodeComplete || submitting) && { opacity: 0.45 },
                  ]}
                  disabled={!isCodeComplete || submitting}
                  onPress={() => void handleApprove()}
                >
                  {submitting ? (
                    <ActivityIndicator size="small" color={colors.bgBase} />
                  ) : (
                    <Text style={styles.primaryBtnText}>Zatwierdź</Text>
                  )}
                </TouchableOpacity>
              </View>
            </>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 9, 14, 0.74)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  backdropTap: {
    ...StyleSheet.absoluteFillObject,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: '#1B1A22',
    borderRadius: 24,
    borderWidth: 1,
    borderColor: '#2E2D3D',
    padding: 24,
    alignItems: 'center',
  },
  iconCircle: {
    width: 56,
    height: 56,
    borderRadius: 18,
    backgroundColor: 'rgba(255, 106, 61, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 106, 61, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  tvScreen: {
    width: 24,
    height: 16,
    borderRadius: 3,
    borderWidth: 2,
    borderColor: colors.accent,
  },
  tvStand: {
    width: 14,
    height: 2,
    borderRadius: 1,
    backgroundColor: colors.accent,
    marginTop: 2.5,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 8,
  },
  desc: {
    fontSize: 13.5,
    lineHeight: 20,
    color: colors.textSecondary,
    textAlign: 'center',
    marginBottom: 16,
  },
  pinInput: {
    width: '100%',
    backgroundColor: colors.bgBase,
    borderWidth: 1,
    borderColor: '#363448',
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 16,
    color: colors.textPrimary,
    fontSize: 24,
    fontWeight: '700',
    letterSpacing: 4,
    textAlign: 'center',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    marginBottom: 12,
  },
  errorText: {
    color: '#e5645a',
    fontSize: 13,
    textAlign: 'center',
    marginBottom: 12,
  },
  btnRow: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
    marginTop: 4,
  },
  secondaryBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: 999,
    backgroundColor: '#262533',
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    color: colors.textPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  primaryBtn: {
    width: '100%',
    paddingVertical: 13,
    borderRadius: 999,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    color: colors.bgBase,
    fontSize: 14,
    fontWeight: '700',
  },
});
