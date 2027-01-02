import React, { useEffect, useState } from 'react';
import {
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { formatBytes, type User } from '@sonus/shared';
import { useMobileConnectStore } from '../connect/connectManager';
import { useMobileOfflineStore, useMobilePlayerStore } from '../lib/sonus';
import { colors } from '../theme';

interface ProfileScreenProps {
  user: User;
  likedCount: number;
  playlistCount: number;
  historyCount: number;
  topArtists: string[];
  onBack: () => void;
  onOpenSettings: () => void;
  onOpenDownloads?: () => void;
  onOpenLinkTv?: () => void;
  onLogout: () => void;
}

export function ProfileScreen({
  user,
  likedCount,
  playlistCount,
  historyCount,
  topArtists,
  onBack,
  onOpenSettings,
  onOpenDownloads,
  onOpenLinkTv,
  onLogout,
}: ProfileScreenProps): React.JSX.Element {
  const storageUsage = useMobileOfflineStore((s) => s.storageUsage);
  const initial = (user.username || user.email || 'S').slice(0, 1).toUpperCase();

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.topBar}>
        <TouchableOpacity style={styles.iconBtn} onPress={onBack}>
          <Text style={styles.topIcon}>‹</Text>
        </TouchableOpacity>
        <Text style={styles.topTitle}>Profil</Text>
        <TouchableOpacity style={styles.iconBtn} onPress={onOpenSettings}>
          <Text style={styles.gearIcon}>⚙</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.profileHead}>
          <View style={styles.avatarLg}>
            <Text style={styles.avatarText}>{initial}</Text>
          </View>
          <View style={styles.centerText}>
            <Text style={styles.name}>{user.username}</Text>
            <Text style={styles.email}>{user.email}</Text>
          </View>
        </View>

        <View style={styles.statsRow}>
          <View style={styles.statCell}>
            <Text style={styles.statVal}>{likedCount}</Text>
            <Text style={styles.statLabel}>Ulubione</Text>
          </View>
          <View style={styles.statCell}>
            <Text style={styles.statVal}>{playlistCount}</Text>
            <Text style={styles.statLabel}>Playlisty</Text>
          </View>
          <View style={styles.statCell}>
            <Text style={styles.statVal}>{historyCount}</Text>
            <Text style={styles.statLabel}>Odsłuchania</Text>
          </View>
        </View>

        {topArtists.length > 0 ? (
          <View style={styles.block}>
            <Text style={styles.sectionLabel}>TWOI ARTYŚCI</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8 }}>
              <View style={styles.artistsRow}>
                {topArtists.slice(0, 6).map((artist) => (
                  <View key={artist} style={styles.artistItem}>
                    <View style={styles.artistAvatar}>
                      <Text style={styles.artistInitial}>{artist.slice(0, 1).toUpperCase()}</Text>
                    </View>
                    <Text style={styles.artistName} numberOfLines={1}>
                      {artist}
                    </Text>
                  </View>
                ))}
              </View>
            </ScrollView>
          </View>
        ) : null}

        <View style={styles.block}>
          <Text style={styles.sectionLabel}>USTAWIENIA</Text>
          {onOpenLinkTv ? (
            <TouchableOpacity style={styles.row} onPress={onOpenLinkTv}>
              <Text style={styles.rowLabel}>Połącz telewizor (Sonus TV)</Text>
              <Text style={styles.chev}>›</Text>
            </TouchableOpacity>
          ) : null}
          {onOpenDownloads ? (
            <TouchableOpacity style={styles.row} onPress={onOpenDownloads}>
              <Text style={styles.rowLabel}>Pobrane utwory (Offline)</Text>
              <Text style={styles.rowVal}>
                {storageUsage.trackCount} · {formatBytes(storageUsage.totalBytes)} ›
              </Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity style={styles.row} onPress={onOpenSettings}>
            <Text style={styles.rowLabel}>Tryb Offline i ustawienia odtwarzania</Text>
            <Text style={styles.chev}>›</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.row, styles.rowLast]} onPress={onLogout}>
            <Text style={styles.logoutText}>Wyloguj się</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

