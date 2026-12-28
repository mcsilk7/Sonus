import React from 'react';
import { View } from 'react-native';
import { colors } from '../theme';

interface HeartIconProps {
  size?: number;
  color?: string;
  innerBg?: string;
}

/**
 * Pure React Native mirror-symmetric outline heart icon.
 */
export function HeartIcon({
  size = 17,
  color = colors.accent,
  innerBg = colors.bgBase,
}: HeartIconProps): React.JSX.Element {
  const w = Math.max(6, Math.round((size * 0.56) / 2) * 2);
  const h = Math.round(w * 1.54);
  const r = w / 2;
  const cx = (h - w) / (2 * Math.SQRT2);
  const midX = size / 2;
  const cy = size / 2 + size * 0.02;

  const stroke = Math.max(1.8, size * 0.115);
  const iw = Math.max(2, w - stroke * 2);
  const ih = Math.max(2, h - stroke * 2);
  const ir = iw / 2;

  return (
    <View style={{ width: size, height: size, position: 'relative' }}>
      {/* Zewnętrzny obrys */}
      <View
        style={{
          position: 'absolute',
          left: midX - cx - w / 2,
          top: cy - h / 2,
          width: w,
          height: h,
          borderTopLeftRadius: r,
          borderTopRightRadius: r,
          backgroundColor: color,
          transform: [{ rotate: '-45deg' }],
        }}
      />
      <View
        style={{
          position: 'absolute',
          left: midX + cx - w / 2,
          top: cy - h / 2,
          width: w,
          height: h,
          borderTopLeftRadius: r,
          borderTopRightRadius: r,
          backgroundColor: color,
          transform: [{ rotate: '45deg' }],
        }}
      />

      {/* Wewnętrzne wycięcie */}
      <View
        style={{
          position: 'absolute',
          left: midX - cx - iw / 2,
          top: cy - ih / 2,
          width: iw,
          height: ih,
          borderTopLeftRadius: ir,
          borderTopRightRadius: ir,
          backgroundColor: innerBg,
          transform: [{ rotate: '-45deg' }],
        }}
      />
      <View
        style={{
          position: 'absolute',
          left: midX + cx - iw / 2,
          top: cy - ih / 2,
          width: iw,
          height: ih,
          borderTopLeftRadius: ir,
          borderTopRightRadius: ir,
          backgroundColor: innerBg,
          transform: [{ rotate: '45deg' }],
        }}
      />
    </View>
  );
}