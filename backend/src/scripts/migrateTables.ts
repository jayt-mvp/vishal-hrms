/**
 * Copies every module table from one prefix to another (08 Dec 2026) – used once to move the data the
 * local server kept in ve-hrms-localdev into the deployed dev stack's ve-hrms-dev tables, so AWS has
 * only the dev and prod environments.
 *
 *   npm run tables:migrate -- --from ve-hrms-localdev --to ve-hrms-dev            (dry run: reports only)
 *   npm run tables:migrate -- --from ve-hrms-localdev --to ve-hrms-dev --apply
 *
 * PII encrypted with the local key (CRYPTO_MODE=local, "local:…") is decrypted with LOCAL_CRYPTO_KEY
 * and encrypted again with the target's KMS key (--pii-key, default PiiKeyArn in infra/cdk-outputs.json).
 * The Aadhaar / PAN duplicate hashes (HMAC_SECRET locally) are worked out again with the KMS HMAC key
 * (--hmac-key, default HmacKeyArn), in the employee rows and in the registry's UNQ# guards alike.
 * Items already in the target are left alone (never overwritten). The source tables are not changed.
 */
import { createDecipheriv, createHash, createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { EncryptCommand, GenerateMacCommand, KMSClient } from '@aws-sdk/client-kms';
import { DynamoDBDocumentClient, PutCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { config } from '../lib/config.ts';
import { MODULE_TABLES, MODULES, tableName, type ModuleTable } from '../lib/table.ts';

/** the encrypted attributes and the purpose (encryption context) each was sealed with – lib/employees.ts */
const PURPOSE: Record<string, string> = {
  aadhaarEnc: 'aadhaar',
  crAadhaarEnc: 'aadhaar',
  bankAccountEnc: 'bank-account',
  crBankAccountEnc: 'bank-account',
  nomineeAadhaarEnc: 'nominee-aadhaar',
  crNomineeAadhaarEnc: 'nominee-aadhaar',
};
const PAN_KEYS = ['pan', 'crPan'];

type Item = Record<string, unknown>;

function outputs(): { pii?: string; hmac?: string; prefix?: string } {
  try {
    const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../infra/cdk-outputs.json');
    const all = JSON.parse(readFileSync(file, 'utf8')) as Record<string, Record<string, string>>;
    const o = Object.assign({}, ...Object.values(all)) as Record<string, string>;
    return { pii: o.PiiKeyArn, hmac: o.HmacKeyArn, prefix: o.TablePrefix };
  } catch {
    return {};
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      from: { type: 'string' },
      to: { type: 'string' },
      apply: { type: 'boolean', default: false },
      'pii-key': { type: 'string' },
      'hmac-key': { type: 'string' },
    },
  });
  const out = outputs();
  const from = values.from;
  const to = values.to;
  const piiKey = values['pii-key'] ?? out.pii;
  const hmacKey = values['hmac-key'] ?? out.hmac;
  if (!from || !to) throw new Error('Give --from <prefix> and --to <prefix>');
  if (from === to) throw new Error('--from and --to are the same');
  if (!piiKey || !hmacKey) throw new Error('No KMS keys: pass --pii-key and --hmac-key (or deploy so infra/cdk-outputs.json has them)');
  if (out.prefix && out.prefix !== to) console.warn(`[migrate] note: infra/cdk-outputs.json is for ${out.prefix}, copying into ${to}`);

  const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: config.region }), { marshallOptions: { removeUndefinedValues: true } });
  const kms = new KMSClient({ region: config.region });
  const localKey = createHash('sha256').update(config.localCryptoKey).digest();

  const localDecrypt = (cipher: string, purpose: string) => {
    const buf = Buffer.from(cipher.slice('local:'.length), 'base64');
    const d = createDecipheriv('aes-256-gcm', localKey, buf.subarray(0, 12));
    d.setAAD(Buffer.from(purpose));
    d.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
  };
  const kmsEncrypt = async (plain: string, purpose: string) => {
    const r = await kms.send(new EncryptCommand({ KeyId: piiKey, Plaintext: Buffer.from(plain), EncryptionContext: { purpose } }));
    return 'kms:' + Buffer.from(r.CiphertextBlob!).toString('base64');
  };
  const localHmac = (v: string) => createHmac('sha256', config.hmacSecret).update(v).digest('hex');
  const kmsHmac = async (v: string) => {
    const r = await kms.send(new GenerateMacCommand({ KeyId: hmacKey, MacAlgorithm: 'HMAC_SHA_256', Message: Buffer.from(v) }));
    return Buffer.from(r.Mac!).toString('hex');
  };

  // 1. read everything
  const data = {} as Record<ModuleTable, Item[]>;
  for (const m of MODULES) {
    const items: Item[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const r = await ddb.send(new ScanCommand({ TableName: tableName(from, m), ExclusiveStartKey: start }));
      items.push(...((r.Items ?? []) as Item[]));
      start = r.LastEvaluatedKey;
    } while (start);
    data[m] = items;
  }

  // 2. every Aadhaar / PAN in the data → its old (local) hash and its new (KMS) hash
  const hashMap = new Map<string, string>();
  const plainOf = new Map<string, string>(); // cipher → plaintext, decrypted once
  const visit = async (v: unknown): Promise<void> => {
    if (Array.isArray(v)) for (const x of v) await visit(x);
    else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v as Item)) {
        if (typeof x === 'string' && PURPOSE[k] && x.startsWith('local:')) {
          const plain = localDecrypt(x, PURPOSE[k]);
          plainOf.set(x, plain);
          if (PURPOSE[k] === 'aadhaar') hashMap.set(localHmac(`AADHAAR:${plain}`), await kmsHmac(`AADHAAR:${plain}`));
        } else if (typeof x === 'string' && x && PAN_KEYS.includes(k)) {
          hashMap.set(localHmac(`PAN:${x}`), await kmsHmac(`PAN:${x}`));
        } else await visit(x);
      }
    }
  };
  for (const m of MODULES) for (const it of data[m]) await visit(it);

  // 3. rewrite: local ciphertext → KMS ciphertext, old hashes → new (also inside UNQ#AADHAAR#<hash> keys)
  const problems: string[] = [];
  const rewrite = async (v: unknown, where: string): Promise<unknown> => {
    if (Array.isArray(v)) return Promise.all(v.map((x, i) => rewrite(x, `${where}[${i}]`)));
    if (v && typeof v === 'object') {
      const o: Item = {};
      for (const [k, x] of Object.entries(v as Item)) {
        if (typeof x === 'string' && x.startsWith('local:')) {
          if (!PURPOSE[k]) problems.push(`${where}.${k}: local ciphertext under an attribute this script does not know`);
          o[k] = PURPOSE[k] ? await kmsEncrypt(plainOf.get(x)!, PURPOSE[k]) : x;
        } else o[k] = await rewrite(x, `${where}.${k}`);
      }
      return o;
    }
    if (typeof v === 'string') {
      if (hashMap.has(v)) return hashMap.get(v);
      const m = /^(UNQ#(?:AADHAAR|PAN)#)([0-9a-f]{64})$/.exec(v);
      if (m) {
        if (hashMap.has(m[2])) return m[1] + hashMap.get(m[2]);
        problems.push(`${where}: ${m[1]}… guard whose number is not in any employee row – left as is`);
      }
    }
    return v;
  };
  const migrated = {} as Record<ModuleTable, Item[]>;
  for (const m of MODULES) migrated[m] = (await Promise.all(data[m].map((it, i) => rewrite(it, `${m}#${i}`)))) as Item[];

  // 4. write (never over an item already in the target)
  let written = 0;
  let existing = 0;
  for (const m of MODULES) {
    const def = MODULE_TABLES[m];
    const cond = `attribute_not_exists(#pk)`;
    let w = 0;
    let e = 0;
    for (const it of migrated[m]) {
      if (!values.apply) continue;
      try {
        await ddb.send(new PutCommand({ TableName: tableName(to, m), Item: it, ConditionExpression: cond, ExpressionAttributeNames: { '#pk': def.pk } }));
        w++;
      } catch (err) {
        if ((err as Error).name === 'ConditionalCheckFailedException') e++;
        else throw err;
      }
    }
    written += w;
    existing += e;
    if (data[m].length) console.log(`[migrate] ${tableName(from, m)} → ${tableName(to, m)}: ${data[m].length} item(s)${values.apply ? `, ${w} written, ${e} already there` : ''}`);
  }
  console.log(`[migrate] PII re-encrypted: ${plainOf.size} value(s); duplicate hashes redone: ${hashMap.size}`);
  for (const p of problems) console.warn(`[migrate] ! ${p}`);
  console.log(values.apply ? `[migrate] done: ${written} written, ${existing} already in ${to}` : '[migrate] dry run – nothing written; add --apply to copy');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
