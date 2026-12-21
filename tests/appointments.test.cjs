const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { MongoClient } = require('mongodb');
const { createApp } = require('../server/app.cjs');
const { createAppointmentStore } = require('../server/appointments.cjs');
const { instant, doctorFields, appointmentFields, digest } = require('../server/security.cjs');

test('Sprint 2 strict validation and canonical timezone aliases', () => {
  assert.equal(+instant('2030-12-20T10:30:00+03:00'), +instant('2030-12-20T07:30Z'));
  for (const value of ['2030-02-30T10:00Z','2030-12-20T10:00','2030-12-20T25:00Z','2030-12-20T10:60Z']) {
    assert.throws(() => instant(value), { status: 400 });
  }
  assert.throws(() => doctorFields({ fullName: 'Demo', specialty: 'General', role: 'admin' }), {status:400});
  assert.throws(() => appointmentFields({ doctorId:'D',slotId:'S',channel:'online',roomNumber:'1' }), {status:400});
});

// Deterministic transactional Mongo-shaped fake for local contract checks, not evidence of actual Mongo concurrency.
function memoryDb() {
  let data = {};
  const indexes = {};
  let queue = Promise.resolve();
  const matches = (doc, filter) => Object.entries(filter).every(([key,v]) => {
    if (key === '$or') return v.some(f => matches(doc,f));
    const value = doc[key];
    if (v && typeof v === 'object' && !(v instanceof Date)) return Object.entries(v).every(([op,x]) => {
      if (op === '$exists') return (value !== undefined) === x;
      if (op === '$gt') return value > x;
      if (op === '$gte') return value >= x;
      if (op === '$lt') return value < x;
      if (op === '$lte') return value <= x;
      if (op === '$regex') return new RegExp(x,v.$options).test(value);
      if (op === '$options') return true;
      throw Error('Unsupported query ' + op);
    });
    return value instanceof Date && v instanceof Date ? +value === +v : value === v;
  });
  const project = (doc,p) => {
    if (!doc) return null;
    const result = structuredClone(doc);
    for (const [key,v] of Object.entries(p || {})) if (v === 0) delete result[key];
    return result;
  };
  function unique(name, record, ignored) {
    for (const {keys,options} of indexes[name] || []) {
      if (!options.unique || options.sparse && Object.keys(keys).some(k=>record[k] === undefined) ||
          options.partialFilterExpression && !matches(record,options.partialFilterExpression)) continue;
      if ((data[name] || []).some(d => d !== ignored && (!options.partialFilterExpression || matches(d,options.partialFilterExpression)) &&
        Object.keys(keys).every(k => matches(d,{[k]:record[k]})))) throw Object.assign(new Error('duplicate'),{code:11000});
    }
  }
  const db = { collection(name) {
    const rows = () => data[name] ||= [];
    const update = (filter, updates) => {
      const doc = rows().find(d => matches(d,filter));
      if (!doc) return null;
      const next = {...doc,...updates.$set};
      for (const key of Object.keys(updates.$unset || {})) delete next[key];
      unique(name,next,doc);
      Object.keys(doc).forEach(k=>delete doc[k]); Object.assign(doc,next);
      return doc;
    };
    return {
      createIndex: async (keys,options={}) => { (indexes[name] ||= []).push({keys,options}); },
      insertOne: async doc => { if (db.failCollection === name) throw Error('injected failure'); unique(name,doc); rows().push(structuredClone(doc)); },
      findOne: async (f,opts={}) => project(rows().find(d=>matches(d,f)),opts.projection),
      find: (f,opts={}) => { let result=rows().filter(d=>matches(d,f)); const cursor={
        sort: spec=>{ const [k,dir]=Object.entries(spec)[0]; result.sort((a,b)=>(a[k]>b[k]?1:a[k]<b[k]?-1:0)*dir);return cursor; },
        limit: n=>{result=result.slice(0,n);return cursor;},
        toArray:async()=>result.map(d=>project(d,opts.projection)),
      };return cursor; },
      updateOne: async (f,u)=>({matchedCount:update(f,u)?1:0}),
      findOneAndUpdate: async(f,u)=>project(update(f,u)),
    };
  }};
  const transact = fn => {
    const job = queue.then(async () => { const saved = structuredClone(data); try { return await fn({}); } catch(e) { data=saved;throw e; } });
    queue = job.catch(()=>{});return job;
  };
  return {db,transact};
}

