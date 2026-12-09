/**
 * Design tokens. The app is iOS light mode, grouped-list style, matching the
 * design canvas: one accent (system blue) and one colour per cause.
 */
import type { Cause } from '~engine/analysis/classify';

export const colors = {
  background: '#F2F2F7', // systemGroupedBackground
  surface: '#FFFFFF',
  label: '#000000',
  secondaryLabel: '#6C6C70',
  tertiaryLabel: '#3C3C43',
  separator: '#C6C6C8',
  fill: '#E5E5EA',
  tint: '#007AFF',
  tintSoft: 'rgba(0,122,255,0.12)',
  success: '#34C759',
  danger: '#FF3B30',
  skyClear: '#C7CBD3',
  skyBackground: '#FAFAFC',
  skyRing: '#D1D1D6',
} as const;

export const causeColor: Record<Cause, string> = {
  sky: '#FF9500',
  network: '#5856D6',
  restart: '#8E8E93',
  wifi: '#30B0C7',
  unknown: '#C7C7CC',
};

export const spacing = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 } as const;
export const radius = { sm: 8, md: 12, lg: 16, full: 9999 } as const;

export const type = {
  headline: { fontSize: 20, lineHeight: 26, fontWeight: '600', letterSpacing: -0.2 },
  title: { fontSize: 28, fontWeight: '700' },
  section: { fontSize: 20, fontWeight: '600' },
  body: { fontSize: 17 },
  callout: { fontSize: 16, lineHeight: 22 },
  subhead: { fontSize: 15, color: colors.secondaryLabel },
  footnote: { fontSize: 13, lineHeight: 18, color: colors.secondaryLabel },
  caption: { fontSize: 12, color: colors.secondaryLabel },
} as const;
