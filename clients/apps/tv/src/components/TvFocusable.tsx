import React, { useState } from 'react';
import {
  Pressable,
  StyleSheet,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { tvColors } from '../theme';

interface TvFocusableProps extends Omit<PressableProps, 'style' | 'children'> {
  children: React.ReactNode | ((focused: boolean) => React.ReactNode);
  style?: StyleProp<ViewStyle>;
  focusedStyle?: StyleProp<ViewStyle>;
  scaleOnFocus?: number;
  hasTVPreferredFocus?: boolean;
}

/**
 * 10-foot D-pad focusable container with an unmistakable high-contrast focus ring.
 */
export function TvFocusable({
  children,
  style,
  focusedStyle,
  scaleOnFocus = 1.04,
  hasTVPreferredFocus,
  onFocus,
  onBlur,
  ...rest
}: TvFocusableProps): React.JSX.Element {
  const [focused, setFocused] = useState(false);

  const tvExtraProps: Record<string, unknown> = hasTVPreferredFocus
    ? { hasTVPreferredFocus: true }
    : {};

  return (
    <Pressable
      focusable
      {...tvExtraProps}
      {...rest}
      onFocus={(e) => {
        setFocused(true);
        onFocus?.(e);
      }}
      onBlur={(e) => {
        setFocused(false);
        onBlur?.(e);
      }}
      style={[
        styles.base,
        style,
        focused && [
          styles.focused,
          scaleOnFocus !== 1 ? { transform: [{ scale: scaleOnFocus }] } : null,
          focusedStyle,
        ],
      ]}
    >
      {typeof children === 'function' ? children(focused) : children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderWidth: 3,
    borderColor: 'transparent',
  },
  focused: {
    borderColor: tvColors.focusRing,
    shadowColor: tvColors.focusRing,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.75,
    shadowRadius: 14,
    elevation: 10,
  },
});
