import React from 'react';
import {
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import type { User } from '@sonus/shared';
import { useMobilePlayerStore } from '../lib/sonus';
import { colors } from '../theme';

interface ProfileScreenProps {
  user: User;
  likedCount: number;
  playlistCount: number;
  historyCount: number;
  topArtists: string[];
  onBack: () => void;
  onOpenSettings: () => void;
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
  onLogout,
}: ProfileScreenProps): React.JSX.Element {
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
          <TouchableOpacity style={styles.row} onPress={onOpenSettings}>
            <Text style={styles.rowLabel}>Ustawienia odtwarzania</Text>
            <Text style={styles.chev}>›</Text>
          </TouchableOpacity>
          <View style={styles.row}>
            <Text style={styles.rowLabel}>Jakość dźwięku</Text>
            <Text style={styles.rowVal}>Wysoka (R2 / Stream)</Text>
          </View>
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
  onLogout: () => void;
}

export function SettingsScreen({ onBack, onLogout }: SettingsScreenProps): React.JSX.Element {
  const shuffle = useMobilePlayerStore((s) => s.shuffle);
  const repeatMode = useMobilePlayerStore((s) => s.repeatMode);
  const autoplayEnabled = useMobilePlayerStore((s) => s.autoplayEnabled);
  const toggleShuffle = useMobilePlayerStore((s) => s.toggleShuffle);
  const cycleRepeatMode = useMobilePlayerStore((s) => s.cycleRepeatMode);
  const toggleAutoplay = useMobilePlayerStore((s) => s.toggleAutoplay);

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
        <Text style={styles.sectionLabel}>ODTWARZANIE</Text>
        <TouchableOpacity style={styles.row} onPress={toggleAutoplay}>
          <Text style={styles.rowLabel}>Autoodtwarzanie (Autoplay AI)</Text>
          <View style={[styles.switchTrack, autoplayEnabled ? styles.switchOn : styles.switchOff]}>
            <View style={[styles.knob, autoplayEnabled ? styles.knobOn : styles.knobOff]} />
          </View>
        </TouchableOpacity>

        <TouchableOpacity style={styles.row} onPress={toggleShuffle}>
          <Text style={styles.rowLabel}>Odtwarzanie losowe</Text>
          <View style={[styles.switchTrack, shuffle ? styles.switchOn : styles.switchOff]}>
            <View style={[styles.knob, shuffle ? styles.knobOn : styles.knobOff]} />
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
          <Text style={styles.rowLabel}>Język</Text>
          <Text style={styles.rowVal}>Polski</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.rowLabel}>O aplikacji</Text>
          <Text style={styles.rowVal}>Sonus v1.1 AI</Text>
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
  knobOn: {},
  knobOff: {},
});
