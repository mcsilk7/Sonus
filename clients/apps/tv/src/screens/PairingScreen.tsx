import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, Text, View } from 'react-native';
import type { AuthResponse, DeviceCodeResponse } from '@sonus/shared';
import { QrCodeMatrix } from '../components/QrCodeMatrix';
import { TvFocusable } from '../components/TvFocusable';
import { tvApiClient } from '../lib/sonus';
import { tvColors } from '../theme';

interface PairingScreenProps {
  onAuthenticated: (auth: AuthResponse) => void;
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function PairingScreen({ onAuthenticated }: PairingScreenProps): React.JSX.Element {
  const [deviceInfo, setDeviceInfo] = useState<DeviceCodeResponse | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const onAuthRef = useRef(onAuthenticated);
  onAuthRef.current = onAuthenticated;

  const requestNewCode = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await tvApiClient.requestDeviceCode();
      if (!mountedRef.current) {
        return;
      }
      setDeviceInfo(res);
      setSecondsLeft(res.expiresIn || 300);
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }
      setError(
        err instanceof Error
          ? err.message
          : 'Nie udało się połączyć z serwerem Sonus. Sprawdź połączenie z siecią.'
      );
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void requestNewCode();
    return () => {
      mountedRef.current = false;
    };
  }, [requestNewCode]);

  // Countdown timer & auto-refresh when code expires
  useEffect(() => {
    if (!deviceInfo) {
      return;
    }
    const timer = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          void requestNewCode();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [deviceInfo, requestNewCode]);

  // Poll backend every 3 seconds until user approves on Phone or Desktop
  useEffect(() => {
    if (!deviceInfo?.deviceCode) {
      return;
    }
    let cancelled = false;
    const pollMs = Math.max(3, deviceInfo.interval || 3) * 1000;

    const timer = setInterval(() => {
      void (async () => {
        if (cancelled) {
          return;
        }
        try {
          const outcome = await tvApiClient.pollDeviceToken(deviceInfo.deviceCode);
          if (cancelled || !mountedRef.current) {
            return;
          }
          if (outcome.status === 'approved') {
            cancelled = true;
            onAuthRef.current(outcome.auth);
          } else if (outcome.status === 'expired') {
            cancelled = true;
            void requestNewCode();
          } else if (outcome.expiresIn > 0) {
            setSecondsLeft(outcome.expiresIn);
          }
        } catch {
          // Transient network error — keep polling until expiration
        }
      })();
    }, pollMs);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [deviceInfo, requestNewCode]);

  const qrValue = deviceInfo
    ? `sonus://tv/activate?code=${deviceInfo.userCode}`
    : '';

  return (
    <View style={styles.root}>
      {/* Left column: branding, 3-step guide, giant PIN */}
      <View style={styles.leftCol}>
        <View style={styles.brandRow}>
          <Image
            source={require('../../assets/icon.png')}
            style={styles.logo}
            resizeMode="contain"
          />
          <View>
            <Text style={styles.brandName}>Sonus TV</Text>
            <Text style={styles.brandTag}>Twoja muzyka na dużym ekranie</Text>
          </View>
        </View>

        <Text style={styles.heading}>Połącz telewizor z kontem</Text>

        <View style={styles.steps}>
          <Text style={styles.stepText}>
            1. Otwórz aplikację <Text style={styles.bold}>Sonus</Text> na telefonie lub komputerze
          </Text>
          <Text style={styles.stepText}>
            2. Wejdź w <Text style={styles.bold}>Ustawienia → Połącz telewizor</Text>
          </Text>
          <Text style={styles.stepText}>
            3. Wpisz poniższy kod lub zeskanuj kod QR telefonem
          </Text>
        </View>

        {loading && !deviceInfo ? (
          <View style={styles.pinBox}>
            <ActivityIndicator size="large" color={tvColors.accent} />
            <Text style={styles.statusText}>Generowanie kodu parowania…</Text>
          </View>
        ) : error ? (
          <View style={styles.pinBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : deviceInfo ? (
          <View style={styles.pinBox}>
            <Text style={styles.pinLabel}>KOD PAROWANIA</Text>
            <Text style={styles.pinCode}>{deviceInfo.userCode}</Text>
            <View style={styles.pollRow}>
              <View style={styles.pollDot} />
              <Text style={styles.timerText}>
                Oczekiwanie na zatwierdzenie · wygasa za {formatCountdown(secondsLeft)}
              </Text>
            </View>
          </View>
        ) : null}

        <View style={styles.actions}>
          <TvFocusable
            hasTVPreferredFocus
            style={styles.refreshBtn}
            onPress={() => void requestNewCode()}
          >
            {(focused) => (
              <Text style={[styles.refreshBtnText, focused && { color: tvColors.bgBase }]}>
                Wygeneruj nowy kod
              </Text>
            )}
          </TvFocusable>
        </View>
      </View>

      {/* Right column: scannable QR code */}
      <View style={styles.rightCol}>
        <View style={styles.qrCard}>
          {deviceInfo ? (
            <>
              <QrCodeMatrix value={qrValue} size={270} />
              <Text style={styles.qrCaption}>Zeskanuj aparatem w telefonie</Text>
              <Text style={styles.qrUri} numberOfLines={1}>
                {deviceInfo.verificationUri}
              </Text>
            </>
          ) : (
            <View style={styles.qrPlaceholder}>
              <ActivityIndicator size="large" color={tvColors.accent} />
            </View>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: tvColors.bgBase,
    paddingHorizontal: 64,
    paddingVertical: 44,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 48,
  },
  leftCol: {
    flex: 1.25,
    justifyContent: 'center',
  },
  rightCol: {
    flex: 0.85,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    marginBottom: 24,
  },
  logo: {
    width: 56,
    height: 56,
    borderRadius: 14,
  },
  brandName: {
    fontSize: 28,
    fontWeight: '800',
    color: tvColors.textPrimary,
    letterSpacing: 0.4,
  },
  brandTag: {
    fontSize: 15,
    color: tvColors.textSecondary,
  },
  heading: {
    fontSize: 36,
    fontWeight: '800',
    color: tvColors.textPrimary,
    marginBottom: 18,
  },
  steps: {
    gap: 10,
    marginBottom: 28,
  },
  stepText: {
    fontSize: 18,
    lineHeight: 26,
    color: tvColors.textSecondary,
  },
  bold: {
    fontWeight: '700',
    color: tvColors.textPrimary,
  },
  pinBox: {
    backgroundColor: tvColors.bgSurface,
    borderWidth: 1,
    borderColor: tvColors.borderSubtle,
    borderRadius: 22,
    paddingVertical: 24,
    paddingHorizontal: 32,
    marginBottom: 24,
  },
  pinLabel: {
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 2,
    color: tvColors.accent,
    marginBottom: 6,
  },
  pinCode: {
    fontSize: 64,
    fontWeight: '800',
    letterSpacing: 10,
    color: tvColors.textPrimary,
    fontFamily: 'monospace',
  },
  pollRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 12,
  },
  pollDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: tvColors.online,
  },
  timerText: {
    fontSize: 16,
    color: tvColors.textSecondary,
  },
  statusText: {
    fontSize: 18,
    color: tvColors.textSecondary,
    marginTop: 12,
  },
  errorText: {
    fontSize: 18,
    color: tvColors.danger,
  },
  actions: {
    flexDirection: 'row',
    gap: 16,
  },
  refreshBtn: {
    backgroundColor: tvColors.bgCard,
    paddingVertical: 14,
    paddingHorizontal: 28,
    borderRadius: 999,
  },
  refreshBtnText: {
    fontSize: 17,
    fontWeight: '700',
    color: tvColors.textPrimary,
  },
  qrCard: {
    backgroundColor: tvColors.bgSurface,
    borderWidth: 1,
    borderColor: tvColors.borderSubtle,
    borderRadius: 28,
    padding: 28,
    alignItems: 'center',
    width: 340,
  },
  qrPlaceholder: {
    width: 270,
    height: 270,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrCaption: {
    marginTop: 18,
    fontSize: 17,
    fontWeight: '700',
    color: tvColors.textPrimary,
  },
  qrUri: {
    marginTop: 6,
    fontSize: 12,
    color: tvColors.textMuted,
    maxWidth: 290,
  },
});
