const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { createApp } = require('../server/app.cjs');
const { HttpError, patientFields, appointmentFields, doctorFields, hashPassword } = require('../server/security.cjs');
const { publishedDates, DEFAULT_AVAILABLE_TIMES } = require('../server/store.cjs');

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
    createDoctor: async (fields, event) => {
      const doctorId = `D-${randomUUID().toUpperCase()}`;
      const doc = {
        doctorId,
        fullName: fields.fullName,
        specialization: fields.specialization,
        experience: fields.experience,
        fees: fields.fees,
        active: true,
        availableTimes: fields.availableTimes ?? DEFAULT_AVAILABLE_TIMES,
        ...(fields.accountId ? { accountId: fields.accountId } : {}),
      };
      doctors.set(doctorId, doc);
      audit.push({ ...event, target: doctorId });
      return doc;
    },
    listDoctors: async ({ specialization, search } = {}) => {
      return [...doctors.values()].filter(d => {
        if (!d.active) return false;
        if (specialization && specialization !== 'All' && d.specialization.toLowerCase() !== specialization.toLowerCase()) return false;
        if (search && !d.fullName.toLowerCase().includes(search.toLowerCase()) && !d.specialization.toLowerCase().includes(search.toLowerCase())) return false;
        return true;
      });
    },
    doctor: async filter => [...doctors.values()].find(d => d.active && (!filter.accountId || d.accountId === filter.accountId)) ?? null,
    doctorAvailability: async (doctorId, requestedDate) => {
      const doc = doctors.get(doctorId);
      if (!doc || !doc.active) return null;
      const validDates = publishedDates();
      const dates = requestedDate ? [requestedDate] : validDates;
      const slots = doc.availableTimes ?? DEFAULT_AVAILABLE_TIMES;
      return {
        doctorId: doc.doctorId,
        fullName: doc.fullName,
        specialization: doc.specialization,
        availability: dates.map(date => {
          if (!validDates.includes(date)) return { date, availableTimes: [] };
          const taken = new Set([...appointments.values()]
            .filter(a => a.doctorId === doctorId && a.date === date && ['Pending', 'Accepted'].includes(a.status))
            .map(a => a.time));
          return { date, availableTimes: slots.filter(t => !taken.has(t)) };
        }),
      };
    },
    bookAppointment: async ({ patientId, fields, actorId }) => {
      const patient = patients.get(patientId);
      const doc = doctors.get(fields.doctorId);
      if (!patient) throw new HttpError(404, 'Patient profile was not found.');
      if (!doc || !doc.active) throw new HttpError(404, 'Doctor profile was not found.');
      const validDates = publishedDates();
      const validTimes = doc.availableTimes ?? DEFAULT_AVAILABLE_TIMES;
      if (!validDates.includes(fields.date) || !validTimes.includes(fields.time)) {
        throw new HttpError(400, 'Selected date or time slot is not available.');
      }
      // Synchronous conflict check before any await simulates atomic unique partial index under concurrent requests
      const conflict = [...appointments.values()].find(a =>
        ['Pending', 'Accepted'].includes(a.status) &&
        a.date === fields.date &&
        a.time === fields.time &&
        (a.doctorId === doc.doctorId || a.patientId === patient.patientId)
      );
      if (conflict) throw new HttpError(409, 'That appointment slot is already reserved.');
      const now = new Date();
      const appointmentId = `A-${randomUUID().toUpperCase()}`;
      const record = {
        appointmentId,
        patientId: patient.patientId,
        patientAccountId: patient.accountId ?? null,
        patientName: patient.fullName,
        doctorId: doc.doctorId,
        doctorAccountId: doc.accountId ?? null,
        doctorName: doc.fullName,
        specialization: doc.specialization,
        date: fields.date,
        time: fields.time,
        status: 'Pending',
        ...(fields.opdType ? { opdType: fields.opdType } : {}),
        ...(fields.roomNumber ? { roomNumber: fields.roomNumber } : {}),
        createdAt: now,
        updatedAt: now,
      };
      appointments.set(appointmentId, record);
      const activityTime = `${now.toISOString().replace('T', ' ').slice(0, 19)} UTC`;
      if (patient.accountId) {
        const nid = `N-${randomUUID().toUpperCase()}`;
        notifications.set(nid, {
          notificationId: nid, accountId: patient.accountId, appointmentId,
          type: 'appointment-booking', status: 'Pending',
          content: `Appointment request with Dr. ${doc.fullName} on ${fields.date} at ${fields.time} is Pending (recorded ${activityTime}).`,
          isRead: false, timestamp: now, createdAt: now, updatedAt: now,
        });
      }
      if (doc.accountId) {
        const nid = `N-${randomUUID().toUpperCase()}`;
        notifications.set(nid, {
          notificationId: nid, accountId: doc.accountId, appointmentId,
          type: 'appointment-booking', status: 'Pending',
          content: `New appointment request from ${patient.fullName} on ${fields.date} at ${fields.time} (recorded ${activityTime}).`,
          isRead: false, timestamp: now, createdAt: now, updatedAt: now,
        });
      }
      audit.push({ action: 'appointment-booking', outcome: 'permitted', actor: actorId, target: appointmentId, timestamp: now });
      const { patientAccountId, doctorAccountId, ...clean } = record;
      return clean;
    },
    listAppointments: async (filter = {}) => [...appointments.values()]
      .filter(a => (!filter.patientId || a.patientId === filter.patientId) &&
        (!filter.doctorId || a.doctorId === filter.doctorId) &&
        (!filter.status || a.status === filter.status))
      .map(({ patientAccountId, doctorAccountId, ...clean }) => clean),
    updateAppointmentStatus: async ({ appointmentId, actorId, actorRole, changes }) => {
      const current = appointments.get(appointmentId);
      if (!current) return null;
      if (actorRole === 'patient') {
        const ownPatient = [...patients.values()].find(p => p.accountId === actorId);
        if (!ownPatient || ownPatient.patientId !== current.patientId || changes.status !== 'Cancelled' || changes.roomNumber !== undefined) {
          throw new HttpError(403, 'Access denied.');
        }
      } else if (actorRole === 'doctor') {
        const ownDoctor = [...doctors.values()].find(d => d.accountId === actorId && d.active);
        if (!ownDoctor || ownDoctor.doctorId !== current.doctorId) {
          throw new HttpError(403, 'Access denied.');
        }
      } else if (!['admin', 'reception'].includes(actorRole)) {
        throw new HttpError(403, 'Access denied.');
      }
      const allowedTargets = { Pending: ['Accepted', 'Rejected', 'Cancelled'], Accepted: ['Completed', 'Cancelled'] };
      if (!allowedTargets[current.status]?.includes(changes.status)) {
        throw new HttpError(409, `Cannot change appointment from ${current.status} to ${changes.status}.`);
      }
      const now = new Date();
      const releasesSlot = changes.status === 'Rejected' || changes.status === 'Cancelled';
      Object.assign(current, {
        status: changes.status,
        updatedAt: now,
        ...(changes.roomNumber ? { roomNumber: changes.roomNumber } : {}),
        ...(changes.reason ? { reason: changes.reason } : {}),
        ...(releasesSlot ? { releasedAt: now } : {}),
      });
      const activityTime = `${now.toISOString().replace('T', ' ').slice(0, 19)} UTC`;
      if (current.patientAccountId) {
        const nid = `N-${randomUUID().toUpperCase()}`;
        notifications.set(nid, {
          notificationId: nid, accountId: current.patientAccountId, appointmentId,
          type: 'appointment-decision', status: changes.status,
          content: `Your appointment with Dr. ${current.doctorName} on ${current.date} at ${current.time} was ${changes.status.toLowerCase()} at ${activityTime}.`,
          isRead: false, timestamp: now, createdAt: now, updatedAt: now,
        });
      }
      if (current.doctorAccountId) {
        const nid = `N-${randomUUID().toUpperCase()}`;
        notifications.set(nid, {
          notificationId: nid, accountId: current.doctorAccountId, appointmentId,
          type: 'appointment-decision', status: changes.status,
          content: `Appointment with ${current.patientName} on ${current.date} at ${current.time} is now ${changes.status} at ${activityTime}.`,
          isRead: false, timestamp: now, createdAt: now, updatedAt: now,
        });
      }
      const actionMap = {
        Accepted: 'appointment-approval',
        Rejected: 'appointment-rejection',
        Cancelled: 'appointment-cancellation',
        Completed: 'appointment-completion',
      };
      audit.push({ action: actionMap[changes.status], outcome: 'permitted', actor: actorId, target: appointmentId, timestamp: now });
      const { patientAccountId, doctorAccountId, ...clean } = current;
      return clean;
    },
    listNotifications: async accountId => [...notifications.values()]
      .filter(n => n.accountId === accountId)
      .sort((a, b) => b.createdAt - a.createdAt),
    markNotificationRead: async (notificationId, accountId) => {
      const n = notifications.get(notificationId);
      if (!n || n.accountId !== accountId) return null;
      n.isRead = true;
      n.updatedAt = new Date();
      return n;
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
  for (const field of ['accountId', 'patientId', 'fullName', 'birthDate', 'role']) {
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
  assert.equal((await req('/api/me/patient', 'PATCH', { fullName: 'Hacked' }, pCookie)).status, 400);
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

// --- Sprint 2: Appointment validation, directory, concurrency, status transitions, slot release, notifications & audit ---
test('Sprint 2: appointment fields validation rejects past dates and invalid doctor numbers', () => {
  assert.throws(() => appointmentFields({
    doctorId: 'D-123', date: '2026-12-09', time: '10:00 AM',
  }, '2026-12-10'), { status: 400 });
  assert.throws(() => doctorFields({
    fullName: 'Dr. Test', specialization: 'General', experience: '', fees: 500,
  }), { status: 400 });
  assert.throws(() => doctorFields({
    fullName: 'Dr. Test', specialization: 'General', experience: 5, fees: null,
  }), { status: 400 });
});

test('Sprint 2: directory, atomic duplicate prevention, approval/rejection/slot release, notifications & audit', async t => {
  const store = createMemoryStore();
  const password = 'FictionalPass123!';
  const hash = await hashPassword(password);
  store.accounts.set('admin-1', { _id: 'admin-1', email: 'admin@example.test', role: 'admin', active: true, passwordHash: hash });
  store.accounts.set('recep-1', { _id: 'recep-1', email: 'reception@example.test', role: 'reception', active: true, passwordHash: hash });
  store.accounts.set('doc-acct-1', { _id: 'doc-acct-1', email: 'doctor@example.test', role: 'doctor', active: true, passwordHash: hash });
  store.accounts.set('doc-acct-2', { _id: 'doc-acct-2', email: 'doctor2@example.test', role: 'doctor', active: true, passwordHash: hash });

  const server = createApp(store, { secure: false }).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  const req = (path, method = 'GET', body, cookie) => fetch(url + path, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  await req('/api/signup', 'POST', {
    email: 'p1@example.test', password, fullName: 'Patient One', phone: '0911111111', birthDate: '1994-01-01',
  });
  await req('/api/signup', 'POST', {
    email: 'p2@example.test', password, fullName: 'Patient Two', phone: '0922222222', birthDate: '1993-02-02',
  });

  const login = async email => (await req('/api/session', 'POST', { email, password })).headers.get('set-cookie').split(';')[0];
  const adminCookie = await login('admin@example.test');
  const recepCookie = await login('reception@example.test');
  const docCookie = await login('doctor@example.test');
  const doc2Cookie = await login('doctor2@example.test');
  const p1Cookie = await login('p1@example.test');
  const p2Cookie = await login('p2@example.test');

  // Non-admin cannot create doctor profile
  assert.equal((await req('/api/doctors', 'POST', {
    fullName: 'Unauthorized Doc', specialization: 'General', experience: 3, fees: 300,
  }, recepCookie)).status, 403);

  // Create doctor profiles and verify directory + published availability
  const doctor = await (await req('/api/doctors', 'POST', {
    fullName: 'Hana Tesfaye', specialization: 'Cardiologist', experience: 8, fees: 600, accountId: 'doc-acct-1',
  }, adminCookie)).json();
  const doctor2 = await (await req('/api/doctors', 'POST', {
    fullName: 'Dawit Bekele', specialization: 'Neurologist', experience: 10, fees: 750, accountId: 'doc-acct-2',
  }, adminCookie)).json();
  assert.match(doctor.doctorId, /^D-/);
  assert.match(doctor2.doctorId, /^D-/);

  const dir = await (await req('/api/doctors?specialization=Cardiologist', 'GET', undefined, p1Cookie)).json();
  assert.equal(dir.length, 1);
  const dirSearch = await (await req('/api/doctors?q=Dawit', 'GET', undefined, p1Cookie)).json();
  assert.equal(dirSearch.length, 1);
  assert.equal(dirSearch[0].doctorId, doctor2.doctorId);

  assert.equal((await req('/api/doctors/invalid-id/availability', 'GET', undefined, p1Cookie)).status, 404);
  assert.equal((await req(`/api/doctors/${doctor.doctorId}/availability?date=bad-date`, 'GET', undefined, p1Cookie)).status, 400);
  const outOfWindowAvail = await (await req(`/api/doctors/${doctor.doctorId}/availability?date=2099-01-01`, 'GET', undefined, p1Cookie)).json();
  assert.deepEqual(outOfWindowAvail.availability, [{ date: '2099-01-01', availableTimes: [] }]);

  const availBefore = await (await req(`/api/doctors/${doctor.doctorId}/availability`, 'GET', undefined, p1Cookie)).json();
  const targetDate = availBefore.availability[0].date;
  const targetTime = availBefore.availability[0].availableTimes[0];

  // Patient cannot spoof patientId when booking; doctor and admin cannot book via patient/reception route
  assert.equal((await req('/api/appointments', 'POST', {
    doctorId: doctor.doctorId, date: targetDate, time: targetTime, patientId: 'P-FAKE',
  }, p1Cookie)).status, 403);
  assert.equal((await req('/api/appointments', 'POST', {
    doctorId: doctor.doctorId, date: targetDate, time: targetTime,
  }, docCookie)).status, 403);
  assert.equal((await req('/api/appointments', 'POST', {
    doctorId: doctor.doctorId, date: targetDate, time: targetTime,
  }, adminCookie)).status, 403);

  // Simultaneous booking race: exactly one succeeds (201) and one gets conflict (409)
  const [race1, race2] = await Promise.all([
    req('/api/appointments', 'POST', { doctorId: doctor.doctorId, date: targetDate, time: targetTime, opdType: 'Specialist' }, p1Cookie),
    req('/api/appointments', 'POST', { doctorId: doctor.doctorId, date: targetDate, time: targetTime, opdType: 'Specialist' }, p2Cookie),
  ]);
  assert.deepEqual([race1.status, race2.status].sort(), [201, 409]);

  const winnerBody = race1.status === 201 ? await race1.json() : await race2.json();
  const winnerCookie = race1.status === 201 ? p1Cookie : p2Cookie;
  const loserCookie = race1.status === 201 ? p2Cookie : p1Cookie;

  // Reserved slot is removed from availability
  const availDuring = await (await req(`/api/doctors/${doctor.doctorId}/availability?date=${targetDate}`, 'GET', undefined, p2Cookie)).json();
  assert.ok(!availDuring.availability[0].availableTimes.includes(targetTime));

  // Patient cannot approve their own appointment; unrelated doctor cannot act on it
  assert.equal((await req(`/api/appointments/${winnerBody.appointmentId}/status`, 'PATCH', { status: 'Accepted' }, winnerCookie)).status, 403);
  assert.equal((await req(`/api/appointments/${winnerBody.appointmentId}/status`, 'PATCH', { status: 'Accepted' }, doc2Cookie)).status, 403);

  // Same patient cannot double-book another doctor at the same date & time
  assert.equal((await req('/api/appointments', 'POST', {
    doctorId: doctor2.doctorId, date: targetDate, time: targetTime,
  }, winnerCookie)).status, 409);

  // Admin rejects the appointment -> releases the slot and notifies the patient
  const rejected = await req(`/api/appointments/${winnerBody.appointmentId}/status`, 'PATCH', {
    status: 'Rejected', reason: 'Doctor unavailable at that hour',
  }, adminCookie);
  assert.equal(rejected.status, 200);
  assert.equal((await rejected.json()).status, 'Rejected');

  // Slot is now released and loser patient can book it
  const availReleased = await (await req(`/api/doctors/${doctor.doctorId}/availability?date=${targetDate}`, 'GET', undefined, loserCookie)).json();
  assert.ok(availReleased.availability[0].availableTimes.includes(targetTime));

  const rebookedRes = await req('/api/appointments', 'POST', {
    doctorId: doctor.doctorId, date: targetDate, time: targetTime, opdType: 'General',
  }, loserCookie);
  assert.equal(rebookedRes.status, 201);
  const rebooked = await rebookedRes.json();

  // Reception approves, doctor marks completed, terminal state blocks further change
  assert.equal((await req(`/api/appointments/${rebooked.appointmentId}/status`, 'PATCH', {
    status: 'Accepted', roomNumber: 'Room 204',
  }, recepCookie)).status, 200);
  assert.equal((await req(`/api/appointments/${rebooked.appointmentId}/status`, 'PATCH', {
    status: 'Completed',
  }, docCookie)).status, 200);
  assert.equal((await req(`/api/appointments/${rebooked.appointmentId}/status`, 'PATCH', {
    status: 'Cancelled',
  }, loserCookie)).status, 409);

  // Notifications delivered to patient and doctor with exact activity timestamp and isolated per account
  const winnerNotifs = await (await req('/api/notifications', 'GET', undefined, winnerCookie)).json();
  assert.ok(winnerNotifs.some(n => n.type === 'appointment-decision' && n.status === 'Rejected'));
  assert.ok(winnerNotifs.every(n => Boolean(n.timestamp) && /\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} UTC/.test(n.content)));
  const loserNotifs = await (await req('/api/notifications', 'GET', undefined, loserCookie)).json();
  assert.ok(loserNotifs.some(n => n.status === 'Accepted'));
  assert.ok(loserNotifs.some(n => n.status === 'Completed'));
  assert.ok(loserNotifs.every(n => Boolean(n.timestamp) && /\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} UTC/.test(n.content)));

  // Other user cannot mark someone else's notification read
  assert.equal((await req(`/api/notifications/${winnerNotifs[0].notificationId}/read`, 'PATCH', {}, loserCookie)).status, 404);
  const readRes = await req(`/api/notifications/${winnerNotifs[0].notificationId}/read`, 'PATCH', {}, winnerCookie);
  assert.equal(readRes.status, 200);
  assert.equal((await readRes.json()).isRead, true);

  // Reception books an appointment for a patient on another slot, then patient cancels (releasing slot)
  const secondTime = availBefore.availability[0].availableTimes[1];
  const recepBookedRes = await req('/api/appointments', 'POST', {
    patientId: winnerBody.patientId, doctorId: doctor2.doctorId, date: targetDate, time: secondTime, opdType: 'Follow-up',
  }, recepCookie);
  assert.equal(recepBookedRes.status, 201);
  const recepBooked = await recepBookedRes.json();

  // Appointment listing isolation per role
  const winnerAppts = await (await req('/api/appointments', 'GET', undefined, winnerCookie)).json();
  assert.ok(winnerAppts.every(a => a.patientId === winnerBody.patientId));
  const doc2Appts = await (await req('/api/appointments', 'GET', undefined, doc2Cookie)).json();
  assert.equal(doc2Appts.length, 1);
  assert.equal(doc2Appts[0].appointmentId, recepBooked.appointmentId);

  // Patient cancels their own appointment (cannot set roomNumber) -> releases slot & records cancellation audit
  assert.equal((await req(`/api/appointments/${recepBooked.appointmentId}/status`, 'PATCH', {
    status: 'Cancelled', roomNumber: 'Room 999',
  }, winnerCookie)).status, 403);
  const cancelledRes = await req(`/api/appointments/${recepBooked.appointmentId}/status`, 'PATCH', {
    status: 'Cancelled', reason: 'Schedule conflict',
  }, winnerCookie);
  assert.equal(cancelledRes.status, 200);
  assert.equal((await cancelledRes.json()).status, 'Cancelled');
  const doc2AvailAfterCancel = await (await req(`/api/doctors/${doctor2.doctorId}/availability?date=${targetDate}`, 'GET', undefined, p1Cookie)).json();
  assert.ok(doc2AvailAfterCancel.availability[0].availableTimes.includes(secondTime));

  // Doctor notifications are delivered and isolated per doctor account
  const doc1Notifs = await (await req('/api/notifications', 'GET', undefined, docCookie)).json();
  assert.ok(doc1Notifs.some(n => n.type === 'appointment-booking'));
  assert.ok(doc1Notifs.some(n => n.status === 'Completed'));
  const doc2Notifs = await (await req('/api/notifications', 'GET', undefined, doc2Cookie)).json();
  assert.ok(doc2Notifs.some(n => n.status === 'Cancelled'));
  assert.ok(doc2Notifs.every(n => n.accountId === 'doc-acct-2'));

  // Appointment audit events recorded
  const auditEvents = await (await req('/api/audit', 'GET', undefined, adminCookie)).json();
  const actions = auditEvents.map(e => e.action);
  assert.ok(actions.includes('appointment-booking'));
  assert.ok(actions.includes('appointment-rejection'));
  assert.ok(actions.includes('appointment-approval'));
  assert.ok(actions.includes('appointment-completion'));
  assert.ok(actions.includes('appointment-cancellation'));
});
