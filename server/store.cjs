const { randomUUID } = require('node:crypto');
const { HttpError, digest } = require('./security.cjs');

const patientFields = { _id: 0, patientId: 1, fullName: 1, phone: 1, birthDate: 1, gender: 1, photo: 1 };
const doctorFields = {
  _id: 0, doctorId: 1, accountId: 1, fullName: 1, specialization: 1, experience: 1, fees: 1, active: 1, availableTimes: 1,
};
const appointmentFields = {
  _id: 0, appointmentId: 1, patientId: 1, patientName: 1, doctorId: 1, doctorName: 1,
  specialization: 1, date: 1, time: 1, status: 1, opdType: 1, roomNumber: 1, reason: 1,
  createdAt: 1, updatedAt: 1, releasedAt: 1,
};
const notificationFields = {
  _id: 0, notificationId: 1, accountId: 1, appointmentId: 1, type: 1, status: 1, content: 1, isRead: 1, timestamp: 1, createdAt: 1, updatedAt: 1,
};

function formatActivityTime(date) {
  return `${date.toISOString().replace('T', ' ').slice(0, 19)} UTC`;
}

const ACTIVE_STATUSES = ['Pending', 'Accepted'];
const DEFAULT_AVAILABLE_TIMES = ['10:00 AM', '12:00 PM', '02:00 PM', '04:00 PM'];

function publishedDates(days = 7, baseDate = new Date()) {
  return Array.from({ length: days }, (_, index) => {
    const day = new Date(Date.UTC(baseDate.getUTCFullYear(), baseDate.getUTCMonth(), baseDate.getUTCDate() + index + 1));
    return day.toISOString().slice(0, 10);
  });
}

function lookupFields(fields) {
  const nameKey = fields.fullName.normalize('NFKC').toLowerCase();
  return { ...fields, nameKey, identityKey: digest(JSON.stringify([nameKey, fields.phone, fields.birthDate])) };
}

function decisionAction(status) {
  if (status === 'Accepted') return 'appointment-approval';
  if (status === 'Rejected') return 'appointment-rejection';
  if (status === 'Cancelled') return 'appointment-cancellation';
  return 'appointment-completion';
}

