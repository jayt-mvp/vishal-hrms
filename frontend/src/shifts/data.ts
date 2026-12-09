import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { describeVersion, fmtHours, timingOn, versionOn, spanMinutes, WEEKDAYS, type Page, type Shift } from '@hrms/shared';
import { api } from '../lib/api.ts';
import { todayIst } from '../employees/data.ts';

export function useShifts(site?: string) {
  return useQuery({
    queryKey: ['shifts', site ?? 'all'],
    queryFn: () => api<{ items: Shift[]; today: string }>('/shifts', { query: { site } }).then((r) => r.items),
  });
}

/** One page of the shifts table (?site=, ?q=). */
export function useShiftPage(filters: { site?: string; q?: string }, query: Record<string, string>) {
  return useQuery({
    queryKey: ['shifts', 'page', filters, query],
    queryFn: () => api<Page<Shift> & { activeCount: number; today: string }>('/shifts', { query: { ...query, site: filters.site, q: filters.q || undefined } }),
    placeholderData: keepPreviousData,
  });
}

export function useInvalidateShifts() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: ['shifts'] });
    void qc.invalidateQueries({ queryKey: ['master', 'sites'] });
    void qc.invalidateQueries({ queryKey: ['site-overview'] });
  };
}

/** Revision in force today, or the first upcoming one. */
export function currentVersion(s: Shift) {
  return versionOn(s, todayIst()) ?? [...s.versions].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))[0] ?? null;
}

/** "Mon–Sat 08:30–20:30 · Sun off · 12 h" – full In → Out, break included */
export function shiftSummary(s: Shift): string {
  const v = currentVersion(s);
  if (!v) return 'No timings';
  const day = WEEKDAYS.map((w) => v.days[w]).find(Boolean);
  return `${describeVersion(v)}${day ? ` · ${fmtHours(spanMinutes(day))}` : ''}`;
}

export const shiftLabel = (s: Shift) => `${s.name} – ${shiftSummary(s)}`;
export { timingOn };
