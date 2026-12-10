const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createApp } = require('../server/app.cjs');
const { patientFields, hashPassword } = require('../server/security.cjs');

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
