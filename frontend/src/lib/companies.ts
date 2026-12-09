import { useQuery } from '@tanstack/react-query';
import type { CompanyView } from '@hrms/shared';
import { api } from './api.ts';

/** The group companies from the Companies page (09 Dec 2026 – was a fixed VE / VEPL list in code). */
export function useCompanies() {
  return useQuery({ queryKey: ['companies'], queryFn: () => api<{ items: CompanyView[] }>('/companies').then((r) => r.items), staleTime: 5 * 60_000 });
}

/**
 * Dropdown options: the switched-on companies, plus `keep` (the value a record already has) even if
 * that company has since been switched off, so an old record still shows its company.
 */
export function companyOptions(list: readonly CompanyView[] | undefined, opts: { keep?: string; label?: 'code' | 'name' | 'both' } = {}) {
  const label = (c: CompanyView) => (opts.label === 'code' ? c.code : opts.label === 'name' ? c.name : `${c.code} – ${c.name}`);
  return (list ?? [])
    .filter((c) => c.active || c.code === opts.keep)
    .map((c) => ({ value: c.code, label: c.active ? label(c) : `${label(c)} (switched off)` }));
}

export const companyName = (list: readonly CompanyView[] | undefined, code: string) => list?.find((c) => c.code === code)?.name ?? code;
