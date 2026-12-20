const express = require('express');
const { randomBytes } = require('node:crypto');
const {
  HttpError,
  requiredText,
  patientFields,
  calendarDate,
  appointmentFields,
  appointmentDecisionFields,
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
    if (Object.keys(body).some(key => !['phone', 'gender', 'photo'].includes(key))) {
      await recordDeniedEvent('self-update', actor._id);
      throw new HttpError(400, 'Only phone, gender and photo can be changed here.');
    }
    const current = await store.patient({ accountId: actor._id });
    if (!current) throw new HttpError(404, 'Patient profile was not found.');
    const { fullName, birthDate } = current;
    const { phone, gender, photo } = patientFields({ fullName, birthDate, ...body });
    const changes = { phone };
    if (gender !== undefined) changes.gender = gender;
    if (photo !== undefined) changes.photo = photo;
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
    if (Object.keys(body).some(key => !['fullName', 'phone', 'birthDate', 'photo', 'gender'].includes(key))) {
      await recordDeniedEvent('patient-update', actor._id, patientId);
      throw new HttpError(400, 'Only basic profile details can be corrected.');
    }
    const patient = await store.update(patientId, patientFields(body), event('patient-update', 'permitted', actor._id, patientId));
    if (!patient) throw new HttpError(404, 'Patient profile was not found.');
    res.json(patient);
  });

  app.get('/api/audit', async (req, res) => {
    await access(req, 'admin');
    res.json(await store.audit());
  });

  // --- Sprint 2: Doctor directory, availability, appointments & decision notifications ---
  app.post('/api/doctors', async (req, res) => {
    const actor = await access(req, 'admin', 'doctor-registration');
    const doctor = await store.createDoctor(doctorFields(input(req)), event('doctor-registration', 'permitted', actor._id));
    res.status(201).json(doctor);
  });

  app.get('/api/doctors', async (req, res) => {
    await access(req);
    const specialization = typeof req.query.specialization === 'string' ? req.query.specialization.trim() : undefined;
    const search = typeof req.query.q === 'string' ? req.query.q.trim() : undefined;
    res.json(await store.listDoctors({ specialization, search }));
  });

  app.get('/api/doctors/:doctorId/availability', async (req, res) => {
    await access(req);
    const doctorId = req.params.doctorId;
    if (!doctorIdPattern.test(doctorId)) throw new HttpError(404, 'Doctor profile was not found.');
    const date = req.query.date !== undefined ? calendarDate(String(req.query.date), 'appointment date') : undefined;
    const result = await store.doctorAvailability(doctorId, date);
    if (!result) throw new HttpError(404, 'Doctor profile was not found.');
    res.json(result);
  });

  app.post('/api/appointments', async (req, res) => {
    const actor = await access(req, ['patient', 'reception'], 'appointment-booking');
    const body = input(req);
    if (Object.keys(body).some(key => !['doctorId', 'date', 'time', 'opdType', 'roomNumber', 'patientId'].includes(key))) {
      await recordDeniedEvent('appointment-booking', actor._id);
      throw new HttpError(400, 'Unexpected appointment booking fields.');
    }
    let patientId;
    if (actor.role === 'patient') {
      if (body.patientId !== undefined) {
        await recordDeniedEvent('appointment-booking', actor._id);
        throw new HttpError(403, 'Patients can only book appointments for themselves.');
      }
      const patient = await store.patient({ accountId: actor._id });
      if (!patient) throw new HttpError(404, 'Patient profile was not found.');
      patientId = patient.patientId;
    } else {
      patientId = requiredText(body.patientId, 'patient ID', 64);
      if (!patientIdPattern.test(patientId)) throw new HttpError(404, 'Patient profile was not found.');
    }
    const fields = appointmentFields(body);
    try {
      const created = await store.bookAppointment({ patientId, fields, actorId: actor._id });
      res.status(201).json(created);
    } catch (error) {
      if (error instanceof HttpError && error.status === 409) {
        await recordDeniedEvent('appointment-booking', actor._id, fields.doctorId);
      }
      throw error;
    }
  });

  app.get('/api/appointments', async (req, res) => {
    const actor = await access(req, ['patient', 'doctor', 'reception', 'admin']);
    const filter = {};
    if (actor.role === 'patient') {
      const patient = await store.patient({ accountId: actor._id });
      if (!patient) return res.json([]);
      filter.patientId = patient.patientId;
    } else if (actor.role === 'doctor') {
      const doctor = await store.doctor({ accountId: actor._id });
      if (!doctor) return res.json([]);
      filter.doctorId = doctor.doctorId;
    } else {
      if (typeof req.query.patientId === 'string' && req.query.patientId.trim()) {
        filter.patientId = req.query.patientId.trim();
      }
      if (typeof req.query.doctorId === 'string' && req.query.doctorId.trim()) {
        filter.doctorId = req.query.doctorId.trim();
      }
    }
    if (typeof req.query.status === 'string' && req.query.status.trim()) {
      const status = req.query.status.trim();
      if (!['Pending', 'Accepted', 'Rejected', 'Cancelled', 'Completed'].includes(status)) {
        throw new HttpError(400, 'Choose a valid appointment status.');
      }
      filter.status = status;
    }
    res.json(await store.listAppointments(filter));
  });

  app.patch('/api/appointments/:appointmentId/status', async (req, res) => {
    const actor = await access(req, ['patient', 'doctor', 'reception', 'admin'], 'appointment-decision');
    const appointmentId = req.params.appointmentId;
    if (!appointmentIdPattern.test(appointmentId)) throw new HttpError(404, 'Appointment was not found.');
    const body = input(req);
    if (Object.keys(body).some(key => !['status', 'reason', 'roomNumber'].includes(key))) {
      await recordDeniedEvent('appointment-decision', actor._id, appointmentId);
      throw new HttpError(400, 'Only status, reason and roomNumber can be updated.');
    }
    const changes = appointmentDecisionFields(body);
    try {
      const updated = await store.updateAppointmentStatus({
        appointmentId, actorId: actor._id, actorRole: actor.role, changes,
      });
      if (!updated) throw new HttpError(404, 'Appointment was not found.');
      res.json(updated);
    } catch (error) {
      if (error instanceof HttpError && [403, 409].includes(error.status)) {
        await recordDeniedEvent('appointment-decision', actor._id, appointmentId);
      }
      throw error;
    }
  });

  app.get('/api/notifications', async (req, res) => {
    const actor = await access(req);
    res.json(await store.listNotifications(actor._id));
  });

  app.patch('/api/notifications/:notificationId/read', async (req, res) => {
    const actor = await access(req);
    const notificationId = req.params.notificationId;
    if (!notificationIdPattern.test(notificationId)) throw new HttpError(404, 'Notification was not found.');
    const updated = await store.markNotificationRead(notificationId, actor._id);
    if (!updated) throw new HttpError(404, 'Notification was not found.');
    res.json(updated);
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