interface SettingsScreenProps {
  onBack: () => void;
  onOpenLinkTv?: () => void;
  onLogout: () => void;
}

export function SettingsScreen({
  onBack,
  onOpenLinkTv,
  onLogout,
}: SettingsScreenProps): React.JSX.Element {
  const shuffle = useMobilePlayerStore((s) => s.shuffle);
  const repeatMode = useMobilePlayerStore((s) => s.repeatMode);
  const autoplayEnabled = useMobilePlayerStore((s) => s.autoplayEnabled);
  const toggleShuffle = useMobilePlayerStore((s) => s.toggleShuffle);
  const cycleRepeatMode = useMobilePlayerStore((s) => s.cycleRepeatMode);
  const toggleAutoplay = useMobilePlayerStore((s) => s.toggleAutoplay);

  const isSonusConnectActive = useMobileConnectStore((s) => s.isRemoteControlling);

  const isOnline = useMobileOfflineStore((s) => s.isOnline);
  const manualOfflineMode = useMobileOfflineStore((s) => s.manualOfflineMode);
  const storageUsage = useMobileOfflineStore((s) => s.storageUsage);
  const pendingHistoryEvents = useMobileOfflineStore((s) => s.pendingHistoryEvents);
  const isSyncingHistory = useMobileOfflineStore((s) => s.isSyncingHistory);
  const setManualOfflineMode = useMobileOfflineStore((s) => s.setManualOfflineMode);
  const syncPendingHistory = useMobileOfflineStore((s) => s.syncPendingHistory);
  const clearAllDownloads = useMobileOfflineStore((s) => s.clearAllDownloads);
  const refreshStorageUsage = useMobileOfflineStore((s) => s.refreshStorageUsage);

  const [notice, setNotice] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    void refreshStorageUsage();
  }, [refreshStorageUsage]);

  const isEffectiveOffline = !isOnline || manualOfflineMode;
  const audioPct =
    storageUsage.totalBytes > 0
      ? Math.round((storageUsage.audioBytes / storageUsage.totalBytes) * 100)
      : 0;

  const handleToggleOffline = async () => {
    const next = !manualOfflineMode;
    if (next && isSonusConnectActive) {
      setNotice(
        'Tryb Offline jest niedostępny, gdy aktywne jest połączenie Sonus Connect. Najpierw rozłącz urządzenie.'
      );
      return;
    }
    setNotice(null);
    await setManualOfflineMode(next);
  };

  const handleSyncNow = async () => {
    if (isEffectiveOffline) {
      setNotice('Połącz się z internetem i wyłącz Tryb Offline, aby zsynchronizować historię.');
      return;
    }
    const synced = await syncPendingHistory();
    setNotice(
      synced > 0
        ? `Zsynchronizowano ${synced} odsłuchań offline z AI.`
        : 'Brak zaległych odsłuchań do wysłania.'
    );
  };

  const handleClearAll = async () => {
    await clearAllDownloads();
    setConfirmClear(false);
    setNotice('Usunięto wszystkie pobrane pliki z pamięci telefonu.');
  };

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.topBar}>
        <TouchableOpacity style={styles.iconBtn} onPress={onBack}>
          <Text style={styles.topIcon}>‹</Text>
        </TouchableOpacity>
        <Text style={styles.topTitle}>Ustawienia</Text>
        <View style={styles.iconBtn} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {notice ? (
          <View style={styles.noticeBox}>
            <Text style={styles.noticeText}>{notice}</Text>
          </View>
        ) : null}

        {onOpenLinkTv ? (
          <>
            <Text style={styles.sectionLabel}>SONUS TV</Text>
            <TouchableOpacity
              style={[styles.row, isEffectiveOffline && { opacity: 0.45 }]}
              disabled={isEffectiveOffline}
              onPress={onOpenLinkTv}
            >
              <View style={{ flex: 1, paddingRight: 12 }}>
                <Text style={styles.rowLabel}>Połącz telewizor</Text>
                <Text style={styles.rowHint}>
                  Wpisz 6-znakowy kod PIN z ekranu TV lub wklej link z kodu QR
                </Text>
              </View>
              <Text style={styles.chev}>›</Text>
            </TouchableOpacity>
          </>
        ) : null}

        <Text style={[styles.sectionLabel, onOpenLinkTv ? { marginTop: 22 } : undefined]}>
          TRYB OFFLINE I PAMIĘĆ
        </Text>
        <TouchableOpacity style={styles.row} onPress={() => void handleToggleOffline()}>
          <View style={{ flex: 1, paddingRight: 12 }}>
            <Text style={styles.rowLabel}>Tryb Offline</Text>
            <Text style={styles.rowHint}>
              {isSonusConnectActive
                ? 'Niedostępny podczas aktywnego Sonus Connect'
                : isOnline
                  ? 'Sieć dostępna · graj tylko pobrane utwory'
                  : 'Brak połączenia z internetem'}
            </Text>
          </View>
          <View
            style={[
              styles.switchTrack,
              manualOfflineMode ? styles.switchOn : styles.switchOff,
              isSonusConnectActive && !manualOfflineMode && { opacity: 0.4 },
            ]}
          >
            <View style={styles.knob} />
          </View>
        </TouchableOpacity>

        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Text style={styles.rowLabel}>Historia offline (AI)</Text>
            <Text style={styles.rowHint}>
              Oczekujące wpisy: {pendingHistoryEvents.length}
            </Text>
          </View>
          <TouchableOpacity
            style={[
              styles.inlineBtn,
              (isSyncingHistory || isEffectiveOffline || pendingHistoryEvents.length === 0) && {
                opacity: 0.45,
              },
            ]}
            disabled={isSyncingHistory || isEffectiveOffline || pendingHistoryEvents.length === 0}
            onPress={() => void handleSyncNow()}
          >
            <Text style={styles.inlineBtnText}>
              {isSyncingHistory ? 'Wysyłanie…' : 'Synchronizuj'}
            </Text>
          </TouchableOpacity>
        </View>

        <View style={styles.storageCard}>
          <View style={styles.storageTop}>
            <Text style={styles.rowLabel}>Zajęte miejsce</Text>
            <Text style={styles.storageVal}>
              {formatBytes(storageUsage.totalBytes)} ({storageUsage.trackCount})
            </Text>
          </View>
          <View style={styles.storageBar}>
            <View style={[styles.storageBarFill, { width: `${audioPct}%` }]} />
          </View>
          <Text style={styles.rowHint}>
            Audio: {formatBytes(storageUsage.audioBytes)} · Okładki:{' '}
            {formatBytes(storageUsage.coverBytes)}
          </Text>

          {!confirmClear ? (
            <TouchableOpacity
              style={[
                styles.clearBtn,
                storageUsage.totalBytes === 0 && { opacity: 0.45 },
              ]}
              disabled={storageUsage.totalBytes === 0}
              onPress={() => setConfirmClear(true)}
            >
              <Text style={styles.clearBtnText}>Wyczyść pobrane</Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.confirmRow}>
              <TouchableOpacity
                style={styles.inlineBtn}
                onPress={() => setConfirmClear(false)}
              >
                <Text style={styles.inlineBtnText}>Anuluj</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.clearBtn}
                onPress={() => void handleClearAll()}
              >
                <Text style={styles.clearBtnText}>Potwierdź usunięcie</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

        <Text style={[styles.sectionLabel, { marginTop: 22 }]}>ODTWARZANIE</Text>
        <TouchableOpacity style={styles.row} onPress={toggleAutoplay}>
          <Text style={styles.rowLabel}>Autoodtwarzanie (Autoplay AI)</Text>
          <View style={[styles.switchTrack, autoplayEnabled ? styles.switchOn : styles.switchOff]}>
            <View style={styles.knob} />
          </View>
        </TouchableOpacity>

        <TouchableOpacity style={styles.row} onPress={toggleShuffle}>
          <Text style={styles.rowLabel}>Odtwarzanie losowe</Text>
          <View style={[styles.switchTrack, shuffle ? styles.switchOn : styles.switchOff]}>
            <View style={styles.knob} />
          </View>
        </TouchableOpacity>

        <TouchableOpacity style={styles.row} onPress={cycleRepeatMode}>
          <Text style={styles.rowLabel}>Tryb powtarzania</Text>
          <Text style={styles.rowVal}>
            {repeatMode === 'OFF' ? 'Wyłączone' : repeatMode === 'ALL' ? 'Kolejka' : 'Jeden utwór'}
          </Text>
        </TouchableOpacity>

        <Text style={[styles.sectionLabel, { marginTop: 22 }]}>OGÓLNE</Text>
        <View style={styles.row}>
          <Text style={styles.rowLabel}>Wygląd</Text>
          <Text style={styles.rowVal}>Ciemny</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.rowLabel}>O aplikacji</Text>
          <Text style={styles.rowVal}>Sonus v1.0.4</Text>
        </View>
        <TouchableOpacity style={[styles.row, styles.rowLast]} onPress={onLogout}>
          <Text style={styles.logoutText}>Wyloguj się</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bgBase },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  iconBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topIcon: { fontSize: 28, color: colors.textPrimary, lineHeight: 30 },
  gearIcon: { fontSize: 20, color: colors.textPrimary },
  topTitle: { fontSize: 17, fontWeight: '700', color: colors.textPrimary },
  content: { paddingHorizontal: 24, paddingBottom: 48 },
  noticeBox: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: colors.accentSurface,
    borderWidth: 1,
    borderColor: colors.accentBorder,
    marginBottom: 14,
  },
  noticeText: { fontSize: 12, color: colors.accentSoftText, lineHeight: 17 },
  profileHead: { alignItems: 'center', gap: 12, paddingVertical: 10 },
  avatarLg: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: colors.bgControl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 34, fontWeight: '700', color: colors.textPrimary },
  centerText: { alignItems: 'center' },
  name: { fontSize: 19, fontWeight: '700', color: colors.textPrimary },
  email: { fontSize: 13, color: colors.textDim, marginTop: 2 },
  statsRow: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingVertical: 16,
    marginVertical: 18,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.borderSubtle,
  },
  statCell: { alignItems: 'center' },
  statVal: { fontSize: 17, fontWeight: '700', color: colors.textPrimary },
  statLabel: { fontSize: 12, color: colors.textDim, marginTop: 2 },
  block: { marginTop: 12 },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSubtle,
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  artistsRow: { flexDirection: 'row', gap: 16 },
  artistItem: { alignItems: 'center', width: 64, gap: 6 },
  artistAvatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.bgElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  artistInitial: { fontSize: 18, fontWeight: '700', color: colors.textSecondary },
  artistName: { fontSize: 11, color: colors.textSecondary },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  rowLast: { borderBottomWidth: 0 },
  rowLabel: { fontSize: 14, color: colors.textPrimary },
  rowHint: { fontSize: 12, color: colors.textDim, marginTop: 2 },
  rowVal: { fontSize: 13, color: colors.textDim },
  chev: { fontSize: 18, color: colors.textSubtle },
  logoutText: { fontSize: 14, color: colors.danger, fontWeight: '600' },
  switchTrack: {
    width: 40,
    height: 24,
    borderRadius: 12,
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  switchOn: { backgroundColor: colors.accent, alignItems: 'flex-end' },
  switchOff: { backgroundColor: colors.bgControl, alignItems: 'flex-start' },
  knob: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.textPrimary,
  },
  inlineBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.borderPill,
  },
  inlineBtnText: { fontSize: 12, color: colors.textSecondary, fontWeight: '600' },
  storageCard: {
    marginTop: 12,
    padding: 14,
    borderRadius: 14,
    backgroundColor: colors.bgSurface,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    gap: 10,
  },
  storageTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  storageVal: { fontSize: 13, fontWeight: '700', color: colors.textPrimary },
  storageBar: {
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.bgElevated,
    overflow: 'hidden',
  },
  storageBarFill: { height: '100%', backgroundColor: colors.accent, borderRadius: 4 },
  clearBtn: {
    alignSelf: 'flex-start',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(229,100,90,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(229,100,90,0.4)',
  },
  clearBtnText: { fontSize: 12, color: colors.danger, fontWeight: '700' },
  confirmRow: { flexDirection: 'row', gap: 10, alignItems: 'center' },
});
