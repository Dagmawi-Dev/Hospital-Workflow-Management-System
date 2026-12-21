const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { createApp } = require('../server/app.cjs');
const { HttpError, patientFields, appointmentFields, doctorFields, instant, hashPassword } = require('../server/security.cjs');

// In-memory store matching store.cjs contracts for HTTP & concurrency tests
function createMemoryStore() {
  const accounts = new Map();
  const patients = new Map();
  const sessions = new Map();
  const doctors = new Map();
  const appointments = new Map();
  const notifications = new Map();
  const audit = [];

  return {
    accounts, patients, sessions, doctors, appointments, notifications, audit,
    ping: async () => ({ ok: 1 }),
    account: async email => [...accounts.values()].find(a => a.email === email) ?? null,
    session: async hash => {
      const s = sessions.get(hash);
      if (!s || s.expiresAt <= new Date()) return null;
      const acct = accounts.get(s.accountId);
      return acct?.active ? { _id: acct._id, role: acct.role } : null;
    },
    signIn: async (sessionRecord, event) => {
      sessions.set(sessionRecord.tokenHash, sessionRecord);
      audit.push(event);
    },
    signOut: async hash => sessions.delete(hash),
    event: async e => audit.push(e),
    audit: async () => [...audit].reverse().slice(0, 100),
    register: async (fields, account, event) => {
      const norm = fields.fullName.normalize('NFKC').toLowerCase();
      const identityKey = `${norm}|${fields.phone}|${fields.birthDate}`;
      for (const existing of patients.values()) {
        if (existing._identityKey === identityKey) {
          const err = new Error('Duplicate key');
          err.code = 11000;
          throw err;
        }
      }
      let accountId;
      if (account) {
        if ([...accounts.values()].some(a => a.email === account.email)) {
          const err = new Error('Duplicate email');
          err.code = 11000;
          throw err;
        }
        accountId = randomUUID();
        accounts.set(accountId, { ...account, _id: accountId, active: true, role: 'patient' });
      }
      const patientId = `P-${randomUUID().toUpperCase()}`;
      const record = { patientId, ...fields, ...(accountId ? { accountId } : {}), _identityKey: identityKey };
      patients.set(patientId, record);
      audit.push({ ...event, actor: accountId ?? event.actor, target: patientId });
      return { patientId, ...fields };
    },
    patient: async filter => {
      for (const p of patients.values()) {
        if (filter.patientId && p.patientId === filter.patientId) {
          const { _identityKey, accountId, ...clean } = p;
          return clean;
        }
        if (filter.accountId && p.accountId === filter.accountId) {
          const { _identityKey, accountId, ...clean } = p;
          return clean;
        }
      }
      return null;
    },
    search: async q => {
      const key = q.normalize('NFKC').toLowerCase();
      return [...patients.values()]
        .filter(p => p.patientId === q.toUpperCase() || p.fullName.normalize('NFKC').toLowerCase().includes(key))
        .map(({ patientId, fullName }) => ({ patientId, fullName }));
    },
    updateOwn: async (accountId, changes, event) => {
      const found = [...patients.values()].find(p => p.accountId === accountId);
      if (!found) return null;
      Object.assign(found, changes);
      audit.push({ ...event, target: found.patientId });
      const { _identityKey, accountId: _a, ...clean } = found;
      return clean;
    },
    update: async (patientId, fields, event) => {
      const found = patients.get(patientId);
      if (!found) return null;
      Object.assign(found, fields);
      audit.push(event);
      return { patientId, ...fields };
    },
  };
}

// --- Existing Sprint 1 tests ---
test('normalizes patient fields and rejects impossible and future birth dates', () => {
  const details = { fullName: '  ሰሚራ   Demo ', phone: '+251 911-000-001', birthDate: '2000-02-29' };
  assert.deepEqual(patientFields(details, '2026-12-10'), {
    fullName: 'ሰሚራ Demo', phone: '+251911000001', birthDate: '2000-02-29',
  });
  for (const birthDate of ['2001-02-29', '2027-01-01', '0000-01-01']) {
    assert.throws(() => patientFields({ ...details, birthDate }, '2026-12-10'), { status: 400 });
  }
});

