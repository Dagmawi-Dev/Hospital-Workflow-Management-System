const { randomUUID } = require('node:crypto');
const { HttpError } = require('./security.cjs');
const id = prefix => prefix + '-' + randomUUID().toUpperCase();
const fail = (status, message) => { throw new HttpError(status, message); };
const conflict = () => fail(409, 'The slot or appointment is no longer available.');
const doctorView = ({ _id, accountId, ...doc }, admin = false) => admin && accountId ? { ...doc, accountId } : doc;
const clean = ({ _id, ...doc }) => doc;
const appointmentView = ({ _id, requestedBy, decisionBy, patientName, ...doc }, staff = false) => staff ? { ...doc, patientName } : doc;
const regex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const page = async (collection, filter, key, cursor, projection) => {
  if (cursor) filter[key] = { $gt: cursor };
  const items = await collection.find(filter, { projection }).sort({ [key]: 1 }).limit(51).toArray();
  return { items: items.slice(0, 50), nextCursor: items.length > 50 ? items[49][key] : null };
};

function createAppointmentStore(db, transact) {
  const doctors = db.collection('doctors');
  const slots = db.collection('availabilitySlots');
  const appointments = db.collection('appointments');
  const notifications = db.collection('appointmentNotifications');
  const patients = db.collection('patients');
  const accounts = db.collection('accounts');
  const audit = db.collection('audit');
  const writeEvent = (action, actor, target, timestamp, session) =>
    audit.insertOne({ action, actor, target, timestamp, outcome: 'permitted' }, { session });
  async function validateAccount(accountId, session) {
    if (accountId && !await accounts.findOne({ _id: accountId, role: 'doctor', active: true }, { session })) {
      fail(400, 'Link an active doctor account.');
    }
  }
  async function notify(record, status, now, session) {
    await notifications.insertOne({
      notificationId: id('N'), patientId: record.patientId, appointmentId: record.appointmentId,
      type: status, status, startAt: record.startAt, doctorName: record.doctorName,
      createdAt: now,
    }, { session });
  }
  async function change(record, status, actor, now, session) {
    const active = status === 'approved';
    const updates = { status, active, updatedAt: now, ...(status === 'approved' || status === 'rejected' ? { decisionBy: actor, decisionAt: now } : {}) };
    const result = await appointments.updateOne(
      { appointmentId: record.appointmentId, status: record.status, active: true },
      { $set: updates }, { session });
    if (!result.matchedCount) conflict();
    if (!active) {
      const released = await slots.updateOne({ slotId: record.slotId, activeAppointmentId: record.appointmentId },
        { $set: { activeAppointmentId: null, updatedAt: now } }, { session });
      if (!released.matchedCount) conflict();
    }
    await notify(record, status, now, session);
    await writeEvent('appointment-' + status, actor, record.appointmentId, now, session);
    return { ...record, ...updates };
  }

  return {
    async initAppointments() {
      await Promise.all([
        doctors.createIndex({ doctorId: 1 }, { unique: true }),
        doctors.createIndex({ accountId: 1 }, { unique: true, sparse: true }),
        doctors.createIndex({ specialty: 1, fullName: 1 }),
        slots.createIndex({ slotId: 1 }, { unique: true }),
        slots.createIndex({ doctorId: 1, startAt: 1 }, { unique: true }),
        slots.createIndex({ doctorId: 1, published: 1, startAt: 1 }),
        appointments.createIndex({ appointmentId: 1 }, { unique: true }),
        appointments.createIndex({ doctorId: 1, startAt: 1 }, { unique: true, partialFilterExpression: { active: true } }),
        appointments.createIndex({ patientId: 1, startAt: 1 }, { unique: true, partialFilterExpression: { active: true } }),
        appointments.createIndex({ patientId: 1, appointmentId: 1 }),
        appointments.createIndex({ status: 1, pendingExpiresAt: 1 }),
        notifications.createIndex({ notificationId: 1 }, { unique: true }),
        notifications.createIndex({ appointmentId: 1, type: 1 }, { unique: true }),
        notifications.createIndex({ patientId: 1, notificationId: 1 }),
      ]);
    },
    async seedDemoDoctors(actor) {
      const now = new Date();
      const records = require('./demo-doctors.cjs').demoRecords(now);
      return transact(async session => {
        const result = await doctors.bulkWrite(records.doctors.map(doc=>({
          updateOne:{filter:{doctorId:doc.doctorId},update:{$setOnInsert:doc},upsert:true}
        })),{session});
        const active = await doctors.find({demo:true,active:true,doctorId:{$in:records.doctors.map(d=>d.doctorId)}},{session,projection:{doctorId:1}}).toArray();
        const ids = new Set(active.map(d=>d.doctorId));
        const candidates = records.slots.filter(slot=>ids.has(slot.doctorId));
        const availability = candidates.length ? await slots.bulkWrite(candidates.map(slot=>({
          updateOne:{filter:{doctorId:slot.doctorId,startAt:slot.startAt},update:{$setOnInsert:slot},upsert:true}
        })),{session}) : {upsertedCount:0};
        if (result.upsertedCount || availability.upsertedCount) await writeEvent('demo-doctor-seed',actor,null,now,session);
        return {doctors:result.upsertedCount,slots:availability.upsertedCount};
      });
    },
    async seedDemoAppointments(actor) {
      const demoIds=require('./demo-patients.cjs').demoPatients().slice(0,6).map(p=>p.patientId);
      let count=0;
      for(let i=0;i<demoIds.length;i++){
        count+=await transact(async session=>{
          const now=new Date(),patient=await patients.findOne({patientId:demoIds[i],demo:true},{session});
          if(!patient||await appointments.findOne({patientId:demoIds[i]},{session}))return 0;
          const slot=await slots.findOne({demo:true,published:true,activeAppointmentId:null,startAt:{$gt:new Date(+now+3600000)}},{session,sort:{startAt:1}});
          if(!slot)return 0;
          const doctor=await doctors.findOne({doctorId:slot.doctorId,demo:true,active:true},{session});
          if(!doctor)return 0;
          const appointmentId=id('A'),claim=await slots.updateOne({slotId:slot.slotId,activeAppointmentId:null,published:true},{$set:{activeAppointmentId:appointmentId,updatedAt:now}},{session});
          if(!claim.matchedCount)return 0;
          const record={appointmentId,patientId:patient.patientId,patientName:patient.fullName,doctorId:doctor.doctorId,doctorName:doctor.fullName,slotId:slot.slotId,startAt:slot.startAt,endAt:slot.endAt,channel:'walk-in',status:'pending',active:true,demo:true,requestedBy:actor,pendingExpiresAt:new Date(Math.min(+slot.startAt,+now+86400000)),createdAt:now,updatedAt:now};
          await appointments.insertOne(record,{session});await notify(record,'pending',now,session);await writeEvent('demo-appointment-seed',actor,appointmentId,now,session);
          const status=['approved','approved','pending','pending','rejected','cancelled'][i];
          if(status!=='pending')await change(record,status,actor,now,session);
          return 1;
        });
      }
      return {appointments:count};
    },
    async createDoctor(fields, event) {
      try {
        return await transact(async session => {
          await validateAccount(fields.accountId, session);
          const { accountId, ...rest } = fields;
          const now = new Date();
          const record = { ...rest, ...(accountId ? { accountId } : {}), doctorId: id('D'), active: true, createdAt: now, updatedAt: now };
          await doctors.insertOne(record, { session });
          await audit.insertOne({ ...event, target: record.doctorId }, { session });
          return doctorView(record, true);
        });
      } catch (err) { if (err.code === 11000) fail(409, 'Doctor account is already linked.'); throw err; }
    },
    async updateDoctor(doctorId, fields, event) {
      try {
        return await transact(async session => {
          await validateAccount(fields.accountId, session);
          const { accountId, ...rest } = fields;
          const update = { $set: { ...rest, updatedAt: new Date(), ...(accountId ? { accountId } : {}) } };
          if (accountId === null) update.$unset = { accountId: '' };
          const record = await doctors.findOneAndUpdate({ doctorId }, update, { session, returnDocument: 'after' });
          if (!record) return null;
          await audit.insertOne({ ...event, target: doctorId }, { session });
          return doctorView(record, true);
        });
      } catch (err) { if (err.code === 11000) fail(409, 'Doctor account is already linked.'); throw err; }
    },
    async listDoctors({ specialty, search, cursor, admin }) {
      const filter = { active: true, specialty: { $exists: true } };
      if (specialty) filter.specialty = { $regex: '^' + regex(specialty), $options: 'i' };
      if (search) filter.$or = ['fullName', 'specialty'].map(key => ({ [key]: { $regex: '(^|\\s)' + regex(search), $options: 'i' } }));
      const result = await page(doctors, filter, 'doctorId', cursor, { _id: 0 });
      return { ...result, items: result.items.map(doc => doctorView(doc, admin)) };
    },
    async createSlot(doctorId, startAt, actor) {
      try {
        return await transact(async session => {
          const now = new Date();
          if (startAt <= now || +startAt % 1800000 !== 0) fail(400, 'Choose a future half-hour slot.');
          if (!await doctors.findOne({ doctorId, active: true, specialty: { $exists: true } }, { session })) return null;
          const slot = { slotId: id('S'), doctorId, startAt, endAt: new Date(+startAt + 1800000), published: true, activeAppointmentId: null, createdAt: now, updatedAt: now };
          await slots.insertOne(slot, { session });
          await writeEvent('slot-publish', actor, slot.slotId, now, session);
          return clean(slot);
        });
      } catch (err) { if (err.code === 11000) conflict(); throw err; }
    },
    async updateSlot(doctorId, slotId, published, actor) {
      return transact(async session => {
        const now = new Date();
        const slot = await slots.findOneAndUpdate({ doctorId, slotId, startAt: { $gt: now }, activeAppointmentId: null },
          { $set: { published, updatedAt: now } }, { session, returnDocument: 'after' });
        if (!slot) conflict();
        await writeEvent(published ? 'slot-publish' : 'slot-unpublish', actor, slotId, now, session);
        return clean(slot);
      });
    },
    async listSlots(doctorId, from, to, admin, cursor) {
      if (!await doctors.findOne({ doctorId, active: true, specialty: { $exists: true } })) return null;
      const filter = { doctorId, startAt: { $gte: from, $lt: to } };
      if (!admin) {
        filter.startAt.$gt = new Date();
        filter.published = true;
        filter.activeAppointmentId = null;
      }
      return page(slots, filter, 'slotId', cursor, admin ? { _id: 0 } : { _id: 0, activeAppointmentId: 0 });
    },
    async bookAppointment({ patientId, fields, actorId }) {
      try {
        return await transact(async session => {
          const now = new Date();
          const patient = await patients.findOne({ patientId }, { session });
          const doctor = await doctors.findOne({ doctorId: fields.doctorId, active: true, specialty: { $exists: true } }, { session });
          if (!patient || !doctor) fail(404, 'Patient or doctor was not found.');
          const slot = await slots.findOne({ slotId: fields.slotId, doctorId: fields.doctorId }, { session });
          if (!slot) fail(404, 'Slot was not found.');
          if (!slot.published || slot.startAt <= now) conflict();
          if (slot.activeAppointmentId) {
            const expired = await appointments.findOne({ appointmentId: slot.activeAppointmentId, status: 'pending', pendingExpiresAt: { $lte: now } }, { session });
            if (!expired) conflict();
            await change(expired, 'expired', actorId, now, session);
          }
          // Reclaim the patient's expired conflicting hold as well.
          const expiredPatient = await appointments.findOne({ patientId, startAt: slot.startAt, status: 'pending', pendingExpiresAt: { $lte: now } }, { session });
          if (expiredPatient) await change(expiredPatient, 'expired', actorId, now, session);
          const appointmentId = id('A');
          const claim = await slots.updateOne({ slotId: slot.slotId, activeAppointmentId: null, published: true, startAt: { $gt: now } },
            { $set: { activeAppointmentId: appointmentId, updatedAt: now } }, { session });
          if (!claim.matchedCount) conflict();
          const record = { appointmentId, patientId, patientName: patient.fullName, doctorId: doctor.doctorId,
            doctorName: doctor.fullName, slotId: slot.slotId, startAt: slot.startAt, endAt: slot.endAt,
            channel: fields.channel, status: 'pending', active: true, requestedBy: actorId,
            pendingExpiresAt: new Date(Math.min(+slot.startAt, +now + 86400000)), createdAt: now, updatedAt: now };
          await appointments.insertOne(record, { session });
          await notify(record, 'pending', now, session);
          await writeEvent('appointment-booking', actorId, appointmentId, now, session);
          return appointmentView(record, fields.channel !== 'online');
        });
      } catch (err) { if (err.code === 11000) conflict(); throw err; }
    },
    async listAppointments(filter, cursor, staff) {
      const result = await page(appointments, { ...filter, slotId: { $exists: true } }, 'appointmentId', cursor, { _id: 0 });
      return { ...result, items: result.items.map(doc => appointmentView(doc, staff)) };
    },
    async updateAppointmentStatus({ appointmentId, actorId, actorRole, status, patientId }) {
      return transact(async session => {
        const now = new Date();
        const record = await appointments.findOne({ appointmentId }, { session });
        if (!record || !record.slotId || (actorRole !== 'admin' && patientId !== record.patientId)) return null;
        if (status !== 'cancelled' && actorRole !== 'admin') fail(403, 'Access denied.');
        if (!record.active || record.startAt <= now || (record.status === 'pending' && record.pendingExpiresAt <= now)) conflict();
        if (status === 'cancelled' ? !['pending', 'approved'].includes(record.status) : record.status !== 'pending') conflict();
        return appointmentView(await change(record, status, actorId, now, session), actorRole !== 'patient');
      });
    },
    async expireAppointments(actor) {
      const due = await appointments.find({ status: 'pending', pendingExpiresAt: { $lte: new Date() } }).sort({ pendingExpiresAt: 1 }).limit(50).toArray();
      let count = 0;
      for (const { appointmentId } of due) {
        count += await transact(async session => {
          const now = new Date();
          const record = await appointments.findOne({ appointmentId, status: 'pending', pendingExpiresAt: { $lte: now } }, { session });
          if (!record) return 0;
          await change(record, 'expired', actor, now, session);
          return 1;
        });
      }
      return { count };
    },
    async listNotifications(patientId, cursor) {
      return page(notifications, { patientId }, 'notificationId', cursor, { _id: 0, patientId: 0 });
    },
  };
}

module.exports = { createAppointmentStore };

