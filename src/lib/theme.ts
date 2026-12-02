// Colours for charts, by role. Values follow the validated reference palette:
// eight categorical hues in a fixed order, a single-hue blue ramp for magnitude,
// and a blue/red diverging pair. Charts read these so light and dark stay in step.
export type Mode = 'light' | 'dark';

export interface Palette {
  surface: string; page: string; ink: string; ink2: string; muted: string; grid: string; axis: string; border: string;
  series: string[]; other: string; seq: string[]; critical: string; good: string; warning: string;
}

const SEQ = ['#cde2fb', '#b7d3f6', '#9ec5f4', '#86b6ef', '#6da7ec', '#5598e7', '#3987e5', '#2a78d6', '#256abf', '#1c5cab', '#184f95', '#104281', '#0d366b'];

export const PALETTES: Record<Mode, Palette> = {
  light: {
    surface: '#fcfcfb', page: '#f9f9f7', ink: '#0b0b0b', ink2: '#52514e', muted: '#898781', grid: '#e1e0d9', axis: '#c3c2b7', border: 'rgba(11,11,11,0.10)',
    series: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'],
    other: '#b4b2aa', seq: SEQ, critical: '#d03b3b', good: '#0ca30c', warning: '#fab219',
  },
  dark: {
    surface: '#1a1a19', page: '#0d0d0d', ink: '#f0efec', ink2: '#c3c2b7', muted: '#898781', grid: '#2c2c2a', axis: '#383835', border: 'rgba(255,255,255,0.10)',
    series: ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#0ca30c', '#9085e9', '#e66767'],
    other: '#5d5c57', seq: [...SEQ].reverse(), critical: '#d03b3b', good: '#0ca30c', warning: '#fab219',
  },
};

export function currentMode(): Mode {
  const t = document.documentElement.dataset.theme;
  if (t === 'light' || t === 'dark') return t;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

// A step on the magnitude ramp for t in 0..1. In dark mode the ramp is reversed so
// "more" is always the step furthest from the surface.
export function seqColor(p: Palette, t: number, ordinal = false): string {
  const lo = ordinal ? 3 : 0; const hi = ordinal ? p.seq.length - 3 : p.seq.length - 1;
  const i = Math.round(lo + Math.max(0, Math.min(1, t)) * (hi - lo));
  return p.seq[i];
}

// Shared ECharts option fragments so every chart has the same recessive chrome.
export function baseOption(p: Palette) {
  return {
    backgroundColor: 'transparent',
    textStyle: { fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif', color: p.ink2 },
    animationDuration: 300,
    tooltip: {
      backgroundColor: p.surface, borderColor: p.axis, borderWidth: 1, textStyle: { color: p.ink, fontSize: 12 },
      extraCssText: 'box-shadow:0 4px 16px rgba(0,0,0,.18);max-width:360px;white-space:normal;', confine: true,
    },
    legend: { textStyle: { color: p.ink2, fontSize: 12 }, icon: 'roundRect', itemWidth: 10, itemHeight: 10, type: 'scroll' as const, pageTextStyle: { color: p.muted }, pageIconColor: p.ink2, pageIconInactiveColor: p.axis },
  };
}
export function axis(p: Palette, extra: Record<string, unknown> = {}) {
  return {
    axisLine: { lineStyle: { color: p.axis } }, axisTick: { show: false },
    axisLabel: { color: p.muted, fontSize: 11 }, nameTextStyle: { color: p.muted, fontSize: 11 },
    splitLine: { lineStyle: { color: p.grid } },
    ...extra,
  };
}
