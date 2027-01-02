import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import QRCode from 'qrcode';

interface QrCodeMatrixProps {
  value: string;
  size?: number;
}

/**
 * Pure React Native QR Code renderer (zero native SVG dependencies, crisp on Android TV).
 */
export function QrCodeMatrix({ value, size = 240 }: QrCodeMatrixProps): React.JSX.Element {
  const matrix = useMemo(() => {
    if (!value) {
      return null;
    }
    try {
      const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
      const count = qr.modules.size;
      const rows: boolean[][] = [];
      for (let r = 0; r < count; r += 1) {
        const row: boolean[] = [];
        for (let c = 0; c < count; c += 1) {
          row.push(Boolean(qr.modules.get(r, c)));
        }
        rows.push(row);
      }
      return rows;
    } catch {
      return null;
    }
  }, [value]);

  const quietZone = 16;
  const innerSize = size - quietZone * 2;
  const count = matrix ? matrix.length : 1;
  const cellSize = Math.floor(innerSize / count);
  const gridPixelSize = cellSize * count;

  return (
    <View style={[styles.frame, { width: size, height: size }]}>
      {matrix ? (
        <View style={{ width: gridPixelSize, height: gridPixelSize }}>
          {matrix.map((row, rIdx) => (
            <View key={rIdx} style={styles.row}>
              {row.map((dark, cIdx) => (
                <View
                  key={cIdx}
                  style={{
                    width: cellSize,
                    height: cellSize,
                    backgroundColor: dark ? '#100F16' : '#FFFFFF',
                  }}
                />
              ))}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
  },
});