async function scenario(t, db, transact) {
  // Inject a failure through the collection boundary, after legitimate writes have
  // occurred inside the transaction. The replica-set run tests real rollback.
  let failCollection = null;
  const instrumented = {
    collection(name) {
      const collection = db.collection(name);
      return new Proxy(collection, {
        get(target, key) {
          if (key === 'insertOne') return async (...args) => {
            if (failCollection === name) throw Error('injected failure');
            return target.insertOne(...args);
          };
          const value = Reflect.get(target,key,target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    },
  };
  const store = createAppointmentStore(instrumented,transact);
  await store.initAppointments();
  const id = prefix => prefix+'-'+randomUUID().toUpperCase();
  const p1=id('P'), p2=id('P'), p3=id('P');
  await db.collection('patients').insertOne({patientId:p1,accountId:'p1',fullName:'Patient One'});
  await db.collection('patients').insertOne({patientId:p2,accountId:'p2',fullName:'Patient Two'});
  await db.collection('patients').insertOne({patientId:p3,fullName:'Walk-in Patient'});
  await db.collection('accounts').insertOne({_id:'doctor',role:'doctor',active:true});
  const session = new Map(['admin','p1','p2','reception','doctor'].map((key,i)=>[digest(String(i+1).repeat(64)),{_id:key,role:key.startsWith('p')?'patient':key}]));
  const app = createApp({...store,session:async token=>session.get(token),patient:async filter=>db.collection('patients').findOne(filter),event:async e=>db.collection('audit').insertOne(e)},{secure:false});
  const server = app.listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const req = async (who,path,method='GET',body) => {
    const idx=['admin','p1','p2','reception','doctor'].indexOf(who);
    const r=await fetch('http://127.0.0.1:'+server.address().port+'/api'+path,{method,headers:{...(idx>=0?{cookie:'hwms_session='+String(idx+1).repeat(64)}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})},body:body===undefined?undefined:JSON.stringify(body)});
    return {status:r.status,body:await r.json()};
  };
  const expect = async (code,...args) => { const r=await req(...args);assert.equal(r.status,code,JSON.stringify(r.body));return r.body; };
  const profile={fullName:'Fictional Doctor',specialty:'General',accountId:'doctor'};
  await expect(403,'p1','/doctors','POST',profile);
  await expect(400,'admin','/doctors','POST',{...profile,accountId:'missing'});
  const d=await expect(201,'admin','/doctors','POST',profile);
  await expect(409,'admin','/doctors','POST',profile);
  await expect(200,'admin','/doctors/'+d.doctorId,'PATCH',{specialty:'Internal medicine'});
  const directory=await expect(200,'p1','/doctors?specialty=Internal%20medicine');
  assert.equal(directory.items.length,1);assert.equal(directory.items[0].accountId,undefined);
  const base=Math.ceil((Date.now()+86400000)/1800000)*1800000;
  const slotPath='/doctors/'+d.doctorId+'/slots';
  await expect(200,'p1',slotPath);
  await expect(400,'admin',slotPath,'POST',{startAt:new Date(base+1000).toISOString()});
  const slot=await expect(201,'admin',slotPath,'POST',{startAt:new Date(base).toISOString()});
  await expect(409,'admin',slotPath,'POST',{startAt:new Date(base).toISOString()});
  const second=await expect(201,'admin',slotPath,'POST',{startAt:new Date(base+1800000).toISOString()});
  await expect(200,'admin',slotPath+'/'+second.slotId,'PATCH',{published:false});
  assert.equal((await expect(200,'p1',slotPath)).items.length,1);
  const payload={doctorId:d.doctorId,slotId:slot.slotId,channel:'online'};
  await expect(403,'p1','/appointments','POST',{...payload,patientId:p2});
  const race=await Promise.all([req('p1','/appointments','POST',payload),req('p2','/appointments','POST',payload)]);
  assert.deepEqual(race.map(r=>r.status).sort(),[201,409]);
  const winner=race[0].status===201?'p1':'p2', loser=winner==='p1'?'p2':'p1';
  const a=race.find(r=>r.status===201).body;
  assert.equal((await db.collection('availabilitySlots').findOne({slotId:slot.slotId})).activeAppointmentId,a.appointmentId);
  const ap='/appointments/'+a.appointmentId;
  await expect(409,'admin',slotPath+'/'+slot.slotId,'PATCH',{published:false});
  await expect(403,'reception',ap+'/decision','PATCH',{decision:'approved'});
  await expect(403,'doctor',ap+'/decision','PATCH',{decision:'approved'});
  await expect(403,'reception','/appointments');
  assert.equal((await expect(200,loser,'/me/appointments')).items.length,0);
  await expect(404,loser,ap+'/cancel','POST',{});
  await expect(200,'admin',ap+'/decision','PATCH',{decision:'approved'});
  await expect(409,'admin',ap+'/decision','PATCH',{decision:'rejected'});
  const p1Notifs=await expect(200,winner,'/me/appointment-notifications');
  assert.equal(p1Notifs.items.length,2);
  assert.ok(p1Notifs.items.every(n=>Boolean(n.createdAt)));
  assert.equal((await expect(200,loser,'/me/appointment-notifications')).items.length,0);
  assert.equal((await expect(200,'admin','/appointments?status=approved')).items.length,1);
  await expect(200,winner,ap+'/cancel','POST',{});
  const assisted=await expect(201,'reception','/appointments','POST',{...payload,channel:'phone',patientId:p3});
  assert.equal((await expect(200,'reception','/patients/'+p3+'/appointments')).items[0].appointmentId,assisted.appointmentId);
  await expect(200,'admin','/appointments/'+assisted.appointmentId+'/decision','PATCH',{decision:'rejected'});
  const walk=await expect(201,'reception','/appointments','POST',{...payload,channel:'walk-in',patientId:p3});
  await db.collection('appointments').updateOne({appointmentId:walk.appointmentId},{$set:{pendingExpiresAt:new Date(0)}});
  assert.equal((await expect(200,'admin','/appointments/expire','POST',{})).count,1);
  assert.equal((await expect(200,'admin','/appointments/expire','POST',{})).count,0);
  {
    failCollection='appointmentNotifications';
    await expect(503,'p1','/appointments','POST',payload);
    assert.equal((await db.collection('availabilitySlots').findOne({slotId:slot.slotId})).activeAppointmentId,null);
    assert.equal((await db.collection('appointments').find({slotId:slot.slotId,active:true}).toArray()).length,0);
    failCollection=null;
  }
  const held=await expect(201,'p1','/appointments','POST',payload);
  {
    failCollection='audit';
    await expect(503,'admin','/appointments/'+held.appointmentId+'/decision','PATCH',{decision:'rejected'});
    assert.equal((await db.collection('appointments').findOne({appointmentId:held.appointmentId})).status,'pending');
    assert.equal((await db.collection('availabilitySlots').findOne({slotId:slot.slotId})).activeAppointmentId,held.appointmentId);
    assert.equal((await db.collection('appointmentNotifications').find({appointmentId:held.appointmentId,type:'rejected'}).toArray()).length,0);
    failCollection=null;
  }
  await db.collection('appointments').updateOne({appointmentId:held.appointmentId},{$set:{pendingExpiresAt:new Date(0)}});
  const reclaimed=await expect(201,'p2','/appointments','POST',payload);
  assert.equal((await db.collection('appointments').findOne({appointmentId:held.appointmentId})).status,'expired');
  await expect(200,'p2','/appointments/'+reclaimed.appointmentId+'/cancel','POST',{});

  // Independent doctors, same patient and same instant: patient index is the decisive guard.
  const d2=await expect(201,'admin','/doctors','POST',{fullName:'Second fictional doctor',specialty:'General'});
  const simultaneous=await expect(201,'admin','/doctors/'+d2.doctorId+'/slots','POST',{startAt:new Date(base).toISOString()});
  const race2=await Promise.all([req('p1','/appointments','POST',payload),req('p1','/appointments','POST',{doctorId:d2.doctorId,slotId:simultaneous.slotId,channel:'online'})]);
  assert.deepEqual(race2.map(r=>r.status).sort(),[201,409]);
  const active=await db.collection('appointments').find({patientId:p1,active:true}).toArray();
  assert.equal(active.length,1);
  const winnerSlot=await db.collection('availabilitySlots').findOne({slotId:active[0].slotId});
  const loserSlot=await db.collection('availabilitySlots').findOne({slotId:active[0].slotId===slot.slotId?simultaneous.slotId:slot.slotId});
  assert.equal(winnerSlot.activeAppointmentId,active[0].appointmentId);
  assert.equal(loserSlot.activeAppointmentId,null);
  // Cancellation and approval racing may both succeed in valid serial order, but final
  // state must be cancelled and the reservation must always be released exactly once.
  const path='/appointments/'+active[0].appointmentId;
  const decisions=await Promise.all([req('admin',path+'/decision','PATCH',{decision:'approved'}),req('p1',path+'/cancel','POST',{})]);
  assert.equal(decisions[1].status,200);
  assert.ok([200,409].includes(decisions[0].status));
  assert.equal((await db.collection('appointments').findOne({appointmentId:active[0].appointmentId})).status,'cancelled');
  assert.equal((await db.collection('availabilitySlots').findOne({slotId:winnerSlot.slotId})).activeAppointmentId,null);
}

test('Sprint 2 HTTP workflows and transaction-contract simulation', async t => {
  const {db,transact}=memoryDb(); await scenario(t,db,transact);
});

const uri = process.env.HWMS_TEST_MONGO_URI;
test('Sprint 2 actual MongoDB replica-set concurrency and workflows', {skip:!uri}, async t => {
  // Only an explicitly configured local replica set is allowed. Never use application/Atlas URI.
  assert.match(uri,/^mongodb:\/\/(?:127\.0\.0\.1|localhost):\d+\/(?:\?[^\s]*)?$/);
  const client=new MongoClient(uri,{serverSelectionTimeoutMS:5000});
  await client.connect();
  const db=client.db('hwms_test_'+randomUUID().replaceAll('-',''));
  t.after(async()=>{await db.dropDatabase();await client.close();});
  await scenario(t,db,fn=>client.withSession(session=>session.withTransaction(()=>fn(session))));
});

test('Sprint 2 full store authentication, registration, booking and status history', {skip:!uri}, async t => {
  assert.match(uri,/^mongodb:\/\/(?:127\.0\.0\.1|localhost):\d+\/(?:\?[^\s]*)?$/);
  const {createStore}=require('../server/store.cjs');
  const {hashPassword}=require('../server/security.cjs');
  const client=new MongoClient(uri,{serverSelectionTimeoutMS:5000});
  await client.connect();
  const db=client.db('hwms_test_'+randomUUID().replaceAll('-',''));
  let server;
  t.after(async()=>{
    if(server) { server.closeAllConnections(); await new Promise(resolve=>server.close(resolve)); }
    await db.dropDatabase(); await client.close();
  });
  const store=createStore(client,db); await store.init();
  const password='Isolated fixture '+randomUUID();
  const hash=await hashPassword(password);
  await db.collection('accounts').insertMany(['admin','reception'].map(role=>({_id:randomUUID(),email:role+'@example.test',role,active:true,passwordHash:hash})));
  server=createApp(store,{secure:false}).listen(0,'127.0.0.1');await once(server,'listening');
  const cookies={};
  const request=async (role,path,method='GET',body,expected=200)=>{
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api'+path,{method,headers:{
      ...(cookies[role]?{cookie:cookies[role]}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{})
    },body:body===undefined?undefined:JSON.stringify(body)});
    const data=response.status===204?null:await response.json();
    assert.equal(response.status,expected,JSON.stringify(data));
    const cookie=response.headers.get('set-cookie');if(cookie)cookies[role]=cookie.split(';')[0];
    return data;
  };
  for(const role of ['admin','reception']) await request(role,'/session','POST',{email:role+'@example.test',password});
  await request('patient','/signup','POST',{fullName:'CI Patient',phone:'0911000001',birthDate:'2000-01-01',email:'patient@example.test',password},201);
  await request('patient','/session','POST',{email:'patient@example.test',password});
  const own=await request('patient','/me/patient');
  assert.equal(own.fullName,'CI Patient');
  const assisted=await request('reception','/patients','POST',{fullName:'CI Assisted',phone:'0911000002',birthDate:'2001-02-03'},201);
  const found=await request('reception','/patients?q='+assisted.patientId);
  assert.equal(found[0].patientId,assisted.patientId);
  const doctor=await request('admin','/doctors','POST',{fullName:'CI Doctor',specialty:'General'},201);
  const start=Math.ceil((Date.now()+86400000)/1800000)*1800000;
  const path='/doctors/'+doctor.doctorId+'/slots';
  const slot=await request('admin',path,'POST',{startAt:new Date(start).toISOString()},201);
  const next=await request('admin',path,'POST',{startAt:new Date(start+1800000).toISOString()},201);
  const directory=await request('patient','/doctors');
  assert.equal(directory.items[0].doctorId,doctor.doctorId);
  const booked=await request('patient','/appointments','POST',{doctorId:doctor.doctorId,slotId:slot.slotId,channel:'online'},201);
  const phone=await request('reception','/appointments','POST',{doctorId:doctor.doctorId,slotId:next.slotId,channel:'phone',patientId:assisted.patientId},201);
  await request('reception','/appointments/'+booked.appointmentId+'/decision','PATCH',{decision:'approved'},403);
  await request('admin','/appointments/'+booked.appointmentId+'/decision','PATCH',{decision:'approved'});
  await request('admin','/appointments/'+phone.appointmentId+'/decision','PATCH',{decision:'rejected'});
  const history=await request('patient','/me/appointments');
  assert.equal(history.items.length,1);assert.equal(history.items[0].status,'approved');
  assert.equal(history.items[0].patientId,own.patientId);
  assert.equal((await request('patient','/me/appointment-notifications')).items.length,2);
  assert.equal((await request('reception','/patients/'+assisted.patientId+'/appointments')).items[0].status,'rejected');
  await request('patient','/appointments/'+booked.appointmentId+'/cancel','POST',{});
  await request('patient','/staff/overview','GET',undefined,403);
  await request('reception','/admin/users','GET',undefined,403);
  await request('reception','/patients/demo-seed','POST',{},403);
  await request('patient','/appointments/demo-seed','POST',{},403);
  assert.equal((await request('admin','/patients/demo-seed','POST',{})).patients,24);
  assert.equal((await request('admin','/patients/demo-seed','POST',{})).patients,0);
  assert.ok((await request('reception','/patients?q=Ab')).length>=3);
  assert.equal((await request('reception','/patients?q=bel')).length,0);
  assert.equal((await request('admin','/doctors/demo-seed','POST',{})).doctors,12);
  assert.equal((await request('admin','/appointments/demo-seed','POST',{})).appointments,6);
  assert.equal((await request('admin','/appointments/demo-seed','POST',{})).appointments,0);
  const overview=await request('admin','/staff/overview');
  assert.equal(overview.patientCount,26);
  assert.equal(overview.doctorCount,13);
  assert.equal(overview.days.length,7);
  assert.ok(overview.status.some(s=>s._id==='approved'&&s.count===2));
  assert.equal((await request('reception','/staff/overview')).status,undefined);
  const users=await request('admin','/admin/users?q=adm');
  assert.equal(users.length,1);assert.equal(users[0].passwordHash,undefined);
  assert.ok((await request('admin','/audit')).some(e=>e.actorRole==='admin'&&e.actorName==='admin@example.test'));
  await request('patient','/logout','POST',{},204);
  await request('patient','/me/appointments','GET',undefined,401);
});


