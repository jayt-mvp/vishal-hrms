import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { validateCompany, type Company } from '@hrms/shared';
import { actorOf, auditItem, listAudit } from '../lib/audit.ts';
import { companyItem, companyView, listCompanies } from '../lib/companies.ts';
import { ddb, T } from '../lib/db.ts';
import { HttpError, badRequest, created, notFound, type ApiRequest, type Handler } from '../lib/http.ts';
import { pageOf } from '../lib/paging.ts';

/**
 * Group companies and their employee-number series (09 Dec 2026, replaces Settings → Serial numbers).
 * GET for everyone signed in (company dropdowns); adding and changing need serial.manage (Super Admin).
 */

function fail(errors: Record<string, string>) {
  const e = Object.fromEntries(Object.entries(errors).filter(([, v]) => v));
  if (Object.keys(e).length) throw badRequest(Object.values(e).join('. '), { fields: e });
}

export const list: Handler = async () => ({ items: (await listCompanies()).map(companyView) });

/** Every change to a company or its series, newest first – with the old Serial numbers log before 09 Dec 2026. */
export const log: Handler = async ({ query }) => {
  const [companies, serial] = await Promise.all([listAudit({ entityType: 'COMPANY', entityId: 'ALL' }), listAudit({ entityType: 'SERIAL', entityId: 'UIN' })]);
  const items = [...companies.items, ...serial.items].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return pageOf(items, query ?? {});
};

async function write(req: ApiRequest, before: Company | null, after: Company, summary: string) {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const k of ['name', 'active', 'prefix', 'digits', 'last'] as const) {
    if (!before || before[k] !== after[k]) changes[k] = { from: before ? before[k] : null, to: after[k] };
  }
  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: T.registry,
              Item: companyItem(after),
              // a new code must be free; a change only if nobody (an approval or another admin) moved it meanwhile
              ...(before
                ? { ConditionExpression: 'version = :v', ExpressionAttributeValues: { ':v': before.version } }
                : { ConditionExpression: 'attribute_not_exists(pk)' }),
            },
          },
          {
            Put: {
              TableName: T.audit,
              Item: auditItem(actorOf(req.user, req.sourceIp), {
                action: before ? 'company.update' : 'company.create',
                entityType: 'COMPANY',
                entityId: 'ALL',
                summary,
                changes,
                meta: { company: after.code },
              }),
            },
          },
        ],
      }),
    );
  } catch (e) {
    if ((e as Error).name === 'TransactionCanceledException') {
      throw new HttpError(409, 'conflict', before
        ? `${after.code} changed while you were editing (a number may have just been issued). Reload and try again.`
        : `${after.code} already exists`);
    }
    throw e;
  }
}

export const create: Handler = async (req) => {
  const all = await listCompanies();
  const { value, errors } = validateCompany((req.body ?? {}) as Record<string, unknown>, null, all);
  fail(errors);
  const now = new Date().toISOString();
  const c: Company = {
    code: value.code!,
    name: value.name!,
    active: value.active ?? true,
    prefix: value.prefix!,
    digits: value.digits ?? 6,
    last: value.last ?? 0,
    issuedCount: 0,
    version: 1,
    createdAt: now,
    updatedAt: now,
    updatedBy: req.user.name,
  };
  const view = companyView(c);
  await write(req, null, c, `Added company ${c.code} – ${c.name}; its first employee number will be ${view.next}`);
  return created(view);
};

export const update: Handler = async (req) => {
  const all = await listCompanies();
  const cur = all.find((c) => c.code === String(req.params.code ?? '').toUpperCase());
  if (!cur) throw notFound('Company');
  const { value, errors } = validateCompany((req.body ?? {}) as Record<string, unknown>, cur, all.filter((c) => c.code !== cur.code));
  fail(errors);
  const next: Company = {
    ...cur,
    name: value.name ?? cur.name,
    active: value.active ?? cur.active,
    prefix: value.prefix ?? cur.prefix,
    digits: value.digits ?? cur.digits,
    last: value.last ?? cur.last,
    version: cur.version + 1,
    updatedAt: new Date().toISOString(),
    updatedBy: req.user.name,
  };
  const view = companyView(next);
  const series = value.prefix !== undefined || value.digits !== undefined || value.last !== undefined;
  const what = [
    value.name !== undefined && `renamed to ${next.name}`,
    value.active !== undefined && (next.active ? 'switched on' : 'switched off'),
    series && `next number is ${view.next}`,
  ].filter(Boolean).join(', ');
  await write(req, cur, next, `Company ${cur.code}: ${what}`);
  return view;
};
