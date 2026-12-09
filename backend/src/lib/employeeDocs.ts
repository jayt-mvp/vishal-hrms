import { DeleteCommand, GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { EmployeeDocument } from '@hrms/shared';
import type { AuditActor } from './audit.ts';
import { ddb, T } from './db.ts';
import { activityItem } from './employees.ts';
import { key } from './table.ts';

/** An employee's other papers (bond, salary agreement …): employee-documents table, key employeeId / id. */
export async function listEmployeeDocs(employeeId: string): Promise<EmployeeDocument[]> {
  const out: EmployeeDocument[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const r = await ddb.send(
      new QueryCommand({
        TableName: T.employeeDocuments,
        KeyConditionExpression: 'employeeId = :e',
        ExpressionAttributeValues: { ':e': employeeId },
        ExclusiveStartKey: start,
      }),
    );
    for (const d of r.Items ?? []) out.push(d as EmployeeDocument);
    start = r.LastEvaluatedKey;
  } while (start);
  return out;
}

export async function getEmployeeDoc(employeeId: string, docId: string): Promise<EmployeeDocument | null> {
  if (!/^[a-f0-9-]{8,40}$/.test(docId)) return null;
  const r = await ddb.send(new GetCommand({ TableName: T.employeeDocuments, Key: key.employeeDoc(employeeId, docId) }));
  return (r.Item as EmployeeDocument | undefined) ?? null;
}

export const putEmployeeDoc = (d: EmployeeDocument) => ddb.send(new PutCommand({ TableName: T.employeeDocuments, Item: { ...d, ...key.employeeDoc(d.employeeId, d.id) } }));
export const deleteEmployeeDoc = (employeeId: string, docId: string) => ddb.send(new DeleteCommand({ TableName: T.employeeDocuments, Key: key.employeeDoc(employeeId, docId) }));

/** A line in the employee's activity log (outside saveEmployee – the record itself does not change). */
export async function addHistory(employeeId: string, actor: AuditActor, entry: { action: string; summary: string; remarks?: string }) {
  await ddb.send(new PutCommand({ TableName: T.employeeActivity, Item: activityItem(employeeId, actor, { at: new Date().toISOString(), ...entry }) }));
}
