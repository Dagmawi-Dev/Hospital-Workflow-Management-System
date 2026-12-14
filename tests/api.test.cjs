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

test('patient edits use session ownership and reject protected fields and invalid photos', async t => {
  const edits = [], audit = [];
  const patient = { patientId: 'P-own', fullName: 'Example', birthDate: '2000-01-01', phone: '0911000000' };
  const store = {
    session: async () => ({ _id: 'own', role: 'patient' }),
    patient: async filter => filter.accountId === 'own' ? patient : null,
    event: async e => audit.push(e),
    updateOwn: async (id, changes, event) => {
      edits.push({id,changes,event});
      return {...patient, ...changes};
    },
  };
  const server = createApp(store, {secure:false}).listen(0,'127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server,'listening');
  const patch = (data, signedIn=true) => fetch('http://127.0.0.1:' + server.address().port + '/api/me/patient', {
    method:'PATCH', headers: { 'Content-Type':'application/json', cookie: signedIn ? 'hwms_session=' + 'a'.repeat(64) : '' },
    body:JSON.stringify({phone:'0911000001', ...data}),
  });
  assert.equal((await patch({},false)).status,401);
  for (const field of ['accountId','patientId','fullName','birthDate','role']) {
    assert.equal((await patch({[field]:'other'})).status,400);
  }
  assert.equal((await patch({gender:'unexpected'})).status,400);
  assert.equal((await patch({photo:'data:image/svg+xml,invalid'})).status,400);
  assert.equal((await patch({photo:'x'.repeat(110000)})).status,413);
  assert.equal(edits.length,0);
  assert.equal((await patch({gender:'Female', photo:''})).status,200);
  assert.equal(edits[0].id,'own');
  assert.deepEqual(edits[0].changes,{phone:'0911000001',gender:'Female',photo:''});
  assert.equal(edits[0].event.action,'self-update');
  assert.ok(audit.every(e=>e.outcome==='denied'));
});
