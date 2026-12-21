const { randomUUID } = require('node:crypto');
const { digest } = require('./security.cjs');

const patientFields = { _id: 0, patientId: 1, fullName: 1, phone: 1, birthDate: 1, gender: 1, photo: 1, address: 1, emergencyContact: 1, demo: 1 };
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
      return patients.find({ $or: [{ patientId: { $regex: '^' + escaped, $options:'i' } }, { nameKey: { $regex: '(^|\\s)' + escaped } }] }, {
        projection: { _id: 0, patientId: 1, fullName: 1, demo: 1 },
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
    async staffOverview(role) {
      const doctors=db.collection('doctors'), appointments=db.collection('appointments');
      const today=new Date(new Date(Date.now()+10800000).toISOString().slice(0,10)+'T00:00:00+03:00');
      const start=new Date(+today-6*86400000);
      const [patientCount,doctorCount,specialties,todayCount,pending]=await Promise.all([
        patients.countDocuments(),doctors.countDocuments({active:true,specialty:{$exists:true}}),
        doctors.distinct('specialty',{active:true,specialty:{$exists:true}}),
        appointments.countDocuments({slotId:{$exists:true},startAt:{$gte:today,$lt:new Date(+today+86400000)}}),
        appointments.countDocuments({slotId:{$exists:true},status:'pending'})
      ]);
      const result={patientCount,doctorCount,specialtyCount:specialties.length,todayCount,pending};
      if(role==='admin'){
        const [status,days,bySpecialty]=await Promise.all([
          appointments.aggregate([{$match:{slotId:{$exists:true}}},{$group:{_id:'$status',count:{$sum:1}}}]).toArray(),
          appointments.aggregate([{$match:{slotId:{$exists:true},createdAt:{$gte:start,$lt:new Date(+today+86400000)}}},{$group:{_id:{$dateToString:{format:'%Y-%m-%d',date:'$createdAt',timezone:'+03:00'}},count:{$sum:1}}}]).toArray(),
          appointments.aggregate([{$match:{slotId:{$exists:true}}},{$lookup:{from:'doctors',localField:'doctorId',foreignField:'doctorId',as:'doctor'}},{$unwind:{path:'$doctor',preserveNullAndEmptyArrays:true}},{$group:{_id:{$ifNull:['$doctor.specialty','Unspecified']},count:{$sum:1}}},{$sort:{count:-1}}]).toArray()
        ]);
        Object.assign(result,{status,days:Array.from({length:7},(_,i)=>{const day=new Date(+start+i*86400000+10800000).toISOString().slice(0,10);return {_id:day,count:days.find(d=>d._id===day)?.count||0}}),bySpecialty});
      }
      return result;
    },
    async listUsers(query) {
      const escaped=query.replace(/[.*+?^$${}()|[\]\\]/g,'\\$&');
      return accounts.find(query?{email:{$regex:'^'+escaped,$options:'i'}}:{},{projection:{_id:1,email:1,role:1,active:1}}).sort({email:1}).limit(50).toArray();
    },
    async seedDemoPatients(actor) {
      const records=require('./demo-patients.cjs').demoPatients();
      return transact(async session=>{
        const result=await patients.bulkWrite(records.map(doc=>({updateOne:{filter:{patientId:doc.patientId},update:{$setOnInsert:doc},upsert:true}})),{session});
        if(result.upsertedCount)await audit.insertOne({actor,action:'demo-patient-seed',target:null,timestamp:new Date(),outcome:'permitted'},{session});
        return {patients:result.upsertedCount};
      });
    },
    async audit() {
      const events=await audit.find({}, { projection: { _id: 0, actor: 1, action: 1, target: 1, timestamp: 1, outcome: 1 } })
        .sort({ timestamp: -1 }).limit(100).toArray();
      const ids=[...new Set(events.map(e=>e.actor).filter(Boolean))];
      const users=await accounts.find({_id:{$in:ids}},{projection:{_id:1,email:1,role:1}}).toArray();
      const profiles=await patients.find({accountId:{$in:ids}},{projection:{_id:0,accountId:1,fullName:1}}).toArray();
      return events.map(e=>{const u=users.find(u=>u._id===e.actor);const p=profiles.find(p=>p.accountId===e.actor);return {...e,actorName:p?.fullName||u?.email||null,actorRole:u?.role||null};});
    },

    ...sprint2,
  };
}

module.exports = { createStore };

