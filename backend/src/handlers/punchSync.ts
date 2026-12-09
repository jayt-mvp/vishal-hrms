import { writeAudit, SYSTEM_ACTOR } from '../lib/audit.ts';

/**
 * Biometric punch sync (plan.md Phase 4).
 * Triggered hourly by EventBridge and on demand by the "Sync now" API (async invoke).
 * Phase 1: placeholder that records the run so the schedule can be verified after deploy.
 */
export const handler = async (event: { source?: string; requestedBy?: string; deviceIds?: string[] }) => {
  const trigger = event.source === 'aws.events' ? 'schedule' : 'manual';
  await writeAudit(SYSTEM_ACTOR, {
    action: 'attendance.sync',
    entityType: 'SYNC',
    entityId: 'punch-machines',
    summary: `Punch sync run (${trigger}) – device adapters arrive in Phase 4`,
    meta: { trigger, requestedBy: event.requestedBy, deviceIds: event.deviceIds },
  });
  return { ok: true, trigger };
};
