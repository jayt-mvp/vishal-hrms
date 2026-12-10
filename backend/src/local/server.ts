/**
 * Local dev server: turns HTTP requests into API Gateway REST events and calls the
 * same Lambda handler used in AWS. Also serves signed local document URLs.
 * Never deployed.
 */
import http from 'node:http';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import type { APIGatewayProxyEvent } from 'aws-lambda';
import { handler } from '../handlers/api.ts';
import { handler as punchSync } from '../handlers/punchSync.ts';
import { handler as exitSweep } from '../handlers/exitSweep.ts';
import { config } from '../lib/config.ts';
import { localPath, verifyLocal } from '../lib/storage.ts';
import { LocalDirectory } from '../lib/directory.local.ts';
import { CognitoJwtVerifier } from 'aws-jwt-verify';

/**
 * AUTH_MODE=cognito locally: there is no API Gateway, so verify the ID token here and
 * hand the router the same `authorizer.claims` shape the Cognito authorizer produces.
 */
const verifier =
  config.authMode === 'cognito'
    ? (() => {
        if (!config.userPoolId || !config.userPoolClientId) {
          throw new Error('AUTH_MODE=cognito needs USER_POOL_ID and USER_POOL_CLIENT_ID in .env (see `npm run deploy:auth`)');
        }
        return CognitoJwtVerifier.create({ userPoolId: config.userPoolId, clientId: config.userPoolClientId, tokenUse: 'id' });
      })()
    : null;

async function gatewayClaims(authorization: string | undefined): Promise<Record<string, string> | undefined> {
  if (!verifier || !authorization) return undefined;
  try {
    const payload = await verifier.verify(authorization.replace(/^Bearer\s+/i, ''));
    // API Gateway passes every claim as a string; groups as "[A B]"
    return Object.fromEntries(
      Object.entries(payload).map(([k, v]) => [k, Array.isArray(v) ? `[${v.join(' ')}]` : String(v)]),
    );
  } catch {
    return undefined; // API Gateway would answer 401 before the Lambda runs
  }
}