test('fictional doctor seed is deterministic, diverse and future-only', () => {
  const { demoRecords } = require('../server/demo-doctors.cjs');
  const now = new Date('2026-12-21T05:00:00Z');
  const a = demoRecords(now), b = demoRecords(now);
  assert.deepEqual(a,b);
  assert.equal(a.doctors.length,12);
  assert.equal(new Set(a.doctors.map(d=>d.specialty)).size,8);
  assert.equal(a.slots.length,252);
  assert.equal(new Set(a.slots.map(s=>s.slotId)).size,252);
  assert.ok(a.doctors.every(d=>d.demo && !d.accountId && /^D-[a-f0-9-]{36}$/.test(d.doctorId)));
  assert.ok(a.slots.every(s=>s.startAt>now && +s.endAt-+s.startAt===1800000 && s.published && s.activeAppointmentId===null));
});

test('demo patients have stable distinct identifiers and synthetic contact data',()=>{
 const {demoPatients}=require('../server/demo-patients.cjs');
 const now=new Date('2026-12-21T00:00:00Z');
 const records=demoPatients(now);
 assert.equal(records.length,24);
 assert.equal(new Set(records.map(p=>p.patientId)).size,24);
 assert.equal(new Set(records.map(p=>p.identityKey)).size,24);
 assert.deepEqual(records,demoPatients(now));
 assert.ok(records.every(p=>p.demo && /^000/.test(p.phone) && !p.accountId));
});
