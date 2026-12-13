const { randomUUID } = require('node:crypto');
const { MongoClient } = require('mongodb');
const { createStore } = require('./store.cjs');
const { credentials, hashPassword } = require('./security.cjs');

async function seedDemo() {
  const { MONGODB_URI: uri, MONGODB_DB: database, DEMO_RECEPTION_PASSWORD, DEMO_ADMIN_PASSWORD } = process.env;
  if (!uri || !database || !/^hwms(?:_preview|_dev)?$/.test(database)) {
    throw new Error('Set MONGODB_URI and an approved HWMS database name.');
  }
  const roleConfigs = [
    ['reception', 'reception@example.test', DEMO_RECEPTION_PASSWORD],
    ['admin', 'admin@example.test', DEMO_ADMIN_PASSWORD],
  ];
  const entries = await Promise.all(roleConfigs.map(async ([role, email, password]) => {
    credentials({ email, password }, true);
    return { _id: randomUUID(), role, email, passwordHash: await hashPassword(password), active: true, createdAt: new Date() };
  }));
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    const db = client.db(database);
    await createStore(client, db).init();
    const results = await client.withSession(session => session.withTransaction(async () => {
      const inserted = [];
      for (const entry of entries) {
        const result = await db.collection('accounts').updateOne({ email: entry.email },
          { $setOnInsert: entry }, { upsert: true, session });
        if (result.upsertedCount) {
          await db.collection('audit').insertOne({
            actor: null, action: 'demo-account-provision', target: entry._id, timestamp: new Date(), outcome: 'permitted',
          }, { session });
        }
        inserted.push({ email: entry.email, created: Boolean(result.upsertedCount) });
      }
      return inserted;
    }));
    for (const { email, created } of results) {
      console.log(email, created ? 'created' : 'already exists');
    }
  } finally {
    await client.close();
  }
}

seedDemo().catch(() => {
  console.error('Demo accounts could not be provisioned. Check configuration and database access.');
  process.exitCode = 1;
});