function readBody(req: http.IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error('too large'), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function serveStorage(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
  const key = decodeURIComponent(url.pathname.replace(/^\/local-storage\//, ''));
  const op = req.method === 'PUT' ? 'put' : 'get';
  if (!verifyLocal(op, key, url.searchParams)) {
    res.writeHead(403).end('Signature invalid or expired');
    return;
  }
  const file = localPath(key);
  if (op === 'put') {
    const max = Number(url.searchParams.get('max') || 0);
    if (req.headers['content-type'] !== url.searchParams.get('ct')) {
      res.writeHead(400).end('Content-Type mismatch');
      return;
    }
    const body = await readBody(req, max);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, body);
    await fs.writeFile(file + '.meta.json', JSON.stringify({ contentType: req.headers['content-type'] }));
    res.writeHead(200).end();
    return;
  }
  try {
    const meta = JSON.parse(await fs.readFile(file + '.meta.json', 'utf8'));
    res.writeHead(200, { 'Content-Type': meta.contentType, 'Cache-Control': 'no-store' });
    createReadStream(file).pipe(res);
  } catch {
    res.writeHead(404).end('Not found');
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  try {
    if (url.pathname.startsWith('/local-storage/')) return await serveStorage(req, res, url);

    // Local stand-in for the EventBridge schedule / async invoke
    if (url.pathname === '/local/punch-sync' && req.method === 'POST') {
      const out = await punchSync({ source: 'local' });
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(out));
      return;
    }

    // Local stand-in for the daily scheduled-exit job (EventBridge in AWS); ?today=YYYY-MM-DD to try a date
    if (url.pathname === '/local/exit-sweep' && req.method === 'POST') {
      const out = await exitSweep({ source: 'local', today: url.searchParams.get('today') ?? undefined });
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(out));
      return;
    }

    // AUTH_MODE=dev sign-in: email + password checked against the local directory and
    // LOCAL_DEV_PASSWORD (Cognito does this in AWS). Not an API route, never deployed.
    if (url.pathname === '/local/dev-login' && req.method === 'POST') {
      const send = (status: number, body: unknown) =>
        res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(body));
      if (config.authMode !== 'dev') return send(404, { message: 'Not available' });
      let email = '';
      let password = '';
      try {
        const b = JSON.parse((await readBody(req, 10_000)).toString('utf8')) as { email?: unknown; password?: unknown };
        email = String(b.email ?? '').trim().toLowerCase();
        password = String(b.password ?? '');
      } catch {
        return send(400, { message: 'Enter your email and password' });
      }
      const user = (await new LocalDirectory().list()).find((u) => u.email === email);
      const a = Buffer.from(password);
      const b = Buffer.from(config.localDevPassword);
      const pwOk = a.length === b.length && timingSafeEqual(a, b);
      // Same message for unknown email and wrong password, like Cognito
      if (!user || !pwOk) return send(401, { message: 'Incorrect email or password.' });
      if (!user.enabled) return send(401, { message: 'User is disabled.' });
      console.log(`[dev-login] ${email} signed in`);
      return send(200, { sub: user.sub });
    }

    let claims: Record<string, string> | undefined;
    if (verifier && url.pathname.startsWith('/api/') && url.pathname !== '/api/health') {
      claims = await gatewayClaims(req.headers.authorization);
      if (!claims) {
        res.writeHead(401, { 'Content-Type': 'application/json' }).end(JSON.stringify({ message: 'Unauthorized' }));
        console.log(`${req.method} ${url.pathname} → \x1b[31m401\x1b[0m (token)`);
        return;
      }
    }

    const body = await readBody(req, 6 * 1024 * 1024);
    const query = Object.fromEntries(url.searchParams);
    const event = {
      httpMethod: req.method ?? 'GET',
      path: url.pathname,
      resource: url.pathname,
      headers: req.headers as Record<string, string>,
      multiValueHeaders: {},
      queryStringParameters: Object.keys(query).length ? query : null,
      multiValueQueryStringParameters: null,
      pathParameters: null,
      stageVariables: null,
      body: body.length ? body.toString('utf8') : null,
      isBase64Encoded: false,
      requestContext: {
        requestId: randomUUID(),
        identity: { sourceIp: req.socket.remoteAddress },
        ...(claims ? { authorizer: { claims } } : {}),
      },
    } as unknown as APIGatewayProxyEvent;

    const out = await handler(event);
    res.writeHead(out.statusCode, out.headers as Record<string, string>).end(out.body);
    const tag = out.statusCode >= 400 ? `\x1b[31m${out.statusCode}\x1b[0m` : out.statusCode;
    console.log(`${req.method} ${url.pathname} → ${tag}`);
  } catch (e) {
    const status = (e as { status?: number }).status ?? 500;
    console.error(e);
    if (!res.headersSent) res.writeHead(status).end(String((e as Error).message));
  }
});

server.listen(config.apiPort, () => {
  console.log(`[api] local Lambda server on http://localhost:${config.apiPort}`);
  console.log(`[api] auth=${config.authMode} storage=${config.storageMode} crypto=${config.cryptoMode} tables=${config.tablePrefix}-*`);
  // scheduled exits: once at start (catches up days the server was off), then every 24 hours
  const sweep = () =>
    exitSweep({ source: 'local' })
      .then((r) => {
        if (r.exited.length) console.log(`[api] scheduled exits: ${r.exited.map((x) => x.name).join(', ')} marked exited`);
        if (r.drafts.removed.length) console.log(`[api] drafts removed: ${r.drafts.removed.length}`);
      })
      .catch((e) => console.error('[api] scheduled exits failed', e));
  void sweep();
  setInterval(() => void sweep(), 24 * 60 * 60 * 1000).unref();
});
