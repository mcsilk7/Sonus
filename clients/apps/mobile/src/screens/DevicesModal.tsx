import React, { useEffect, useMemo } from 'react';
import {
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import type { ConnectDevice } from '@sonus/shared';
import {
  mobileConnectStore,
  refreshAllDevices,
  selectConnectDevice,
  useConnectStore,
} from '../connect/connectManager';

interface DevicesModalProps {
  visible: boolean;
  onClose: () => void;
}

function DeviceOutlineIcon({ type }: { type: ConnectDevice['type'] }): React.JSX.Element {
  if (type === 'MOBILE') {
    return (
      <View
        style={{
          width: 12,
          height: 20,
          borderRadius: 2.5,
          borderWidth: 1.7,
          borderColor: '#F4F3F8',
        }}
      />
    );
  }
  if (type === 'TV') {
    return (
      <View style={{ alignItems: 'center', justifyContent: 'center' }}>
        <View
          style={{
            width: 22,
            height: 15,
            borderRadius: 2.5,
            borderWidth: 1.7,
            borderColor: '#F4F3F8',
          }}
        />
        <View
          style={{
            width: 14,
            height: 1.8,
            borderRadius: 1,
            backgroundColor: '#F4F3F8',
            marginTop: 2.5,
          }}
        />
      </View>
    );
  }
  return (
    <View style={{ alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: 20,
          height: 13,
          borderRadius: 2,
          borderWidth: 1.7,
          borderColor: '#F4F3F8',
        }}
      />
      <View
        style={{
          width: 24,
          height: 1.8,
          borderRadius: 1,
          backgroundColor: '#F4F3F8',
          marginTop: 2,
        }}
      />
    </View>
  );
}

function getDeviceSubtitle(device: ConnectDevice): string {
  if (device.isActive) {
    return 'Odtwarza teraz';
  }
  if (device.type === 'TV') {
    return 'Telewizor · Sonus Connect';
  }
  if (device.type === 'MOBILE') {
    return 'Telefon · Sonus Connect';
  }
  return 'Komputer · Sonus Connect';
}

export function DevicesModal({ visible, onClose }: DevicesModalProps): React.JSX.Element {
  const rawDevices = useConnectStore((s) => s.devices);
  const activeDeviceId = useConnectStore((s) => s.activeDeviceId);
  const myDeviceId = useConnectStore((s) => s.myDeviceId);

  useEffect(() => {
    if (!visible) {
      return;
    }
    refreshAllDevices();
    const timer = setInterval(() => {
      refreshAllDevices();
    }, 5000);
    return () => {
      clearInterval(timer);
    };
  }, [visible]);

  const devices = useMemo(
    () => mobileConnectStore.getState().getOrderedDevices(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rawDevices, activeDeviceId, myDeviceId]
  );

  const handlePressDevice = async (device: ConnectDevice) => {
    await selectConnectDevice(device);
    onClose();
  };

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
          <Text style={styles.title}>Odtwarzaj na</Text>

          <ScrollView style={styles.scroll} showsVerticalScrollIndicator={false}>
            {devices.map((device, index) => {
              const displayName = device.isCurrentDevice
                ? 'Ten telefon'
                : device.name;
              const subtitle = getDeviceSubtitle(device);
              const isLast = index === devices.length - 1;

              return (
                <TouchableOpacity
                  key={device.deviceId}
                  activeOpacity={0.75}
                  style={[styles.deviceRow, !isLast && styles.deviceRowDivider]}
                  onPress={() => void handlePressDevice(device)}
                >
                  <View style={styles.iconCircle}>
                    <DeviceOutlineIcon type={device.type} />
                  </View>
                  <View style={styles.meta}>
                    <Text style={styles.deviceName} numberOfLines={1}>
                      {displayName}
                    </Text>
                    <Text style={styles.deviceSub} numberOfLines={1}>
                      {subtitle}
                    </Text>
                  </View>
                  {device.isActive ? <View style={styles.activeDot} /> : null}
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(10, 10, 13, 0.65)',
    justifyContent: 'flex-end',
  },
  backdropTap: {
    flex: 1,
  },
  sheet: {
    backgroundColor: '#1B1A22',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 26,
    paddingTop: 12,
    paddingBottom: 32,
    maxHeight: '78%',
  },
  handle: {
    width: 38,
    height: 4,
    borderRadius: 999,
    backgroundColor: '#3E3D4B',
    alignSelf: 'center',
    marginBottom: 20,
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    color: '#F4F3F8',
    marginBottom: 14,
  },
  scroll: {
    flexGrow: 0,
  },
  deviceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    paddingVertical: 18,
  },
  deviceRowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#282734',
  },
  iconCircle: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#262530',
    alignItems: 'center',
    justifyContent: 'center',
  },
  meta: {
    flex: 1,
  },
  deviceName: {
    fontSize: 16,
    fontWeight: '600',
    color: '#F4F3F8',
  },
  deviceSub: {
    fontSize: 14,
    color: '#8B8A9B',
    marginTop: 2,
  },
  activeDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#6CC070',
  },
});
