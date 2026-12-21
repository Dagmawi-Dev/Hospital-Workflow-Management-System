const express = require('express');
const { randomBytes } = require('node:crypto');
const {
  HttpError,
  requiredText,
  patientFields,
  only,
  instant,
  appointmentFields,
  optionalText,
  doctorFields,
  credentials,
  hashPassword,
  verifyPassword,
  digest,
} = require('./security.cjs');

const sessionCookie = 'hwms_session';
const lifetime = 8 * 60 * 60 * 1000;
const patientIdPattern = /^P-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const doctorIdPattern = /^D-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const appointmentIdPattern = /^A-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const notificationIdPattern = /^N-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function createApp(store, { secure = true } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '104kb' }));
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (['POST', 'PATCH'].includes(req.method) && !req.is('application/json')) {
      return next(new HttpError(415, 'Send JSON.'));
    }
    if (['POST', 'PATCH'].includes(req.method) && req.get('sec-fetch-site') === 'cross-site') {
      return next(new HttpError(403, 'Access denied.'));
    }
    next();
  });

  const cookieOptions = { httpOnly: true, secure, sameSite: 'strict', path: '/' };
  const input = req => req.body && typeof req.body === 'object' ? req.body : {};
  const event = (action, outcome, actor = null, target = null) => ({ action, outcome, actor, target, timestamp: new Date() });
  const token = req => req.get('cookie')?.match(/(?:^|;\s*)hwms_session=([a-f0-9]{64})(?:;|$)/)?.[1];

  async function recordDeniedEvent(action, actor = null, target = null) {
    try {
      await store.event(event(action, 'denied', actor, target));
    } catch {
      console.error('Could not persist denied change audit event');
    }
  }

  async function access(req, roles, change) {
    const session = token(req);
    const actor = session ? await store.session(digest(session)) : null;
    const allowedRoles = Array.isArray(roles) ? roles : roles ? [roles] : null;
    if (!actor || (allowedRoles && !allowedRoles.includes(actor.role))) {
      if (change) {
        const target = patientIdPattern.test(req.params.patientId)
          ? req.params.patientId
          : appointmentIdPattern.test(req.params.appointmentId)
            ? req.params.appointmentId
            : null;
        await recordDeniedEvent(change, actor?._id ?? null, target);
      }
      throw new HttpError(actor ? 403 : 401, actor ? 'Access denied.' : 'Sign in to continue.');
    }
    return actor;
  }

  app.get('/api/health', async (req, res) => {
    await store.ping();
    res.json({ status: 'ok' });
  });

  app.post('/api/session', async (req, res) => {
    let details;
    try {
      details = credentials(input(req));
    } catch (error) {
      await recordDeniedEvent('sign-in');
      throw error;
    }
    const account = await store.account(details.email);
    const passwordMatches = await verifyPassword(details.password, account?.passwordHash);
    if (!account?.active || !passwordMatches) {
      await recordDeniedEvent('sign-in', account?._id ?? null);
      throw new HttpError(401, 'Email or password is incorrect.');
    }
    const previousToken = token(req);
    if (previousToken) await store.signOut(digest(previousToken));
    const newToken = randomBytes(32).toString('hex');
    await store.signIn({
      tokenHash: digest(newToken), accountId: account._id, expiresAt: new Date(Date.now() + lifetime),
    }, event('sign-in', 'permitted', account._id));
    res.cookie(sessionCookie, newToken, { ...cookieOptions, maxAge: lifetime }).json({ role: account.role });
  });

  app.get('/api/session', async (req, res) => {
    const actor = await access(req);
    res.json({ role: actor.role });
  });

  app.post('/api/logout', async (req, res) => {
    const session = token(req);
    if (session) await store.signOut(digest(session));
    res.clearCookie(sessionCookie, cookieOptions).sendStatus(204);
  });

  app.post('/api/signup', async (req, res) => {
    const fields = patientFields(input(req));
    const { email, password } = credentials(input(req), true);
    const account = { email, passwordHash: await hashPassword(password) };
    try {
      const patient = await store.register(fields, account, event('self-registration', 'permitted'));
      res.status(201).json(patient);
    } catch (error) {
      if (error.code === 11000) throw new HttpError(400, 'Registration could not be completed. Contact reception for help.');
      throw error;
    }
  });

  app.get('/api/me/patient', async (req, res) => {
    const actor = await access(req, 'patient');
    const patient = await store.patient({ accountId: actor._id });
    if (!patient) throw new HttpError(404, 'Patient profile was not found.');
    res.json(patient);
  });

  app.patch('/api/me/patient', async (req, res) => {
    const actor = await access(req, 'patient', 'self-update');
    const body = input(req);
    if (Object.keys(body).some(key => !['fullName', 'phone', 'gender', 'photo', 'address', 'emergencyContact'].includes(key))) {
      await recordDeniedEvent('self-update', actor._id);
      throw new HttpError(400, 'Only personal and contact details can be changed here. Contact reception to correct date of birth.');
    }
    const current = await store.patient({ accountId: actor._id });
    if (!current) throw new HttpError(404, 'Patient profile was not found.');
    // Preserve legacy optional gender values unless a new value is explicitly provided.
    const validated = patientFields({ ...current, ...body, gender: body.gender });
    const changes = Object.fromEntries(Object.keys(body).map(key => [key, validated[key]]));
    if (!Object.keys(changes).length) throw new HttpError(400, 'No changes supplied.');
    const saved = await store.updateOwn(actor._id, changes, event('self-update', 'permitted', actor._id));
    if (!saved) throw new HttpError(404, 'Patient profile was not found.');
    res.json(saved);
  });

  app.post('/api/patients', async (req, res) => {
    const actor = await access(req, 'reception', 'patient-registration');
    const patient = await store.register(patientFields(input(req)), null, event('patient-registration', 'permitted', actor._id));
    res.status(201).json(patient);
  });

  app.get('/api/patients', async (req, res) => {
    await access(req, 'reception');
    res.json(await store.search(requiredText(req.query.q, 'name or patient ID', 120)));
  });

  app.get('/api/patients/:patientId', async (req, res) => {
    await access(req, 'reception');
    if (!patientIdPattern.test(req.params.patientId)) throw new HttpError(404, 'Patient profile was not found.');
    const patient = await store.patient({ patientId: req.params.patientId });
    if (!patient) throw new HttpError(404, 'Patient profile was not found.');
    res.json(patient);
  });

  app.patch('/api/patients/:patientId', async (req, res) => {
    const actor = await access(req, 'reception', 'patient-update');
    const patientId = req.params.patientId;
    if (!patientIdPattern.test(patientId)) throw new HttpError(404, 'Patient profile was not found.');
    const body = input(req);
    if (Object.keys(body).some(key => !['fullName', 'phone', 'birthDate', 'photo', 'gender', 'address', 'emergencyContact'].includes(key))) {
      await recordDeniedEvent('patient-update', actor._id, patientId);
      throw new HttpError(400, 'Only basic profile details can be corrected.');
    }
    const patient = await store.update(patientId, patientFields(body), event('patient-update', 'permitted', actor._id, patientId));
    if (!patient) throw new HttpError(404, 'Patient profile was not found.');
    res.json(patient);
  });

  app.get('/api/staff/overview', async (req,res)=>{
    const actor=await access(req,['admin','reception']);res.json(await store.staffOverview(actor.role));
  });
  app.get('/api/admin/users', async(req,res)=>{
    await access(req,'admin');res.json(await store.listUsers(optionalText(req.query.q,'email',120)||''));
  });
  app.post('/api/patients/demo-seed', async(req,res)=>{
    const actor=await access(req,'admin','demo-patient-seed');only(input(req),[]);res.json(await store.seedDemoPatients(actor._id));
  });
  app.get('/api/audit', async (req, res) => {
    await access(req, 'admin');
    res.json(await store.audit());
  });

  // Sprint 2: administrative publishing, reservation and status transitions.
  const slotIdPattern = /^S-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  const statusValues = ['pending','approved','rejected','cancelled','expired'];
  const directoryRoles = ['patient','reception','admin'];
  function validId(value, pattern) {
    if (typeof value !== 'string' || !pattern.test(value)) throw new HttpError(404, 'Record was not found.');
    return value;
  }
  const cursor = (req, pattern) => req.query.cursor === undefined ? undefined : validId(req.query.cursor, pattern);
  const doctorId = req => validId(req.params.doctorId, doctorIdPattern);
  const appointmentId = req => validId(req.params.appointmentId, appointmentIdPattern);
  function found(value) { if (!value) throw new HttpError(404, 'Record was not found.'); return value; }
  async function ownPatient(actor) { return found(await store.patient({ accountId: actor._id })); }
  async function selectedPatient(value) { return found(await store.patient({ patientId: validId(value, patientIdPattern) })); }

  app.post('/api/appointments/demo-seed', async(req,res)=>{
    const actor=await access(req,'admin','demo-appointment-seed');only(input(req),[]);res.json(await store.seedDemoAppointments(actor._id));
  });
  app.post('/api/doctors/demo-seed', async (req,res) => {
    const actor = await access(req,'admin','demo-doctor-seed');
    only(input(req), []);
    res.json(await store.seedDemoDoctors(actor._id));
  });
  app.post('/api/doctors', async (req,res) => {
    const actor = await access(req,'admin','doctor-registration');
    res.status(201).json(await store.createDoctor(doctorFields(input(req)),event('doctor-registration','permitted',actor._id)));
  });
  app.patch('/api/doctors/:doctorId', async (req,res) => {
    const actor = await access(req,'admin','doctor-update');
    res.json(found(await store.updateDoctor(doctorId(req),doctorFields(input(req),true),event('doctor-update','permitted',actor._id))));
  });
  app.get('/api/doctors', async (req,res) => {
    const actor = await access(req,directoryRoles);
    res.json(await store.listDoctors({ specialty: optionalText(req.query.specialty,'specialty',80),
      search: optionalText(req.query.q,'search',120), cursor: cursor(req,doctorIdPattern), admin: actor.role === 'admin' }));
  });
  app.post('/api/doctors/:doctorId/slots', async (req,res) => {
    const actor = await access(req,'admin','slot-publish');
    only(input(req),['startAt']);
    res.status(201).json(found(await store.createSlot(doctorId(req),instant(req.body.startAt),actor._id)));
  });
  app.patch('/api/doctors/:doctorId/slots/:slotId', async (req,res) => {
    const actor = await access(req,'admin','slot-update');
    only(input(req),['published']);
    if (typeof req.body.published !== 'boolean') throw new HttpError(400,'Choose a publication state.');
    res.json(found(await store.updateSlot(doctorId(req),validId(req.params.slotId,slotIdPattern),req.body.published,actor._id)));
  });
  app.get('/api/doctors/:doctorId/slots', async (req,res) => {
    const actor = await access(req,directoryRoles);
    const from = req.query.from === undefined ? new Date() : instant(req.query.from);
    const to = req.query.to === undefined ? new Date(+from + 7 * 86400000) : instant(req.query.to);
    if (to <= from || +to - +from > 31 * 86400000) throw new HttpError(400,'Choose a range of at most 31 days.');
    res.json(found(await store.listSlots(doctorId(req),from,to,actor.role === 'admin',cursor(req,slotIdPattern))));
  });
  app.post('/api/appointments', async (req,res) => {
    const actor = await access(req,['patient','reception'],'appointment-booking');
    const body = input(req);
    const fields = appointmentFields(body);
    validId(fields.doctorId,doctorIdPattern); validId(fields.slotId,slotIdPattern);
    if (actor.role === 'patient' && ('patientId' in body || fields.channel !== 'online') ||
        actor.role === 'reception' && fields.channel === 'online') {
      await recordDeniedEvent('appointment-booking',actor._id);
      throw new HttpError(403,'Invalid booking identity or channel.');
    }
    const patient = actor.role === 'patient' ? await ownPatient(actor) : await selectedPatient(body.patientId);
    try {
      res.status(201).json(await store.bookAppointment({ patientId: patient.patientId, fields, actorId: actor._id }));
    } catch (error) {
      if (error.status === 409) await recordDeniedEvent('appointment-booking',actor._id,fields.doctorId);
      throw error;
    }
  });
  app.get('/api/me/appointments', async (req,res) => {
    const actor = await access(req,'patient');
    res.json(await store.listAppointments({ patientId: (await ownPatient(actor)).patientId },cursor(req,appointmentIdPattern),false));
  });
  app.get('/api/patients/:patientId/appointments', async (req,res) => {
    await access(req,'reception');
    res.json(await store.listAppointments({ patientId: (await selectedPatient(req.params.patientId)).patientId },cursor(req,appointmentIdPattern),true));
  });
  app.get('/api/appointments', async (req,res) => {
    await access(req,'admin');
    const filter = {};
    if (req.query.status !== undefined) {
      if (!statusValues.includes(req.query.status)) throw new HttpError(400,'Invalid appointment status.');
      filter.status = req.query.status;
    }
    res.json(await store.listAppointments(filter,cursor(req,appointmentIdPattern),true));
  });
  app.patch('/api/appointments/:appointmentId/decision', async (req,res) => {
    const actor = await access(req,'admin','appointment-decision');
    only(input(req),['decision']);
    if (!['approved','rejected'].includes(req.body.decision)) throw new HttpError(400,'Choose approved or rejected.');
    try {
      res.json(found(await store.updateAppointmentStatus({ appointmentId: appointmentId(req),actorId: actor._id,actorRole: actor.role,status: req.body.decision })));
    } catch (error) {
      if ([403,409].includes(error.status)) await recordDeniedEvent('appointment-decision',actor._id,req.params.appointmentId);
      throw error;
    }
  });
  app.post('/api/appointments/:appointmentId/cancel', async (req,res) => {
    const actor = await access(req,directoryRoles,'appointment-cancellation');
    only(input(req),actor.role === 'reception' ? ['patientId'] : []);
    const patientId = actor.role === 'patient' ? (await ownPatient(actor)).patientId : actor.role === 'reception' ? (await selectedPatient(req.body.patientId)).patientId : undefined;
    try {
      res.json(found(await store.updateAppointmentStatus({ appointmentId: appointmentId(req),actorId: actor._id,actorRole: actor.role,status:'cancelled',patientId })));
    } catch (error) {
      if ([403,404,409].includes(error.status)) await recordDeniedEvent('appointment-cancellation',actor._id,req.params.appointmentId);
      throw error;
    }
  });
  app.post('/api/appointments/expire', async (req,res) => {
    const actor = await access(req,'admin','appointment-expiry');
    only(input(req),[]);
    res.json(await store.expireAppointments(actor._id));
  });
  app.get('/api/me/appointment-notifications', async (req,res) => {
    const actor = await access(req,'patient');
    res.json(await store.listNotifications((await ownPatient(actor)).patientId,cursor(req,notificationIdPattern)));
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'Endpoint was not found.' }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON.' });
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Request is too large.' });
    if (error.code === 11000) return res.status(409).json({ error: 'A matching patient record already exists.' });
    console.error('Request failed', error.name);
    res.status(503).json({ error: 'The request could not be completed.' });
  });
  return app;
}

module.exports = { createApp };