test('sign-in, role denial, audit-required failure and session revocation', async t => {
  const password = 'fictional password';
  const account = { _id: 'sample-account', role: 'patient', active: true, passwordHash: await hashPassword(password) };
  const sessions = new Map();
  const audit = [];
  const store = {
    account: async () => account,
    session: async hash => sessions.get(hash),
    signIn: async (session, event) => { sessions.set(session.tokenHash, account); audit.push(event); },
    signOut: async hash => sessions.delete(hash),
    event: async event => audit.push(event),
    register: async () => { throw new Error('Simulated audit write failure'); },
  };
  const server = createApp(store, { secure: false }).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body, cookie) => fetch(url + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
  const email = 'samira@example.test';
  assert.equal((await post('/api/session', { email, password: 'invalid' })).status, 401);
  const login = await post('/api/session', { email, password });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  assert.equal((await post('/api/patients', {}, cookie)).status, 403);
  assert.equal((await fetch(url + '/api/audit', { headers: { cookie } })).status, 403);
  assert.deepEqual(audit.map(({ action, outcome }) => [action, outcome]), [
    ['sign-in', 'denied'], ['sign-in', 'permitted'], ['patient-registration', 'denied'],
  ]);
  assert.equal((await post('/api/signup', {
    email, password, fullName: 'Samira Demo', phone: '0911000001', birthDate: '2000-02-29',
  })).status, 503);
  assert.equal((await post('/api/logout', {}, cookie)).status, 204);
  assert.equal((await fetch(url + '/api/session', { headers: { cookie } })).status, 401);
});

test('patient edits use session ownership and reject protected fields and invalid photos', async t => {
  const edits = [], audit = [];
  const patient = { patientId: 'P-own', fullName: 'Example', birthDate: '2000-01-01', phone: '0911000000' };
  const store = {
    session: async () => ({ _id: 'own', role: 'patient' }),
    patient: async filter => filter.accountId === 'own' ? patient : null,
    event: async e => audit.push(e),
    updateOwn: async (id, changes, event) => {
      edits.push({ id, changes, event });
      return { ...patient, ...changes };
    },
  };
  const server = createApp(store, { secure: false }).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const patch = (data, signedIn = true) => fetch('http://127.0.0.1:' + server.address().port + '/api/me/patient', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', cookie: signedIn ? 'hwms_session=' + 'a'.repeat(64) : '' },
    body: JSON.stringify({ phone: '0911000001', ...data }),
  });
  assert.equal((await patch({}, false)).status, 401);
  for (const field of ['accountId', 'patientId', 'birthDate', 'role']) {
    assert.equal((await patch({ [field]: 'other' })).status, 400);
  }
  assert.equal((await patch({ gender: 'unexpected' })).status, 400);
  assert.equal((await patch({ photo: 'data:image/svg+xml,invalid' })).status, 400);
  assert.equal((await patch({ photo: 'x'.repeat(110000) })).status, 413);
  assert.equal(edits.length, 0);
  assert.equal((await patch({ gender: 'Female', photo: '' })).status, 200);
  assert.equal(edits[0].id, 'own');
  assert.deepEqual(edits[0].changes, { phone: '0911000001', gender: 'Female', photo: '' });
  assert.equal(edits[0].event.action, 'self-update');
  assert.equal((await patch({ fullName: 'Updated Name', address: 'Addis Ababa', emergencyContact: 'Demo contact' })).status, 200);
  assert.equal(edits[1].changes.fullName, 'Updated Name');
  assert.equal(edits[1].changes.address, 'Addis Ababa');
  assert.equal((await patch({ address: 'x'.repeat(201) })).status, 400);
  assert.ok(audit.every(e => e.outcome === 'denied'));
});

