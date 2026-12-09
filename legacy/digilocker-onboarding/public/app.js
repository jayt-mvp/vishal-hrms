const $ = (s) => document.querySelector(s);
const show = (id) => ['#view-connect', '#view-review', '#view-done'].forEach((v) => ($(v).hidden = v !== id));

let eaadhaar = null;
let documents = [];

async function api(path, opts) {
  const res = await fetch(path, { credentials: 'same-origin', ...opts });
  if (res.status === 401) throw Object.assign(new Error('not_connected'), { status: 401 });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.message || body.error || `Request failed (${res.status})`);
  return body;
}

function showError(msg) {
  const el = $('#error');
  el.textContent = msg;
  el.hidden = !msg;
}

function fillKv(el, pairs) {
  el.replaceChildren(
    ...pairs.filter(([, v]) => v).flatMap(([k, v]) => {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = v;
      return [dt, dd];
    }),
  );
}

const genderLabel = (g) => ({ M: 'Male', F: 'Female', T: 'Transgender' })[g] || g;

async function loadReview() {
  const [{ profile }, docsRes, aadhaarRes] = await Promise.all([
    api('/api/me'),
    api('/api/documents').catch((e) => ({ error: e })),
    api('/api/eaadhaar').catch(() => null),
  ]);
  eaadhaar = aadhaarRes;

  fillKv($('#profile'), [
    ['Name', profile.name],
    ['Date of birth', profile.dob],
    ['Gender', genderLabel(profile.gender)],
    ['Aadhaar', eaadhaar?.maskedAadhaar],
    ['Address', eaadhaar?.address],
    ['Mobile', profile.mobile],
  ]);
  if (eaadhaar?.photo) {
    $('#photo').src = eaadhaar.photo;
    $('#photo').hidden = false;
  }

  const list = $('#docs');
  if (docsRes.error) {
    list.innerHTML = '<li class="muted">Could not load documents from DigiLocker.</li>';
    return;
  }
  documents = docsRes.items;
  $('#doc-count').textContent = `${documents.length} found`;
  if (!documents.length) {
    list.innerHTML = '<li class="muted">No issued documents in this DigiLocker account.</li>';
    return;
  }
  list.replaceChildren(
    ...documents.map((d, i) => {
      const li = document.createElement('li');
      li.innerHTML = `
        <label class="doc">
          <input type="checkbox" checked data-i="${i}">
          <span class="doc-main"><strong></strong><span class="muted small"></span></span>
        </label>
        <a class="btn small" target="_blank" rel="noopener">View</a>`;
      li.querySelector('strong').textContent = d.name;
      li.querySelector('.doc-main .muted').textContent = [d.issuer, d.date].filter(Boolean).join(' · ');
      li.querySelector('a').href = `/api/documents/view?uri=${encodeURIComponent(d.uri)}`;
      return li;
    }),
  );
}

$('#submit-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  showError('');
  const form = new FormData(e.target);
  const selected = [...document.querySelectorAll('#docs input[type=checkbox]:checked')].map((c) => documents[c.dataset.i]);
  const btn = e.target.querySelector('button[type=submit]');
  btn.disabled = true;
  try {
    const rec = await api('/api/onboarding', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        employeeCode: form.get('employeeCode'),
        email: form.get('email') || undefined,
        documents: selected,
        eaadhaar,
      }),
    });
    fillKv($('#done-summary'), [
      ['Employee code', rec.employeeCode],
      ['Name', rec.name],
      ['Aadhaar', rec.aadhaar?.masked],
      ['Documents', String(rec.documents.length)],
      ['Reference', rec.id.slice(0, 8)],
    ]);
    show('#view-done');
  } catch (err) {
    if (err.status === 401) return reset('Your DigiLocker session expired. Please connect again.');
    showError(err.message);
  } finally {
    btn.disabled = false;
  }
});

async function reset(msg) {
  await fetch('/auth/logout', { method: 'POST' }).catch(() => {});
  $('#logout').hidden = true;
  showError(msg || '');
  show('#view-connect');
}
$('#logout').addEventListener('click', () => reset());
$('#restart').addEventListener('click', () => reset());

(async function init() {
  const params = new URLSearchParams(location.search);
  if (params.get('error')) {
    showError(params.get('error'));
    history.replaceState(null, '', '/');
  }
  api('/api/config').then((c) => ($('#mock-banner').hidden = !c.mock)).catch(() => {});
  try {
    await loadReview();
    $('#logout').hidden = false;
    show('#view-review');
  } catch (err) {
    if (err.status !== 401) showError(err.message);
    show('#view-connect');
  }
})();
