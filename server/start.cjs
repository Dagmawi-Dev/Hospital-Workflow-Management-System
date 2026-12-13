const { MongoClient } = require('mongodb');
const { createStore } = require('./store.cjs');
const { createApp } = require('./app.cjs');

async function start() {
  if (!process.env.MONGODB_URI) throw new Error('Missing MONGODB_URI');
  const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  try {
    const store = createStore(client, client.db(process.env.MONGODB_DB ?? 'hwms_preview'));
    await store.init();
    const secure = process.env.NODE_ENV !== 'development';
    const app = createApp(store, { secure });
    const port = Number(process.env.PORT ?? 3000);
    app.listen(port, '127.0.0.1', () => console.log(`HWMS API listening on port ${port}`));
  } catch (error) {
    await client.close();
    throw error;
  }
}

start().catch(error => {
  console.error('Could not start HWMS API:', error.name);
  process.exitCode = 1;
});
