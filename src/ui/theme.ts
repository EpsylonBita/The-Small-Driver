import { Platform, StyleSheet } from 'react-native';
import type { ThemePreference } from '../driver/bridge';

const accent = {
  yellow: '#facc15',
  yellowInk: '#18181b',
  yellowPressed: '#eab308',
  switchKnob: '#ffffff',
};

const light = {
  ...accent,
  canvas: '#f3f2ee',
  surface: '#ffffff',
  ink: '#16150f',
  muted: '#55534b',
  border: '#d8d5cc',
  hairline: '#e7e4dc',
  pressed: '#e9e7e1',
  green: '#15803d',
  attention: '#16150f',
  rose: '#e11d48',
  warnTint: '#fef3c7',
  badTint: '#fee2e2',
  scrim: 'rgba(22,21,15,.45)',
};

type Palette = typeof light;

export const palettes: Record<ThemePreference, Palette> = {
  light,
  dark: {
    ...accent,
    canvas: '#000000',
    surface: '#121211',
    ink: '#f3f2ee',
    muted: '#a8a59b',
    border: '#3a3936',
    hairline: '#262523',
    pressed: '#1d1d1b',
    green: '#4ade80',
    attention: '#facc15',
    rose: '#fb7185',
    // A dark yellow reads as brown, so on black a yellow border carries the warning.
    warnTint: '#121211',
    badTint: '#2c1014',
    scrim: 'rgba(0,0,0,.65)',
  },
};

export function createThemedStyles<T>(
  create: (colors: Palette, dark: boolean) => T,
): Record<ThemePreference, T> {
  return { light: create(palettes.light, false), dark: create(palettes.dark, true) };
}

export const shadows = {
  raised:
    '0 1px 2px rgba(24,24,27,.08), 0 4px 10px -2px rgba(24,24,27,.10), 0 12px 24px -10px rgba(24,24,27,.28)',
  pressed: '0 1px 2px rgba(24,24,27,.14)',
  panel: '0 1px 2px rgba(24,24,27,.04), 0 8px 20px -10px rgba(24,24,27,.22)',
  well: 'inset 0 1px 3px rgba(24,24,27,.14)',
  sheet: '0 -12px 30px -12px rgba(24,24,27,.4)',
  yellow:
    'inset 0 1px 0 rgba(255,255,255,.45), 0 1px 2px rgba(24,24,27,.12), 0 4px 10px -2px rgba(24,24,27,.12), 0 12px 24px -10px rgba(24,24,27,.32)',
  yellowPressed: 'inset 0 1px 3px rgba(24,24,27,.22)',
};

export const controlRadius = 14;
export const panelRadius = 20;
export const hairline = StyleSheet.hairlineWidth;
export const legacyShadow =
  Platform.OS === 'android' && Number(Platform.Version) < 28;

export const sharedStyles = createThemedStyles((colors, dark) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  body: { fontSize: 16, lineHeight: 23, color: colors.ink },
  meta: { fontSize: 14, lineHeight: 20, color: colors.muted },
  small: { fontSize: 13, lineHeight: 18, color: colors.muted },
  subhead: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700',
    color: colors.muted,
  },
  title: {
    fontSize: 24,
    lineHeight: 29,
    fontWeight: '800',
    letterSpacing: -0.24,
    color: colors.ink,
  },
  numbers: { fontVariant: ['tabular-nums'] },
  strong: { fontWeight: '600' },
  delivered: { color: colors.green, fontWeight: '700' },
  warning: { color: colors.attention, fontWeight: '700' },
  money: { color: colors.green, fontWeight: '700' },
  panel: {
    backgroundColor: colors.surface,
    borderRadius: panelRadius,
    ...(dark
      ? { borderWidth: 1, borderColor: colors.border }
      : { boxShadow: shadows.panel, elevation: legacyShadow ? 2 : undefined }),
  },
  headingRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: 12,
    marginBottom: 6,
  },
  actions: { gap: 14 },
  actionRow: { flexDirection: 'row', gap: 12 },
  half: { flexBasis: 0, flexGrow: 1, flexShrink: 1, minWidth: 0 },
  grow: { flexGrow: 1 },
}));
