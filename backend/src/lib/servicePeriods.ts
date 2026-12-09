import type { Employee, ServicePeriod } from '@hrms/shared';
import { periodRecorded } from '@hrms/shared';
import { getMaster } from './masters.ts';

/**
 * Service history (05 Dec 2026): when an employee becomes Exited, the period that ended is added to
 * `previousService` – GP number, joining and exit dates, company, site, designation and contractor
 * as they were on that day, and the reason. Names are copied so later renames in the masters do
 * not change history.
 */
export async function endedPeriod(e: Employee, exit: { date: string; reason: string }): Promise<ServicePeriod> {
  const [designation, contractor] = await Promise.all([
    e.designationId ? getMaster('designations', e.designationId) : null,
    e.contractorId ? getMaster('contractors', e.contractorId) : null,
  ]);
  return {
    uin: e.uin,
    doj: e.doj,
    exitDate: exit.date,
    company: e.company,
    siteCode: e.siteCode,
    designationId: e.designationId,
    designation: designation?.name ?? '',
    contractorId: e.contractorId ?? '',
    contractor: e.contractorId ? (contractor?.name ?? '') : '',
    reason: exit.reason,
  };
}

/** The service history with the period ending on `exit` added – unless it is already there. */
export async function withEndedPeriod(e: Employee, exit: { date: string; reason: string }): Promise<ServicePeriod[]> {
  const list = e.previousService ?? [];
  if (periodRecorded({ ...e, exit: { date: exit.date } })) return list;
  return [...list, await endedPeriod(e, exit)];
}
