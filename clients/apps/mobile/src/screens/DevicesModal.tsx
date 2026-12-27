import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  formatDeviceAddress,
  type DiscoveredDevice,
} from '@sonus/shared';
import {
  castToTvSmart,
  connectAndHandoff,
  handoffBackToPhone,
  isAutoConnectRunning,
  mobileConnectClient,
  mobileConnectStore,
  mobileMdnsScanner,
  refreshAllDevices,
  setAutoConnectEnabled,
  startMdnsDiscovery,
  stopMdnsDiscovery,
  stopTvCastSmart,
  useMobileConnectStore,
} from '../connect/connectManager';
import { colors } from '../theme';

interface DevicesModalProps {
  visible: boolean;
  username?: string;
  userId?: string;
  onClose: () => void;
}

export function DevicesModal({
  visible,
  username,
  userId,
  onClose,
}: DevicesModalProps): React.JSX.Element {
  const mode = useMobileConnectStore((s) => s.mode);
  const status = useMobileConnectStore((s) => s.status);
  const isScanning = useMobileConnectStore((s) => s.isScanning);
  const discoveredDevices = useMobileConnectStore((s) => s.discoveredDevices);
  const activeDevice = useMobileConnectStore((s) => s.activeDevice);
  const receiverName = useMobileConnectStore((s) => s.receiverName);
  const remoteState = useMobileConnectStore((s) => s.remoteState);
  const error = useMobileConnectStore((s) => s.error);

  const [castingTvId, setCastingTvId] = useState<string | null>(null);
  const [autoConnectOn, setAutoConnectOn] = useState<boolean>(() => isAutoConnectRunning());
  const [localError, setLocalError] = useState<string | null>(null);

  const activeCastDevice = mode === 'remote' ? (remoteState?.activeCastDevice ?? null) : null;

  useEffect(() => {
    if (!visible) {
      if (!isAutoConnectRunning()) {
        stopMdnsDiscovery();
      }
      return;
    }
    setLocalError(null);
    setCastingTvId(null);
    setAutoConnectOn(isAutoConnectRunning());
    mobileConnectStore.getState().clearMessages();
    if (mobileMdnsScanner.isNativeAvailable()) {
      startMdnsDiscovery(true);
    }
    if (mobileConnectClient.isSocketLinked()) {
      mobileConnectClient.refreshRemoteDevices();
    }
    return () => {
      if (!isAutoConnectRunning()) {
        stopMdnsDiscovery();
      }
    };
  }, [visible]);

  const handleRefresh = () => {
    setLocalError(null);
    mobileConnectStore.getState().clearMessages();
    refreshAllDevices();
  };

  const handleToggleAutoConnect = (nextValue: boolean) => {
    setAutoConnectOn(nextValue);
    setAutoConnectEnabled(nextValue, userId, username);
  };

  const handleSelectSonusDevice = async (device: DiscoveredDevice) => {
    setLocalError(null);
    const isConnectedHere =
      mode === 'remote' &&
      activeDevice !== null &&
      activeDevice.host === device.host &&
      activeDevice.port === device.port;

    // If connected to this PC and currently casting to a TV -> stop TV cast so PC plays directly
    if (isConnectedHere) {
      if (activeCastDevice) {
        stopTvCastSmart();
        onClose();
      }
      return;
    }

    try {
      await connectAndHandoff(device, username, userId);
      onClose();
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Nie udało się połączyć z urządzeniem');
    }
  };

  const handleDisconnectDesktop = () => {
    setLocalError(null);
    if (activeCastDevice) {
      stopTvCastSmart();
    }
    mobileConnectClient.disconnect('Rozłączono ze zdalnym urządzeniem.');
  };

  const handleSelectTv = async (tv: DiscoveredDevice) => {
    setLocalError(null);
    if (activeCastDevice?.id === tv.id) {
      stopTvCastSmart();
      return;
    }
    setCastingTvId(tv.id);
    try {
      await castToTvSmart(tv, username, userId);
      onClose();
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Nie udało się wysłać dźwięku na telewizor'
      );
    } finally {
      setCastingTvId(null);
    }
  };

  const handleBackToPhone = async () => {
    await handoffBackToPhone();
    onClose();
  };

  const isBusy = status === 'connecting' || status === 'awaiting_approval' || castingTvId !== null;
  const displayedError = localError || error;

  const sonusDevices = useMemo(
    () =>
      discoveredDevices.filter(
        (d) =>
          (!d.kind || d.kind === 'sonus') &&
          (!userId || !d.userId || d.userId === userId)
      ),
    [discoveredDevices, userId]
  );

  // Merge TVs discovered by Desktop (DLNA + Chromecast) with locally scanned Google Cast TVs
  const tvDevices = useMemo(() => {
    const byKey = new Map<string, DiscoveredDevice>();
    for (const tv of remoteState?.nearbyTvs ?? []) {
      if (tv.kind === 'chromecast' || tv.kind === 'dlna') {
        byKey.set(tv.id, tv);
      }
    }
    for (const tv of discoveredDevices) {
      if (tv.kind === 'chromecast' || tv.kind === 'dlna') {
        const dup = Array.from(byKey.values()).some(
          (existing) => existing.id === tv.id || (existing.host === tv.host && existing.kind === tv.kind)
        );
        if (!dup) {
          byKey.set(tv.id, tv);
        }
      }
    }
    return Array.from(byKey.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [discoveredDevices, remoteState?.nearbyTvs]);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <TouchableOpacity style={styles.backdropTap} activeOpacity={1} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.handle} />

          <View style={styles.headerRow}>
            <Text style={styles.title}>Odtwarzaj na</Text>
            <View style={styles.headerActions}>
              <TouchableOpacity
                style={styles.refreshBtn}
                onPress={handleRefresh}
                disabled={isBusy}
              >
                <Text style={styles.refreshText}>
                  {isScanning ? 'Skanuję…' : 'Odśwież'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
                <Text style={styles.closeText}>✕</Text>
              </TouchableOpacity>
            </View>
          </View>

          {displayedError ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{displayedError}</Text>
            </View>
          ) : null}

          <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
            {/* Local phone */}
            <TouchableOpacity
              style={[styles.deviceRow, mode === 'local' && styles.deviceRowActive]}
              disabled={mode === 'local' || isBusy}
              onPress={() => void handleBackToPhone()}
            >
              <View style={styles.deviceIconCircle}>
                <Text style={styles.deviceIconText}>📱</Text>
              </View>
              <View style={styles.deviceInfo}>
                <Text
                  style={[
                    styles.deviceName,
                    mode === 'local' && { color: colors.accent },
                  ]}
                >
                  Ten telefon
                </Text>
                <Text style={styles.deviceSub}>
                  {mode === 'local'
                    ? 'Odtwarza teraz lokalnie'
                    : 'Dotknij, aby przełączyć dźwięk tutaj'}
                </Text>
              </View>
              {mode === 'local' ? <View style={styles.activeDot} /> : null}
            </TouchableOpacity>

            {/* Smart TVs & Speakers (DLNA + Chromecast) */}
            <Text style={styles.sectionKicker}>TELEWIZORY I GŁOŚNIKI W SIECI</Text>
            {tvDevices.length === 0 ? (
              <Text style={styles.hintText}>
                {isScanning
                  ? 'Szukam telewizorów w sieci Wi-Fi…'
                  : mode === 'remote'
                    ? 'Nie znaleziono telewizorów w sieci Wi-Fi. Upewnij się, że TV jest włączony i kliknij Odśwież.'
                    : 'Nie wykryto jeszcze telewizorów. Otwórz Sonus Desktop w tej samej sieci Wi-Fi i kliknij Odśwież.'}
              </Text>
            ) : (
              tvDevices.map((tv) => {
                const isActiveTv = activeCastDevice?.id === tv.id;
                const isSendingTv = castingTvId === tv.id;
                const tvKindLabel =
                  tv.kind === 'chromecast' ? 'Google Cast' : 'Smart TV (DLNA)';
                return (
                  <TouchableOpacity
                    key={tv.id}
                    style={[styles.deviceRow, isActiveTv && styles.deviceRowActive]}
                    disabled={isBusy && !isActiveTv}
                    onPress={() => void handleSelectTv(tv)}
                  >
                    <View style={styles.deviceIconCircle}>
                      <Text style={styles.deviceIconText}>📺</Text>
                    </View>
                    <View style={styles.deviceInfo}>
                      <Text
                        style={[
                          styles.deviceName,
                          isActiveTv && { color: colors.accent },
                        ]}
                        numberOfLines={1}
                      >
                        {tv.name}
                      </Text>
                      <Text style={styles.deviceSub} numberOfLines={1}>
                        {isActiveTv
                          ? 'Odtwarza dźwięk z Sonus (dotknij, aby zatrzymać)'
                          : `${tvKindLabel}${tv.model ? ` · ${tv.model}` : ''}`}
                      </Text>
                    </View>
                    {isActiveTv ? (
                      <View style={styles.activeDot} />
                    ) : isSendingTv ? (
                      <ActivityIndicator size="small" color={colors.accent} />
                    ) : (
                      <Text style={styles.connectAction}>Wyślij</Text>
                    )}
                  </TouchableOpacity>
                );
              })
            )}

            {/* Sonus apps in the same Wi-Fi */}
            <Text style={styles.sectionKicker}>APLIKACJE SONUS W SIECI</Text>
            {sonusDevices.length === 0 ? (
              <Text style={styles.hintText}>
                {isScanning
                  ? 'Szukam urządzeń z Sonus w tej samej sieci…'
                  : 'Inne urządzenia zalogowane na Twoje konto w tej samej sieci Wi-Fi pojawią się tutaj automatycznie.'}
              </Text>
            ) : (
              sonusDevices.map((dev) => {
                const isLinkedHere =
                  status === 'connected' &&
                  activeDevice !== null &&
                  activeDevice.host === dev.host &&
                  activeDevice.port === dev.port;
                const isConnectedHere = mode === 'remote' && isLinkedHere;
                const isPlayingOnPc = isConnectedHere && !activeCastDevice;
                const isConnectingHere =
                  (status === 'connecting' || status === 'awaiting_approval') &&
                  activeDevice !== null &&
                  activeDevice.host === dev.host &&
                  activeDevice.port === dev.port;

                return (
                  <View
                    key={dev.id}
                    style={[styles.deviceRow, isPlayingOnPc && styles.deviceRowActive]}
                  >
                    <TouchableOpacity
                      style={styles.deviceRowMain}
                      disabled={isBusy || isPlayingOnPc}
                      onPress={() => void handleSelectSonusDevice(dev)}
                    >
                      <View style={styles.deviceIconCircle}>
                        <Text style={styles.deviceIconText}>💻</Text>
                      </View>
                      <View style={styles.deviceInfo}>
                        <Text
                          style={[
                            styles.deviceName,
                            isPlayingOnPc && { color: colors.accent },
                          ]}
                          numberOfLines={1}
                        >
                          {isLinkedHere && receiverName ? receiverName : dev.name}
                        </Text>
                        <Text style={styles.deviceSub} numberOfLines={1}>
                          {isPlayingOnPc
                            ? 'Odtwarza teraz · połączono po Wi-Fi'
                            : isConnectedHere && activeCastDevice
                              ? 'Połączono (wysyła na TV) · dotknij, aby grać tu'
                              : isLinkedHere
                                ? 'Połączono po Wi-Fi · dotknij, aby przełączyć tutaj'
                                : isConnectingHere
                                  ? 'Łączenie…'
                                  : `Sonus · ${formatDeviceAddress(dev.host, dev.port)}`}
                        </Text>
                      </View>
                    </TouchableOpacity>

                    {isLinkedHere ? (
                      <View style={styles.connectedActions}>
                        {isPlayingOnPc ? <View style={styles.activeDot} /> : null}
                        {!isPlayingOnPc ? (
                          <TouchableOpacity
                            disabled={isBusy}
                            onPress={() => void handleSelectSonusDevice(dev)}
                          >
                            <Text style={styles.connectAction}>Przełącz</Text>
                          </TouchableOpacity>
                        ) : null}
                        <TouchableOpacity
                          style={styles.disconnectBtn}
                          onPress={handleDisconnectDesktop}
                        >
                          <Text style={styles.disconnectBtnText}>Rozłącz</Text>
                        </TouchableOpacity>
                      </View>
                    ) : isConnectingHere ? (
                      <ActivityIndicator size="small" color={colors.accent} />
                    ) : (
                      <TouchableOpacity
                        disabled={isBusy}
                        onPress={() => void handleSelectSonusDevice(dev)}
                      >
                        <Text style={styles.connectAction}>Połącz</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                );
              })
            )}

            {/* Auto-connect Wi-Fi switch (parity with Desktop discoverability switch) */}
            <View style={styles.toggleRow}>
              <Text style={styles.toggleLabel}>Automatyczne łączenie w sieci Wi-Fi</Text>
              <Switch
                value={autoConnectOn}
                onValueChange={handleToggleAutoConnect}
                trackColor={{ false: colors.bgControl, true: colors.accent }}
                thumbColor={colors.textPrimary}
              />
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 10, 13, 0.68)',
    justifyContent: 'flex-end',
  },
  backdropTap: { flex: 1 },
  sheet: {
    backgroundColor: colors.bgSurface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 22,
    paddingTop: 10,
    paddingBottom: 28,
    maxHeight: '84%',
  },
  handle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.borderPill,
    alignSelf: 'center',
    marginBottom: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  refreshBtn: {
    borderWidth: 1,
    borderColor: colors.borderPill,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  refreshText: {
    fontSize: 12,
    color: colors.textSecondary,
    fontWeight: '600',
  },
  closeBtn: { padding: 6 },
  closeText: { fontSize: 16, color: colors.textDim },
  errorBox: {
    padding: 11,
    borderRadius: 10,
    backgroundColor: 'rgba(229, 100, 90, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(229, 100, 90, 0.35)',
    marginBottom: 10,
  },
  errorText: { fontSize: 12, color: '#F39A93' },
  scroll: { flexGrow: 0 },
  sectionKicker: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textSubtle,
    letterSpacing: 0.6,
    marginTop: 16,
    marginBottom: 6,
  },
  deviceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 6,
    borderRadius: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#232230',
  },
  deviceRowActive: {
    backgroundColor: 'rgba(255, 106, 61, 0.08)',
  },
  deviceRowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  deviceIconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.bgControl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deviceIconText: { fontSize: 17 },
  deviceInfo: { flex: 1 },
  deviceName: { fontSize: 14, fontWeight: '600', color: colors.textPrimary },
  deviceSub: { fontSize: 12, color: colors.textDim, marginTop: 2 },
  activeDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: colors.success,
  },
  connectedActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  disconnectBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(229, 100, 90, 0.45)',
    backgroundColor: 'rgba(229, 100, 90, 0.14)',
  },
  disconnectBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#F39A93',
  },
  connectAction: { fontSize: 12, color: colors.accent, fontWeight: '700' },
  hintText: { fontSize: 12, color: colors.textDim, lineHeight: 17, paddingVertical: 6 },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#232230',
  },
  toggleLabel: {
    fontSize: 13,
    color: colors.textSecondary,
    fontWeight: '500',
  },
});
