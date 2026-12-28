import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { colors } from '../theme';

interface PlaylistCoverCollageProps {
  coverUrl?: string | null;
  coverUrls?: (string | null | undefined)[];
  glyphSize?: number;
}

/**
 * Renders a 2x2 collage built from up to 4 unique track covers inside a playlist cover box.
 * Falls back cleanly to a custom coverUrl, a single track cover, or the music glyph.
 */
export function PlaylistCoverCollage({
  coverUrl,
  coverUrls,
  glyphSize = 18,
}: PlaylistCoverCollageProps): React.JSX.Element {
  const unique: string[] = [];
  if (coverUrls) {
    for (const raw of coverUrls) {
      const cleaned = raw?.trim();
      if (cleaned && !unique.includes(cleaned)) {
        unique.push(cleaned);
        if (unique.length >= 4) {
          break;
        }
      }
    }
  }

  if (coverUrl && coverUrl.trim()) {
    return <Image source={{ uri: coverUrl.trim() }} style={styles.fullImg} />;
  }

  if (unique.length >= 2) {
    const tiles =
      unique.length >= 4
        ? unique.slice(0, 4)
        : unique.length === 3
          ? [unique[0], unique[1], unique[2], unique[0]]
          : [unique[0], unique[1], unique[1], unique[0]];

    return (
      <View style={styles.grid}>
        {tiles.map((uri, idx) => (
          <Image key={`${uri}-${idx}`} source={{ uri }} style={styles.tile} />
        ))}
      </View>
    );
  }

  if (unique.length === 1) {
    return <Image source={{ uri: unique[0] }} style={styles.fullImg} />;
  }

  return <Text style={[styles.glyph, { fontSize: glyphSize }]}>♫</Text>;
}

const styles = StyleSheet.create({
  fullImg: { width: '100%', height: '100%' },
  grid: {
    width: '100%',
    height: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  tile: {
    width: '50%',
    height: '50%',
  },
  glyph: {
    color: colors.textSubtle,
  },
});
