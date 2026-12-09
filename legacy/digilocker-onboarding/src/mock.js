// A fake DigiLocker provider for local development (DIGILOCKER_MOCK=true).
// It serves the same paths the real client calls, so the full OAuth + PKCE flow is exercised.
// All data here is obviously fictional sample data.
import crypto from 'node:crypto';
import express from 'express';
import { config } from './config.js';

const codes = new Map(); // code -> { challenge, redirectUri }
const tokens = new Set();

const SAMPLE_USER = {
  digilockerid: 'mock-0000-1111-2222',
  name: 'Test Employee',
  dob: '15081995',
  gender: 'M',
  eaadhaar: 'Y',
  mobile: '9000000001',
};

const SAMPLE_DOCS = [
  { name: 'PAN Verification Record', doctype: 'PANCR', issuer: 'Income Tax Department', issuerid: 'in.gov.pan', uri: 'in.gov.pan-PANCR-MOCK1234X' },
  { name: 'Class XII Marksheet', doctype: 'HSCER', issuer: 'Sample Board of Education', issuerid: 'in.sample.board', uri: 'in.sample.board-HSCER-2013001' },
  { name: 'Driving Licence', doctype: 'DRVLC', issuer: 'Ministry of Road Transport', issuerid: 'in.gov.transport', uri: 'in.gov.transport-DRVLC-MOCK0001' },
  { name: 'B.Tech Degree Certificate', doctype: 'DGCER', issuer: 'Sample University', issuerid: 'in.sample.univ', uri: 'in.sample.univ-DGCER-17BT001' },
].map((d) => ({ ...d, type: 'file', size: '', date: '01-06-2024', parent: '', mime: ['application/pdf', 'application/xml'], description: d.name }));

export const mockRouter = express.Router();
const p = config.digilocker.paths;

mockRouter.get(p.authorize, (req, res) => {
  const { client_id, redirect_uri, state, code_challenge, code_challenge_method } = req.query;
  if (client_id !== config.digilocker.clientId || code_challenge_method !== 'S256' || !code_challenge) {
    return res.status(400).send('Invalid authorize request');
  }
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  res.send(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Mock DigiLocker consent</title>
<style>body{font-family:system-ui;max-width:420px;margin:40px auto;padding:0 16px;color:#1a1a1a}
.banner{background:#fff3cd;border:1px solid #e0c36a;padding:8px 12px;border-radius:6px;font-size:13px}
button{font:inherit;padding:10px 18px;border-radius:6px;border:1px solid #888;cursor:pointer;margin-right:8px}
.ok{background:#1f5fbf;color:#fff;border-color:#1f5fbf}</style></head><body>
<p class="banner">MOCK provider for local development. This is not DigiLocker.</p>
<h2>Share documents with the HRMS?</h2>
<p>The app is asking for: your profile, issued documents and eAadhaar.</p>
<form method="post" action="${esc(config.digilocker.baseUrl + p.authorize)}">
<input type="hidden" name="redirect_uri" value="${esc(redirect_uri)}">
<input type="hidden" name="state" value="${esc(state)}">
<input type="hidden" name="code_challenge" value="${esc(code_challenge)}">
<button class="ok" name="decision" value="allow">Allow</button>
<button name="decision" value="deny">Deny</button>
</form></body></html>`);
});

mockRouter.post(p.authorize, express.urlencoded({ extended: false }), (req, res) => {
  const { redirect_uri, state, code_challenge, decision } = req.body;
  if (redirect_uri !== config.digilocker.redirectUri) return res.status(400).send('redirect_uri mismatch');
  const target = new URL(redirect_uri);
  target.searchParams.set('state', state);
  if (decision !== 'allow') {
    target.searchParams.set('error', 'access_denied');
    target.searchParams.set('error_description', 'User denied consent');
  } else {
    const code = crypto.randomBytes(16).toString('hex');
    codes.set(code, { challenge: code_challenge, redirectUri: redirect_uri });
    target.searchParams.set('code', code);
  }
  res.redirect(target.toString());
});

mockRouter.post(p.token, express.urlencoded({ extended: false }), (req, res) => {
  const { code, code_verifier, client_id, client_secret, redirect_uri, grant_type } = req.body;
  const entry = codes.get(code);
  codes.delete(code);
  const challenge = code_verifier && crypto.createHash('sha256').update(code_verifier).digest('base64url');
  if (
    grant_type !== 'authorization_code' ||
    !entry ||
    entry.challenge !== challenge ||
    entry.redirectUri !== redirect_uri ||
    client_id !== config.digilocker.clientId ||
    client_secret !== config.digilocker.clientSecret
  ) {
    return res.status(400).json({ error: 'invalid_grant' });
  }
  const access_token = crypto.randomBytes(20).toString('hex');
  tokens.add(access_token);
  res.json({
    access_token,
    expires_in: 3600,
    token_type: 'Bearer',
    scope: 'files.issueddocs userdetails',
    refresh_token: crypto.randomBytes(20).toString('hex'),
    ...SAMPLE_USER,
    reference_key: 'mock-ref',
  });
});

function requireToken(req, res, next) {
  const t = (req.get('authorization') || '').replace(/^Bearer /, '');
  if (!tokens.has(t)) return res.status(401).json({ error: 'invalid_token' });
  next();
}

mockRouter.get(p.user, requireToken, (_req, res) => res.json(SAMPLE_USER));
mockRouter.get(p.issuedFiles, requireToken, (_req, res) => res.json({ items: SAMPLE_DOCS, resource: 'issued' }));

mockRouter.get(`${p.file}/:uri`, requireToken, (req, res) => {
  const doc = SAMPLE_DOCS.find((d) => d.uri === req.params.uri);
  if (!doc) return res.status(404).json({ error: 'not_found' });
  res.type('application/pdf').send(samplePdf(`${doc.name} - MOCK SAMPLE`, doc.issuer));
});

mockRouter.get(`${p.xml}/:uri`, requireToken, (req, res) => {
  const doc = SAMPLE_DOCS.find((d) => d.uri === req.params.uri);
  if (!doc) return res.status(404).json({ error: 'not_found' });
  res.type('application/xml').send(`<?xml version="1.0"?><Certificate type="${doc.doctype}" number="${doc.uri}" issuer="${doc.issuer}"><IssuedTo><Person name="${SAMPLE_USER.name}"/></IssuedTo></Certificate>`);
});

mockRouter.get(p.eaadhaar, requireToken, (_req, res) => {
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>
<Certificate><CertificateData><KycRes><UidData uid="xxxxxxxx0000">
<Poi name="Test Employee" dob="15-08-1995" gender="M"/>
<Poa co="S/O Sample Parent" house="12" street="Sample Street" loc="Sample Nagar" vtc="Sample City" dist="Sample District" state="Sample State" pc="000000"/>
</UidData></KycRes></CertificateData></Certificate>`);
});

// Minimal valid one-page PDF with two lines of text.
function samplePdf(title, subtitle) {
  const clean = (s) => s.replace(/[()\\]/g, '');
  const content = `BT /F1 18 Tf 60 760 Td (${clean(title)}) Tj 0 -28 Td /F1 12 Tf (Issuer: ${clean(subtitle)}) Tj 0 -20 Td (Fictional data generated by the local mock provider.) Tj ET`;
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