function createStore(client, db) {
  const accounts = db.collection('accounts');
  const patients = db.collection('patients');
  const sessions = db.collection('sessions');
  const audit = db.collection('audit');
  const doctors = db.collection('doctors');
  const appointments = db.collection('appointments');
  const notifications = db.collection('notifications');
  const transact = callback => client.withSession(session => session.withTransaction(() => callback(session)));

  return {
    ping() {
      return db.command({ ping: 1 });
    },
    async init() {
      await Promise.all([
        accounts.createIndex({ email: 1 }, { unique: true }),
        patients.createIndex({ patientId: 1 }, { unique: true }),
        patients.createIndex({ accountId: 1 }, { unique: true, sparse: true }),
        patients.createIndex({ identityKey: 1 }, { unique: true }),
        patients.createIndex({ nameKey: 1 }),
        sessions.createIndex({ tokenHash: 1 }, { unique: true }),
        sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
        audit.createIndex({ timestamp: -1 }),
        doctors.createIndex({ doctorId: 1 }, { unique: true }),
        doctors.createIndex({ accountId: 1 }, { unique: true, sparse: true }),
        doctors.createIndex({ specialization: 1, active: 1 }),
        appointments.createIndex({ appointmentId: 1 }, { unique: true }),
        appointments.createIndex({ patientId: 1, date: 1 }),
        appointments.createIndex({ doctorId: 1, date: 1 }),
        // Enforce at most one active reservation per doctor slot (Rejected/Cancelled/Completed release the slot).
        appointments.createIndex(
          { doctorId: 1, date: 1, time: 1 },
          { unique: true, partialFilterExpression: { status: { $in: ACTIVE_STATUSES } } }
        ),
        // Prevent the same patient from double-booking two active appointments at the same date and time.
        appointments.createIndex(
          { patientId: 1, date: 1, time: 1 },
          { unique: true, partialFilterExpression: { status: { $in: ACTIVE_STATUSES } } }
        ),
        notifications.createIndex({ notificationId: 1 }, { unique: true }),
        notifications.createIndex({ accountId: 1, createdAt: -1 }),
      ]);
    },
    account(email) {
      return accounts.findOne({ email });
    },
    async session(tokenHash) {
      const session = await sessions.findOne({ tokenHash, expiresAt: { $gt: new Date() } });
      if (!session) return null;
      return accounts.findOne({ _id: session.accountId, active: true }, { projection: { role: 1 } });
    },
    signIn(sessionRecord, event) {
      return transact(async session => {
        await sessions.insertOne(sessionRecord, { session });
        await audit.insertOne(event, { session });
      });
    },
    signOut(tokenHash) {
      return sessions.deleteOne({ tokenHash });
    },
    register(fields, account, event) {
      const accountId = account ? randomUUID() : undefined;
      const patientId = `P-${randomUUID().toUpperCase()}`;
      const now = new Date();
      return transact(async session => {
        if (account) {
          await accounts.insertOne({ ...account, _id: accountId, active: true, role: 'patient', createdAt: now }, { session });
        }
        await patients.insertOne({
          ...lookupFields(fields), patientId, createdAt: now, updatedAt: now,
          ...(accountId ? { accountId } : {}),
        }, { session });
        await audit.insertOne({ ...event, actor: accountId ?? event.actor, target: patientId }, { session });
        return { patientId, ...fields };
      });
    },
    search(query) {
      const key = query.normalize('NFKC').toLowerCase();
      const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return patients.find({ $or: [{ patientId: query.toUpperCase() }, { nameKey: { $regex: escaped } }] }, {
        projection: { _id: 0, patientId: 1, fullName: 1 },
      }).sort({ nameKey: 1, patientId: 1 }).limit(50).toArray();
    },
    patient(filter) {
      return patients.findOne(filter, { projection: patientFields });
    },
    updateOwn(accountId, changes, event) {
      return transact(async session => {
        const current = await patients.findOne({ accountId }, { session, projection: patientFields });
        if (!current) return null;
        const updated = { ...current, ...changes };
        await patients.updateOne({ accountId }, { $set: { ...lookupFields(updated), updatedAt: new Date() } }, { session });
        await audit.insertOne({ ...event, target: current.patientId }, { session });
        return updated;
      });
    },
    update(patientId, fields, event) {
      return transact(async session => {
        const result = await patients.updateOne({ patientId }, { $set: { ...lookupFields(fields), updatedAt: new Date() } }, { session });
        if (!result.matchedCount) return null;
        await audit.insertOne(event, { session });
        return { patientId, ...fields };
      });
    },
    event(event) {
      return audit.insertOne(event);
    },
    audit() {
      return audit.find({}, { projection: { _id: 0, actor: 1, action: 1, target: 1, timestamp: 1, outcome: 1 } })
        .sort({ timestamp: -1 }).limit(100).toArray();
    },

    // --- Sprint 2: Doctor directory, availability, appointments & notifications ---
    async createDoctor(fields, event) {
      const doctorId = `D-${randomUUID().toUpperCase()}`;
      const now = new Date();
      const record = {
        doctorId,
        fullName: fields.fullName,
        specialization: fields.specialization,
        experience: fields.experience,
        fees: fields.fees,
        active: true,
        availableTimes: fields.availableTimes ?? DEFAULT_AVAILABLE_TIMES,
        createdAt: now,
        updatedAt: now,
        ...(fields.accountId ? { accountId: fields.accountId } : {}),
      };
      return transact(async session => {
        try {
          await doctors.insertOne(record, { session });
        } catch (error) {
          if (error.code === 11000) {
            throw new HttpError(409, 'A doctor profile already exists for this account.');
          }
          throw error;
        }
        await audit.insertOne({ ...event, target: doctorId }, { session });
        const { _id, createdAt, updatedAt, ...clean } = record;
        return clean;
      });
    },
    listDoctors({ specialization, search } = {}) {
      const filter = { active: true };
      if (specialization && specialization !== 'All') {
        const escaped = specialization.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        filter.specialization = { $regex: `^${escaped}$`, $options: 'i' };
      }
      if (search) {
        const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        filter.$or = [
          { fullName: { $regex: escaped, $options: 'i' } },
          { specialization: { $regex: escaped, $options: 'i' } },
        ];
      }
      return doctors.find(filter, { projection: doctorFields }).sort({ fullName: 1 }).limit(100).toArray();
    },
    doctor(filter) {
      return doctors.findOne({ active: true, ...filter }, { projection: doctorFields });
    },
    async doctorAvailability(doctorId, requestedDate) {
      const doctor = await doctors.findOne({ doctorId, active: true }, { projection: doctorFields });
      if (!doctor) return null;
      const validDates = publishedDates();
      const dates = requestedDate ? [requestedDate] : validDates;
      const slots = doctor.availableTimes?.length ? doctor.availableTimes : DEFAULT_AVAILABLE_TIMES;
      const reserved = await appointments.find(
        { doctorId, date: { $in: dates }, status: { $in: ACTIVE_STATUSES } },
        { projection: { _id: 0, date: 1, time: 1 } }
      ).toArray();
      const takenByDate = new Map();
      for (const item of reserved) {
        if (!takenByDate.has(item.date)) takenByDate.set(item.date, new Set());
        takenByDate.get(item.date).add(item.time);
      }
      return {
        doctorId: doctor.doctorId,
        fullName: doctor.fullName,
        specialization: doctor.specialization,
        availability: dates.map(date => {
          if (!validDates.includes(date)) return { date, availableTimes: [] };
          const taken = takenByDate.get(date) ?? new Set();
          return { date, availableTimes: slots.filter(time => !taken.has(time)) };
        }),
      };
    },
    async bookAppointment({ patientId, fields, actorId }) {
      const now = new Date();
      const appointmentId = `A-${randomUUID().toUpperCase()}`;
      return transact(async session => {
        const [patient, doctor] = await Promise.all([
          patients.findOne({ patientId }, { session, projection: { patientId: 1, accountId: 1, fullName: 1 } }),
          doctors.findOne({ doctorId: fields.doctorId, active: true }, { session, projection: doctorFields }),
        ]);
        if (!patient) throw new HttpError(404, 'Patient profile was not found.');
        if (!doctor) throw new HttpError(404, 'Doctor profile was not found.');

        const validDates = publishedDates(7, now);
        const validTimes = doctor.availableTimes?.length ? doctor.availableTimes : DEFAULT_AVAILABLE_TIMES;
        if (!validDates.includes(fields.date) || !validTimes.includes(fields.time)) {
          throw new HttpError(400, 'Selected date or time slot is not available.');
        }

        const conflict = await appointments.findOne({
          status: { $in: ACTIVE_STATUSES },
          date: fields.date,
          time: fields.time,
          $or: [{ doctorId: doctor.doctorId }, { patientId: patient.patientId }],
        }, { session });
        if (conflict) {
          throw new HttpError(409, 'That appointment slot is already reserved.');
        }

        const record = {
          appointmentId,
          patientId: patient.patientId,
          patientAccountId: patient.accountId ?? null,
          patientName: patient.fullName,
          doctorId: doctor.doctorId,
          doctorAccountId: doctor.accountId ?? null,
          doctorName: doctor.fullName,
          specialization: doctor.specialization,
          date: fields.date,
          time: fields.time,
          status: 'Pending',
          ...(fields.opdType ? { opdType: fields.opdType } : {}),
          ...(fields.roomNumber ? { roomNumber: fields.roomNumber } : {}),
          createdAt: now,
          updatedAt: now,
        };

        try {
          await appointments.insertOne(record, { session });
        } catch (error) {
          if (error.code === 11000) {
            throw new HttpError(409, 'That appointment slot is already reserved.');
          }
          throw error;
        }

        const notifs = [];
        const activityTime = formatActivityTime(now);
        if (patient.accountId) {
          notifs.push({
            notificationId: `N-${randomUUID().toUpperCase()}`,
            accountId: patient.accountId,
            appointmentId,
            type: 'appointment-booking',
            status: 'Pending',
            content: `Appointment request with Dr. ${doctor.fullName} on ${fields.date} at ${fields.time} is Pending (recorded ${activityTime}).`,
            isRead: false,
            timestamp: now,
            createdAt: now,
            updatedAt: now,
          });
        }
        if (doctor.accountId) {
          notifs.push({
            notificationId: `N-${randomUUID().toUpperCase()}`,
            accountId: doctor.accountId,
            appointmentId,
            type: 'appointment-booking',
            status: 'Pending',
            content: `New appointment request from ${patient.fullName} on ${fields.date} at ${fields.time} (recorded ${activityTime}).`,
            isRead: false,
            timestamp: now,
            createdAt: now,
            updatedAt: now,
          });
        }
        if (notifs.length) await notifications.insertMany(notifs, { session });

        await audit.insertOne({
          action: 'appointment-booking',
          outcome: 'permitted',
          actor: actorId,
          target: appointmentId,
          timestamp: now,
        }, { session });

        return {
          appointmentId,
          patientId: record.patientId,
          patientName: record.patientName,
          doctorId: record.doctorId,
          doctorName: record.doctorName,
          specialization: record.specialization,
          date: record.date,
          time: record.time,
          status: record.status,
          ...(record.opdType ? { opdType: record.opdType } : {}),
          ...(record.roomNumber ? { roomNumber: record.roomNumber } : {}),
          createdAt: now,
          updatedAt: now,
        };
      });
    },
    listAppointments(filter = {}) {
      return appointments.find(filter, { projection: appointmentFields }).sort({ date: 1, time: 1, createdAt: -1 }).limit(100).toArray();
    },
    async updateAppointmentStatus({ appointmentId, actorId, actorRole, changes }) {
      const now = new Date();
      return transact(async session => {
        const current = await appointments.findOne({ appointmentId }, { session });
        if (!current) return null;

        if (actorRole === 'patient') {
          const ownPatient = await patients.findOne({ accountId: actorId }, { session, projection: { patientId: 1 } });
          if (!ownPatient || ownPatient.patientId !== current.patientId || changes.status !== 'Cancelled' || changes.roomNumber !== undefined) {
            throw new HttpError(403, 'Access denied.');
          }
        } else if (actorRole === 'doctor') {
          const ownDoctor = await doctors.findOne({ accountId: actorId, active: true }, { session, projection: { doctorId: 1 } });
          if (!ownDoctor || ownDoctor.doctorId !== current.doctorId) {
            throw new HttpError(403, 'Access denied.');
          }
        } else if (!['admin', 'reception'].includes(actorRole)) {
          throw new HttpError(403, 'Access denied.');
        }

        const allowedTargets = {
          Pending: ['Accepted', 'Rejected', 'Cancelled'],
          Accepted: ['Completed', 'Cancelled'],
        };
        if (!allowedTargets[current.status]?.includes(changes.status)) {
          throw new HttpError(409, `Cannot change appointment from ${current.status} to ${changes.status}.`);
        }

        const releasesSlot = changes.status === 'Rejected' || changes.status === 'Cancelled';
        const updates = {
          status: changes.status,
          updatedAt: now,
          ...(changes.roomNumber ? { roomNumber: changes.roomNumber } : {}),
          ...(changes.reason ? { reason: changes.reason } : {}),
          ...(releasesSlot ? { releasedAt: now } : {}),
        };

        await appointments.updateOne({ appointmentId }, { $set: updates }, { session });

        const notifs = [];
        const activityTime = formatActivityTime(now);
        if (current.patientAccountId) {
          notifs.push({
            notificationId: `N-${randomUUID().toUpperCase()}`,
            accountId: current.patientAccountId,
            appointmentId,
            type: 'appointment-decision',
            status: changes.status,
            content: `Your appointment with Dr. ${current.doctorName} on ${current.date} at ${current.time} was ${changes.status.toLowerCase()} at ${activityTime}.`,
            isRead: false,
            timestamp: now,
            createdAt: now,
            updatedAt: now,
          });
        }
        if (current.doctorAccountId) {
          notifs.push({
            notificationId: `N-${randomUUID().toUpperCase()}`,
            accountId: current.doctorAccountId,
            appointmentId,
            type: 'appointment-decision',
            status: changes.status,
            content: `Appointment with ${current.patientName} on ${current.date} at ${current.time} is now ${changes.status} at ${activityTime}.`,
            isRead: false,
            timestamp: now,
            createdAt: now,
            updatedAt: now,
          });
        }
        if (notifs.length) await notifications.insertMany(notifs, { session });

        await audit.insertOne({
          action: decisionAction(changes.status),
          outcome: 'permitted',
          actor: actorId,
          target: appointmentId,
          timestamp: now,
        }, { session });

        const updated = { ...current, ...updates };
        delete updated._id;
        delete updated.patientAccountId;
        delete updated.doctorAccountId;
        return updated;
      });
    },
    listNotifications(accountId) {
      return notifications.find({ accountId }, { projection: notificationFields })
        .sort({ createdAt: -1 }).limit(100).toArray();
    },
    markNotificationRead(notificationId, accountId) {
      return notifications.findOneAndUpdate(
        { notificationId, accountId },
        { $set: { isRead: true, updatedAt: new Date() } },
        { returnDocument: 'after', projection: notificationFields }
      );
    },
  };
}

module.exports = { createStore, publishedDates, DEFAULT_AVAILABLE_TIMES };
