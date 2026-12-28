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

/**
 * Crisp minimalist ChevronDown icon (minimize player) in pure React Native.
 */
export function ChevronDownIcon({
  size = 20,
  color = '#F2F0EA',
}: PlaybackIconProps): React.JSX.Element {
  const side = Math.round(size * 0.44);
  const stroke = Math.max(1.8, Math.round((size / 10.5) * 10) / 10);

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
          width: side,
          height: side,
          marginBottom: size * 0.16,
          borderRightWidth: stroke,
          borderBottomWidth: stroke,
          borderColor: color,
          borderBottomRightRadius: 1.5,
          transform: [{ rotate: '45deg' }],
        }}
      />
    </View>
  );
}

/**
 * Crisp minimalist Microphone icon (lyrics toggle, Lucide-style) in pure React Native.
 */
export function MicIcon({
  size = 19,
  color = '#F2F0EA',
}: PlaybackIconProps): React.JSX.Element {
  const stroke = Math.max(1.6, Math.round((size / 11.5) * 10) / 10);
  const capW = Math.max(6, Math.round((size * 0.36) / 2) * 2);
  const capH = Math.round(size * 0.54);
  const cupW = Math.max(10, Math.round((size * 0.68) / 2) * 2);
  const cupH = Math.round(size * 0.34);
  const stemH = Math.max(2, Math.round(size * 0.15));
  const baseW = Math.max(6, Math.round((size * 0.44) / 2) * 2);

  return (
    <View
      style={{
        width: size,
        height: size,
        alignItems: 'center',
        justifyContent: 'flex-start',
        paddingTop: Math.round(size * 0.04),
      }}
    >
      {/* Capsule + U-cradle */}
      <View
        style={{
          width: cupW,
          height: Math.round(size * 0.66),
          alignItems: 'center',
          position: 'relative',
        }}
      >
        {/* Mic capsule */}
        <View
          style={{
            width: capW,
            height: capH,
            borderWidth: stroke,
            borderColor: color,
            borderRadius: capW / 2,
          }}
        />
        {/* U-shaped cradle */}
        <View
          style={{
            position: 'absolute',
            bottom: 0,
            width: cupW,
            height: cupH,
            borderWidth: stroke,
            borderTopWidth: 0,
            borderColor: color,
            borderBottomLeftRadius: cupW / 2,
            borderBottomRightRadius: cupW / 2,
          }}
        />
      </View>

      {/* Stand stem */}
      <View
        style={{
          width: stroke,
          height: stemH,
          backgroundColor: color,
        }}
      />

      {/* Stand base */}
      <View
        style={{
          width: baseW,
          height: stroke,
          borderRadius: stroke / 2,
          backgroundColor: color,
        }}
      />
    </View>
  );
}

/**
 * Crisp minimalist User/Profile icon (Lucide `User` style) in pure React Native.
 */
export function UserProfileIcon({
  size = 18,
  color = '#8E8A99',
}: PlaybackIconProps): React.JSX.Element {
  const stroke = Math.max(1.6, Math.round((size / 11) * 10) / 10);
  const headSize = Math.max(6, Math.round((size * 0.42) / 2) * 2);
  const shoulderW = Math.max(12, Math.round((size * 0.82) / 2) * 2);
  const shoulderH = Math.max(6, Math.round(size * 0.36));

  return (
    <View
      style={{
        width: size,
        height: size,
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: Math.round(size * 0.06),
      }}
    >
      {/* Head */}
      <View
        style={{
          width: headSize,
          height: headSize,
          borderRadius: headSize / 2,
          borderWidth: stroke,
          borderColor: color,
        }}
      />
      {/* Shoulders arc */}
      <View
        style={{
          width: shoulderW,
          height: shoulderH,
          borderWidth: stroke,
          borderBottomWidth: 0,
          borderColor: color,
          borderTopLeftRadius: shoulderW / 2,
          borderTopRightRadius: shoulderW / 2,
        }}
      />
    </View>
  );
}

/**
 * Crisp minimalist ListPlus / Add-to-playlist icon in pure React Native.
 */
export function PlaylistAddIcon({
  size = 17,
  color = '#C7C3D1',
}: PlaybackIconProps): React.JSX.Element {
  const stroke = Math.max(1.5, Math.round((size / 11) * 10) / 10);
  const plusSize = Math.round(size * 0.42);

  return (
    <View
      style={{
        width: size,
        height: size,
        position: 'relative',
      }}
    >
      {/* Top 2 lines */}
      <View
        style={{
          position: 'absolute',
          left: 0,
          top: size * 0.16,
          width: size * 0.72,
          height: stroke,
          borderRadius: stroke / 2,
          backgroundColor: color,
        }}
      />
      <View
        style={{
          position: 'absolute',
          left: 0,
          top: size * 0.46,
          width: size * 0.72,
          height: stroke,
          borderRadius: stroke / 2,
          backgroundColor: color,
        }}
      />
      {/* Short bottom line */}
      <View
        style={{
          position: 'absolute',
          left: 0,
          top: size * 0.76,
          width: size * 0.42,
          height: stroke,
          borderRadius: stroke / 2,
          backgroundColor: color,
        }}
      />
      {/* Plus sign in bottom-right */}
      <View
        style={{
          position: 'absolute',
          right: 0,
          bottom: size * 0.04,
          width: plusSize,
          height: plusSize,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View
          style={{
            position: 'absolute',
            width: plusSize,
            height: stroke,
            borderRadius: stroke / 2,
            backgroundColor: color,
          }}
        />
        <View
          style={{
            position: 'absolute',
            width: stroke,
            height: plusSize,
            borderRadius: stroke / 2,
            backgroundColor: color,
          }}
        />
      </View>
    </View>
  );
}



