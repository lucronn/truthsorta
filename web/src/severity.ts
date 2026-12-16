import type { Level, ReviewVerdict } from './types';

export const severityLabel: Record<Level, string> = {
  none: 'Minimal', low: 'Low', medium: 'Moderate', high: 'High', critical: 'Critical',
};

/** Numeric averages and legacy breakdowns can lack the saved harm level. */
export function harmLevelForScore(score: number): Level {
  if (score >= 70) return 'critical';
  if (score >= 45) return 'high';
  if (score >= 25) return 'medium';
  if (score >= 10) return 'low';
  return 'none';
}

export const severityPalette: Record<Level, {rgb: string; lightInk: string; darkInk: string}> = {
  none: {rgb: '222, 191, 42', lightInk: '#735900', darkInk: '#f3d96b'},
  low: {rgb: '211, 160, 36', lightInk: '#765200', darkInk: '#edc14a'},
  medium: {rgb: '196, 125, 43', lightInk: '#854700', darkInk: '#efae61'},
  high: {rgb: '208, 59, 70', lightInk: '#a42b36', darkInk: '#ff8b90'},
  critical: {rgb: '249, 111, 33', lightInk: '#a23d00', darkInk: '#ffa165'},
};

/** Reader ink follows the page color scheme. Image receipts use their fixed palette directly. */
export function severityInk(level: Level): string {
  const {lightInk, darkInk} = severityPalette[level];
  return `light-dark(${lightInk}, ${darkInk})`;
}

export const severityStrength: Record<Level, number> = { none: .12, low: .22, medium: .45, high: .7, critical: .95 };

export function severityLevel(strength: number): Level {
  if (strength >= .85) return 'critical';
  if (strength >= .6) return 'high';
  if (strength >= .35) return 'medium';
  if (strength >= .17) return 'low';
  return 'none';
}

export function factualityRiskStrength(points: number, maximum: number) {
  return severityStrength.critical * Math.max(0, Math.min(points / maximum, 1));
}

export function factualityStrength(verdict: ReviewVerdict, points?: number, maximum = 30) {
  if (verdict === 'supported') return severityStrength.none;
  if (verdict === 'unverifiable') return points !== undefined && points > 0 ? factualityRiskStrength(points, maximum) : undefined;
  if (verdict !== 'mixed' && verdict !== 'disputed') return undefined;
  return points === undefined ? severityStrength[verdict === 'disputed' ? 'high' : 'medium']
    : factualityRiskStrength(points, maximum);
}

export function factualityColor(verdict: ReviewVerdict, points?: number, maximum = 30) {
  const strength = factualityStrength(verdict, points, maximum);
  return strength === undefined ? undefined : severityInk(severityLevel(strength));
}
