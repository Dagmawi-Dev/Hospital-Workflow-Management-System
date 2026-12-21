const { randomUUID } = require('node:crypto');
const { digest } = require('./security.cjs');

const patientFields = { _id: 0, patientId: 1, fullName: 1, phone: 1, birthDate: 1, gender: 1, photo: 1, address: 1, emergencyContact: 1 };
function lookupFields(fields) {
  const nameKey = fields.fullName.normalize('NFKC').toLowerCase();
  return { ...fields, nameKey, identityKey: digest(JSON.stringify([nameKey, fields.phone, fields.birthDate])) };
}

function createStore(client, db) {
  const accounts = db.collection('accounts');
  const patients = db.collection('patients');
  const sessions = db.collection('sessions');
  const audit = db.collection('audit');
  const transact = callback => client.withSession(session => session.withTransaction(() => callback(session)));

  const sprint2 = require('./appointments.cjs').createAppointmentStore(db, transact);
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
      ]);
      await sprint2.initAppointments();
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

    ...sprint2,
  };
}

module.exports = { createStore };

