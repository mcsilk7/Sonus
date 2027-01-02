import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        sonus: {
          base: '#14131A',
          surface: '#1B1A22',
          elevated: '#201F29',
          control: '#2A2933',
          hover: '#252430',
          border: '#35333F',
          text: '#F2F0EA',
          secondary: '#C7C3D1',
          muted: '#9C98A6',
          dim: '#8E8A99',
          accent: '#FF6A3D',
          'accent-hover': '#FF7E57',
          'accent-soft': '#FF9166',
          'accent-surface': '#2A2114',
          'accent-border': '#4A3420',
          success: '#6BA36B',
          danger: '#E5645A',
        },
      },
      fontFamily: {
        sans: [
          'system-ui',
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          'Roboto',
          'sans-serif',
        ],
        mono: [
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'Monaco',
          'Consolas',
          'monospace',
        ],
      },
    },
  },
  plugins: [],
} satisfies Config;
