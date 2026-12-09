/** All business dates are Indian Standard Time (UTC+05:30, no DST). */
const IST_OFFSET_MS = 330 * 60 * 1000;

/** YYYY-MM-DD in IST for the given instant. */
export function istDate(at: Date = new Date()): string {
  return new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** YYYY-MM in IST. */
export const istMonth = (at: Date = new Date()) => istDate(at).slice(0, 7);

/** HH:mm in IST. */
export function istTime(at: Date): string {
  return new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(11, 16);
}

/** Interprets a local IST wall-clock "YYYY-MM-DD HH:mm[:ss]" as an instant. */
export function fromIst(local: string): Date {
  const iso = local.trim().replace(' ', 'T');
  return new Date(`${iso.length === 16 ? iso + ':00' : iso}+05:30`);
}

// ---------------- Certificate expiry windows (Employees filter, 09 Dec 2026) ----------------

/** Which certificates to show by when they run out. Weeks run Monday–Sunday; all dates IST. */
export const EXPIRY_WINDOWS = ['expired', 'thisWeek', 'nextWeek', 'thisMonth', 'nextMonth'] as const;
export type ExpiryWindow = (typeof EXPIRY_WINDOWS)[number];
export const EXPIRY_WINDOW_LABELS: Record<ExpiryWindow, string> = {
  expired: 'Already expired',
  thisWeek: 'Expires this week',
  nextWeek: 'Expires next week',
  thisMonth: 'Expires this month',
  nextMonth: 'Expires next month',
};

const ymd = (d: Date) => d.toISOString().slice(0, 10);
/** YYYY-MM-DD plus (or minus) whole days. */
export const addDaysIso = (day: string, days: number) => ymd(new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400000));

/**
 * The days (YYYY-MM-DD, both ends included) a window covers, seen from `today`. "This week / month"
 * run from today to its end (earlier days are "Already expired"); "next" ones are the whole week /
 * month. `from` '' = no lower limit.
 */
export function expiryRange(w: ExpiryWindow, today: string): { from: string; to: string } {
  const t = new Date(`${today}T00:00:00Z`);
  const sunday = addDaysIso(today, (7 - t.getUTCDay()) % 7);
  const [y, m] = [t.getUTCFullYear(), t.getUTCMonth()];
  switch (w) {
    case 'expired':
      return { from: '', to: addDaysIso(today, -1) };
    case 'thisWeek':
      return { from: today, to: sunday };
    case 'nextWeek':
      return { from: addDaysIso(sunday, 1), to: addDaysIso(sunday, 7) };
    case 'thisMonth':
      return { from: today, to: ymd(new Date(Date.UTC(y, m + 1, 0))) };
    case 'nextMonth':
      return { from: ymd(new Date(Date.UTC(y, m + 1, 1))), to: ymd(new Date(Date.UTC(y, m + 2, 0))) };
  }
}

/**
 * Expiry date in any of the windows and between your own dates (`between` – from the Date filter, both
 * ends included, either end may be left open). Nothing picked = no filter. A missing date never matches.
 */
export function expiresWithin(
  expiry: string | undefined,
  windows: readonly ExpiryWindow[],
  today: string,
  between: { from?: string; to?: string } = {},
): boolean {
  const custom = Boolean(between.from || between.to);
  if (!windows.length && !custom) return true;
  if (!expiry) return false;
  const inside = (from: string, to: string) => expiry >= from && (!to || expiry <= to);
  const inWindow = !windows.length || windows.some((w) => {
    const r = expiryRange(w, today);
    return inside(r.from, r.to);
  });
  return inWindow && (!custom || inside(between.from ?? '', between.to ?? ''));
}
