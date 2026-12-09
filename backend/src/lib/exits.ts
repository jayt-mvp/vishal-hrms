import { DeleteCommand, ScanCommand, type TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { istDate } from '@hrms/shared';
import { SYSTEM_ACTOR, writeAudit } from './audit.ts';
import { ddb, T } from './db.ts';
import { getEmployee, saveEmployee } from './employees.ts';
import { withEndedPeriod } from './servicePeriods.ts';
import { key } from './table.ts';

/**
 * Scheduled exits (decided 03 Dec 2026).
 *
 * "Mark exit" with a date of today or earlier marks the employee Exited at once. A later date is
 * queued: the employee stays Approved / Active (still working) with `exit` filled in, and one
 * row in the employee-exits table (employeeId / date) waits for the daily job – handlers/exitSweep.ts,
 * every 24 hours just after midnight IST – which marks everyone whose date has come as Exited.
 * Changing or cancelling the exit replaces / removes the queue item in the same transaction,
 * and the job re-checks the employee before acting, so a stale item is simply cleared.
 */

type TxItem = NonNullable<ConstructorParameters<typeof TransactWriteCommand>[0]['TransactItems']>[number];

export const exitQueuePut = (date: string, employeeId: string): TxItem => ({
  Put: { TableName: T.employeeExits, Item: key.exit(employeeId, date) },
});
export const exitQueueDelete = (date: string, employeeId: string): TxItem => ({
  Delete: { TableName: T.employeeExits, Key: key.exit(employeeId, date) },
});

/** Queue items dated `today` or earlier (an earlier one = a missed run; it is applied now).
 *  The table only holds exits still waiting, so it is read whole. */
export async function dueExits(today: string): Promise<{ date: string; employeeId: string }[]> {
  const out: { date: string; employeeId: string }[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const r = await ddb.send(
      new ScanCommand({
        TableName: T.employeeExits,
        FilterExpression: '#d <= :today',
        ExpressionAttributeNames: { '#d': 'date' },
        ExpressionAttributeValues: { ':today': today },
        ConsistentRead: true,
        ExclusiveStartKey: start,
      }),
    );
    for (const it of r.Items ?? []) out.push({ date: String(it.date), employeeId: String(it.employeeId) });
    start = r.LastEvaluatedKey;
  } while (start);
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export interface ExitRun {
  today: string;
  exited: { id: string; name: string; date: string }[];
  /** queue items whose exit was cancelled / moved / already done */
  cleared: number;
  /** left in the queue for the next run (e.g. the record was being edited at that moment) */
  failed: { id: string; error: string }[];
}

/** The daily job: every queued exit whose date has come → Exited. Safe to run any number of times. */
export async function applyDueExits(today = istDate(), trigger = 'schedule'): Promise<ExitRun> {
  const run: ExitRun = { today, exited: [], cleared: 0, failed: [] };
  for (const { date, employeeId } of await dueExits(today)) {
    const e = await getEmployee(employeeId);
    const stillDue = e && (e.status === 'APPROVED' || e.status === 'ACTIVE') && e.exit?.date === date;
    if (!stillDue) {
      await ddb.send(new DeleteCommand({ TableName: T.employeeExits, Key: key.exit(employeeId, date) }));
      run.cleared++;
      continue;
    }
    const who = `${e.name || 'unnamed'}${e.uin ? ` (${e.uin})` : ''}`;
    try {
      await saveEmployee({
        before: e,
        // the period that ended goes into the service history (GP number, dates, site, designation …)
        after: { ...e, status: 'EXITED', previousService: await withEndedPeriod(e, e.exit!), updatedAt: new Date().toISOString() },
        actor: SYSTEM_ACTOR,
        history: { action: 'exit', summary: `Exited on ${date}`, remarks: `${e.exit!.reason} – scheduled by ${e.exit!.by}` },
        audit: { action: 'employee.exit', summary: `${who} exited on ${date} (scheduled by ${e.exit!.by})`, meta: { reason: e.exit!.reason, scheduledBy: e.exit!.by, trigger } },
        extra: [{ item: exitQueueDelete(date, employeeId), name: 'exit-queue' }],
      });
      run.exited.push({ id: employeeId, name: who, date });
    } catch (err) {
      run.failed.push({ id: employeeId, error: (err as Error).message });
    }
  }
  await writeAudit(SYSTEM_ACTOR, {
    action: 'employee.exit.run',
    entityType: 'SYNC',
    entityId: 'exit-queue',
    summary: `Scheduled exits for ${today} (${trigger}): ${run.exited.length} marked exited${run.failed.length ? `, ${run.failed.length} left for the next run` : ''}`,
    meta: { ...run },
  });
  return run;
}
