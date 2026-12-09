import { DEFAULT_UIN_DIGITS, DEFAULT_UIN_PREFIX } from './constants.ts';

export interface UinFormat {
  prefix: string;
  digits: number;
}
export const DEFAULT_UIN_FORMAT: UinFormat = { prefix: DEFAULT_UIN_PREFIX, digits: DEFAULT_UIN_DIGITS };

/** 4 → "GP000004" (plan.md 2.1a). */
export function formatUin(n: number, f: UinFormat = DEFAULT_UIN_FORMAT): string {
  if (!Number.isInteger(n) || n < 1) throw new Error(`Invalid serial ${n}`);
  return f.prefix + String(n).padStart(f.digits, '0');
}

/** "GP000004" → 4, or null if it does not match the format. */
export function parseUin(uin: string, f: UinFormat = DEFAULT_UIN_FORMAT): number | null {
  const m = new RegExp(`^${f.prefix}(\\d{${f.digits},})$`).exec(uin.trim().toUpperCase());
  return m ? Number(m[1]) : null;
}