// --- Added Sprint 1 verification tests ---
test('Sprint 1: inactive accounts, denied audit resilience, reception workflows, admin audit, and request guards', async t => {
  const store = createMemoryStore();
  const password = 'FictionalPass123!';
  const hash = await hashPassword(password);
  store.accounts.set('admin-1', { _id: 'admin-1', email: 'admin@example.test', role: 'admin', active: true, passwordHash: hash });
  store.accounts.set('recep-1', { _id: 'recep-1', email: 'reception@example.test', role: 'reception', active: true, passwordHash: hash });
  store.accounts.set('inactive-1', { _id: 'inactive-1', email: 'inactive@example.test', role: 'patient', active: false, passwordHash: hash });

  const server = createApp(store, { secure: false }).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  const req = (path, method = 'GET', body, cookie, extraHeaders = {}) => fetch(url + path, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
      ...extraHeaders,
    },
    body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  });

  // Health & guards
  assert.equal((await req('/api/health')).status, 200);
  assert.equal((await req('/api/session', 'POST', 'plain text', null, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await req('/api/session', 'POST', {}, null, { 'sec-fetch-site': 'cross-site' })).status, 403);

  // Inactive account fails sign-in
  assert.equal((await req('/api/session', 'POST', { email: 'inactive@example.test', password })).status, 401);

  // Self-signup and duplicate handling
  const signupPayload = {
    email: 'patient1@example.test', password, fullName: 'Abebe Bikila', phone: '0911223344', birthDate: '1995-05-12',
  };
  const signupRes = await req('/api/signup', 'POST', signupPayload);
  assert.equal(signupRes.status, 201);
  const createdPatient = await signupRes.json();
  assert.match(createdPatient.patientId, /^P-/);

  const dupSignup = await req('/api/signup', 'POST', { ...signupPayload, email: 'patient2@example.test' });
  assert.equal(dupSignup.status, 400);

  // Patient login & GET /api/me/patient
  const pLogin = await req('/api/session', 'POST', { email: 'patient1@example.test', password });
  const pCookie = pLogin.headers.get('set-cookie').split(';')[0];
  assert.equal((await req('/api/me/patient', 'GET', undefined, pCookie)).status, 200);

  // Reception login, assisted registration, duplicate 409, search, view, update
  const rLogin = await req('/api/session', 'POST', { email: 'reception@example.test', password });
  const rCookie = rLogin.headers.get('set-cookie').split(';')[0];
  assert.equal((await req('/api/me/patient', 'GET', undefined, rCookie)).status, 403);

  const assisted = await req('/api/patients', 'POST', {
    fullName: 'Marta Demo', phone: '0922334455', birthDate: '1998-08-20',
  }, rCookie);
  assert.equal(assisted.status, 201);
  const marta = await assisted.json();
  assert.equal((await req('/api/patients', 'POST', {
    fullName: 'Marta Demo', phone: '0922334455', birthDate: '1998-08-20',
  }, rCookie)).status, 409);

  const searchRes = await (await req('/api/patients?q=Marta', 'GET', undefined, rCookie)).json();
  assert.equal(searchRes.length, 1);
  assert.deepEqual(Object.keys(searchRes[0]).sort(), ['fullName', 'patientId']);

  assert.equal((await req('/api/patients/invalid-id', 'GET', undefined, rCookie)).status, 404);
  assert.equal((await req(`/api/patients/${marta.patientId}`, 'GET', undefined, rCookie)).status, 200);
  assert.equal((await req(`/api/patients/${marta.patientId}`, 'GET', undefined, pCookie)).status, 403);
  assert.equal((await req(`/api/patients/${marta.patientId}`, 'PATCH', {
    fullName: 'Marta Updated', phone: '0922334456', birthDate: '1998-08-20',
  }, rCookie)).status, 200);

  // Admin audit access (including permitted and denied sign-in events)
  const aLogin = await req('/api/session', 'POST', { email: 'admin@example.test', password });
  const aCookie = aLogin.headers.get('set-cookie').split(';')[0];
  assert.equal((await req('/api/audit', 'GET', undefined, rCookie)).status, 403);
  const events = await (await req('/api/audit', 'GET', undefined, aCookie)).json();
  assert.ok(events.length >= 4);
  assert.ok(events.some(e => e.action === 'sign-in' && e.outcome === 'denied'));
  assert.ok(events.some(e => e.action === 'sign-in' && e.outcome === 'permitted' && e.actor === 'admin-1'));

  // Denied request remains denied even if audit write fails
  const originalEvent = store.event;
  store.event = async () => { throw new Error('Audit storage unavailable'); };
  assert.equal((await req('/api/session', 'POST', { email: 'admin@example.test', password: 'wrong' })).status, 401);
  assert.equal((await req('/api/me/patient', 'PATCH', { role: 'admin' }, pCookie)).status, 400);
  assert.equal((await req(`/api/patients/${marta.patientId}`, 'PATCH', { role: 'admin' }, rCookie)).status, 400);
  store.event = originalEvent;

  // Session expiry and mid-session account deactivation immediately revoke access
  for (const sessionRecord of store.sessions.values()) {
    if (sessionRecord.accountId === 'recep-1') {
      sessionRecord.expiresAt = new Date(Date.now() - 1000);
    }
  }
  assert.equal((await req('/api/session', 'GET', undefined, rCookie)).status, 401);
  assert.equal((await req(`/api/patients/${marta.patientId}`, 'GET', undefined, rCookie)).status, 401);

  const pAcct = [...store.accounts.values()].find(a => a.email === 'patient1@example.test');
  pAcct.active = false;
  assert.equal((await req('/api/session', 'GET', undefined, pCookie)).status, 401);
  assert.equal((await req('/api/me/patient', 'GET', undefined, pCookie)).status, 401);
});
