import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { istDate, type Employee, type EmployeeSummary, type Page } from '@hrms/shared';
import { api } from '../lib/api.ts';
import { useMaster } from '../components/MasterCrud.tsx';

export const todayIst = () => istDate();

export function useEmployee(id: string | undefined) {
  return useQuery({ queryKey: ['employee', id], queryFn: () => api<Employee>(`/employees/${id}`), enabled: Boolean(id) });
}

/** One page of employees (pass page / pageSize from usePaging). */
export function useEmployees(query: Record<string, string | undefined>) {
  return useQuery({ queryKey: ['employees', query], queryFn: () => api<Page<EmployeeSummary>>('/employees', { query }), placeholderData: keepPreviousData });
}

export function useInvalidateEmployee() {
  const qc = useQueryClient();
  return (id?: string) => {
    void qc.invalidateQueries({ queryKey: ['employees'] });
    void qc.invalidateQueries({ queryKey: ['dashboard'] });
    void qc.invalidateQueries({ queryKey: ['change-requests'] });
    if (id) {
      void qc.invalidateQueries({ queryKey: ['employee', id] });
      void qc.invalidateQueries({ queryKey: ['employee-history', id] });
    }
  };
}

/** Name lookups for ids stored on employees. */
export function useLookups() {
  const sites = useMaster('sites');
  const designations = useMaster('designations');
  const contractors = useMaster('contractors');
  const siteName = (code: string) => sites.data?.find((s) => s.code === code)?.name ?? code;
  const designation = (id: string) => designations.data?.find((d) => d.id === id);
  const contractorName = (id: string) => (id ? contractors.data?.find((c) => c.id === id)?.name ?? '—' : 'Direct (no contractor)');
  return { sites, designations, contractors, siteName, designation, contractorName };
}

export const fmtDate = (d: string | null | undefined) =>
  d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
export const fmtDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '—';
export const ageFrom = (dob: string) => {
  if (!dob) return null;
  const [y, m, d] = dob.split('-').map(Number);
  const [ty, tm, td] = todayIst().split('-').map(Number);
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
};
