import React from 'react';
import { View } from 'react-native';

interface PlaybackIconProps {
  size?: number;
  color?: string;
}

/**
 * Slim geometric Pause icon (two slender rounded bars) in pure React Native.
 */
export function PauseIcon({
  size = 18,
  color = '#14131A',
}: PlaybackIconProps): React.JSX.Element {
  const barW = Math.max(2, Math.round(size * 0.18 * 10) / 10);
  const barH = Math.round(size * 0.86);
  const gap = Math.max(3, Math.round(size * 0.24));

  return (
    <View
      style={{
        width: size,
        height: size,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap,
      }}
    >
      <View
        style={{
          width: barW,
          height: barH,
          borderRadius: barW / 2,
          backgroundColor: color,
        }}
      />
      <View
        style={{
          width: barW,
          height: barH,
          borderRadius: barW / 2,
          backgroundColor: color,
        }}
      />
    </View>
  );
}

/**
 * Slim geometric Play icon (optically centered slender triangle) in pure React Native.
 */
export function PlayIcon({
  size = 18,
  color = '#14131A',
}: PlaybackIconProps): React.JSX.Element {
  const halfH = Math.round(size * 0.41 * 10) / 10;
  const triW = Math.round(size * 0.66 * 10) / 10;

  return (
    <View
      style={{
        width: size,
        height: size,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <View
        style={{
          width: 0,
          height: 0,
          marginLeft: Math.max(1.5, size * 0.1),
          borderStyle: 'solid',
          borderTopWidth: halfH,
          borderBottomWidth: halfH,
          borderLeftWidth: triW,
          borderTopColor: 'transparent',
          borderBottomColor: 'transparent',
          borderLeftColor: color,
        }}
      />
    </View>
  );
}
