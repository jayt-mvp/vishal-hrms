import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import express from 'express';
import session from 'express-session';
import { config, assertConfig } from './config.js';
import * as dl from './digilocker.js';
import { mockRouter } from './mock.js';

assertConfig();

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dataFile = path.join(root, 'data', 'onboarding.json');
const app = express();

if (config.isProd) app.set('trust proxy', 1);
app.use(express.json({ limit: '100kb' }));
app.use(
  session({
    name: 'hrms.sid',
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: config.isProd, maxAge: 60 * 60 * 1000 },
  }),
);

if (config.mock) app.use('/mock/public', mockRouter);

// ---------- OAuth: start + callback ----------
app.get('/auth/digilocker', (req, res) => {
  const { verifier, challenge } = dl.createPkce();
  const state = crypto.randomBytes(16).toString('hex');
  req.session.oauth = { state, verifier, createdAt: Date.now() };
  res.redirect(dl.buildAuthorizeUrl({ state, codeChallenge: challenge }));
});

app.get('/auth/digilocker/callback', async (req, res) => {
  const { code, state, error, error_description } = req.query;
  const pending = req.session.oauth;
  delete req.session.oauth;

  if (error) return res.redirect(`/?error=${encodeURIComponent(error_description || error)}`);
  if (!pending || !state || state !== pending.state || Date.now() - pending.createdAt > 10 * 60 * 1000) {
    return res.redirect('/?error=' + encodeURIComponent('Login session expired or invalid. Please try again.'));
  }
  try {
    const tok = await dl.exchangeCode({ code, codeVerifier: pending.verifier });
    // Regenerate session id after login to prevent fixation
    req.session.regenerate((err) => {
      if (err) return res.redirect('/?error=session');
      req.session.dl = tok;
      res.redirect('/');
    });
  } catch (e) {
    console.error('[digilocker] token exchange', e.status, e.body || e.message);
    res.redirect('/?error=' + encodeURIComponent('Could not complete DigiLocker sign-in.'));
  }
});

app.post('/auth/logout', (req, res) => req.session.destroy(() => res.json({ ok: true })));

// ---------- API ----------
function requireDl(req, res, next) {
  const t = req.session.dl;
  if (!t || Date.now() > t.expiresAt) return res.status(401).json({ error: 'not_connected' });
  next();
}
const wrap = (fn) => (req, res) =>
  fn(req, res).catch((e) => {
    console.error('[api]', e.status, e.body || e.message);
    const status = e.status === 401 ? 401 : 502;
    res.status(status).json({ error: status === 401 ? 'not_connected' : 'digilocker_error', message: e.message });
  });

app.get('/api/config', (_req, res) => res.json({ mock: config.mock }));

app.get('/api/me', requireDl, wrap(async (req, res) => {
  const t = req.session.dl;
  let profile = t.profile;
  try {
    profile = { ...profile, ...stripUndefined(await dl.getUser(t.accessToken)) };
  } catch (e) {
    console.warn('[api] user details unavailable, using token profile:', e.message);
  }
  res.json({ profile, expiresAt: t.expiresAt });
}));

app.get('/api/documents', requireDl, wrap(async (req, res) => {
  res.json({ items: await dl.listIssuedDocuments(req.session.dl.accessToken) });
}));

app.get('/api/documents/view', requireDl, wrap(async (req, res) => {
  const uri = String(req.query.uri || '');
  const format = req.query.format === 'xml' ? 'xml' : 'pdf';
  if (!uri) return res.status(400).json({ error: 'uri required' });
  const upstream = await dl.fetchDocument(req.session.dl.accessToken, uri, format);
  res.type(upstream.headers.get('content-type') || (format === 'xml' ? 'application/xml' : 'application/pdf'));
  res.setHeader('Content-Disposition', `inline; filename="${uri.replace(/[^\w.-]/g, '_')}.${format}"`);
  res.setHeader('Cache-Control', 'no-store');
  Readable.fromWeb(upstream.body).pipe(res);
}));

app.get('/api/eaadhaar', requireDl, wrap(async (req, res) => {
  res.json(await dl.getEAadhaar(req.session.dl.accessToken));
}));

// Save the verified onboarding record into the HRMS (local JSON store for now).
app.post('/api/onboarding', requireDl, wrap(async (req, res) => {
  const t = req.session.dl;
  const { employeeCode, email, documents = [], eaadhaar } = req.body || {};
  if (!employeeCode) return res.status(400).json({ error: 'employeeCode required' });

  const record = {
    id: crypto.randomUUID(),
    employeeCode: String(employeeCode).slice(0, 50),
    email: email ? String(email).slice(0, 200) : undefined,
    verifiedVia: config.mock ? 'digilocker-mock' : 'digilocker',
    digilockerId: t.profile.digilockerId,
    name: t.profile.name,
    dob: t.profile.dob,
    gender: t.profile.gender,
    // Only the masked Aadhaar + address are stored; never the full number or photo.
    aadhaar: eaadhaar ? { masked: eaadhaar.maskedAadhaar, address: eaadhaar.address } : undefined,
    documents: documents.slice(0, 50).map((d) => ({
      uri: String(d.uri), name: String(d.name || ''), docType: String(d.docType || ''), issuer: String(d.issuer || ''),
    })),
    consentAt: new Date().toISOString(),
  };

  await fs.mkdir(path.dirname(dataFile), { recursive: true });
  const all = JSON.parse(await fs.readFile(dataFile, 'utf8').catch(() => '[]'));
  all.push(record);
  await fs.writeFile(dataFile, JSON.stringify(all, null, 2));
  res.status(201).json(record);
}));

// NOTE: no endpoint lists saved records. Add one only behind your HRMS admin auth.

app.use(express.static(path.join(root, 'public')));

app.listen(config.port, () => {
  console.log(`HRMS onboarding running at ${config.appBaseUrl}`);
  console.log(config.mock ? 'DigiLocker: MOCK mode (fake provider, sample data)' : `DigiLocker: ${config.digilocker.baseUrl}`);
  console.log(`Redirect URI: ${config.digilocker.redirectUri}`);
});

function stripUndefined(o) {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ''));
}
