import React from 'react';
import { View } from 'react-native';

interface MonitorSpeakerIconProps {
  size?: number;
  color?: string;
}

/**
 * Pure React Native vector-like replica of Lucide's `MonitorSpeaker` icon
 * used in the Desktop PlayerBar, requiring zero native SVG dependencies.
 */
export function MonitorSpeakerIcon({
  size = 18,
  color = '#F2F0EA',
}: MonitorSpeakerIconProps): React.JSX.Element {
  const stroke = Math.max(1.5, Math.round((size / 12) * 10) / 10);
  const monitorW = size * 0.62;
  const monitorH = size * 0.5;
  const speakerW = size * 0.44;
  const speakerH = size * 0.86;
  const wooferSize = size * 0.22;
  const tweeterSize = Math.max(2, size * 0.11);

  return (
    <View
      style={{
        width: size,
        height: size,
        position: 'relative',
      }}
    >
      {/* Monitor screen (left/top) */}
      <View
        style={{
          position: 'absolute',
          left: 0,
          top: size * 0.14,
          width: monitorW,
          height: monitorH,
          borderWidth: stroke,
          borderColor: color,
          borderRightWidth: 0,
          borderTopLeftRadius: Math.max(2, size * 0.12),
          borderBottomLeftRadius: Math.max(2, size * 0.12),
        }}
      />

      {/* Monitor stand stem */}
      <View
        style={{
          position: 'absolute',
          left: monitorW * 0.44,
          top: size * 0.14 + monitorH,
          width: stroke,
          height: size * 0.18,
          backgroundColor: color,
        }}
      />

      {/* Monitor stand base */}
      <View
        style={{
          position: 'absolute',
          left: size * 0.12,
          top: size * 0.14 + monitorH + size * 0.16,
          width: monitorW * 0.68,
          height: stroke,
          borderRadius: stroke / 2,
          backgroundColor: color,
        }}
      />

      {/* Speaker cabinet (right) */}
      <View
        style={{
          position: 'absolute',
          right: 0,
          top: size * 0.08,
          width: speakerW,
          height: speakerH,
          borderWidth: stroke,
          borderColor: color,
          borderRadius: Math.max(2, size * 0.12),
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingVertical: size * 0.12,
        }}
      >
        {/* Top tweeter dot */}
        <View
          style={{
            width: tweeterSize,
            height: tweeterSize,
            borderRadius: tweeterSize / 2,
            backgroundColor: color,
          }}
        />
        {/* Bottom woofer ring */}
        <View
          style={{
            width: wooferSize,
            height: wooferSize,
            borderRadius: wooferSize / 2,
            borderWidth: Math.max(1.2, stroke * 0.85),
            borderColor: color,
          }}
        />
      </View>
    </View>
  );
}
