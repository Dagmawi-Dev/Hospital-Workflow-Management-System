const { MongoClient } = require('mongodb');
const { createStore } = require('../server/store.cjs');
const { createApp } = require('../server/app.cjs');

let application;

async function connect() {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('Missing database configuration');
  const database = process.env.VERCEL_ENV === 'production' ? 'hwms' : 'hwms_preview';
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  try {
    const store = createStore(client, client.db(database));
    await store.init();
    return createApp(store);
  } catch (error) {
    await client.close();
    throw error;
  }
}

module.exports = async (request, response) => {
  application ??= connect().catch(error => {
    application = undefined;
    throw error;
  });
  let app;
  try {
    app = await application;
  } catch (error) {
    console.error('HWMS initialization failed', {
      category: error?.name ?? 'Error',
      code: typeof error?.code === 'number' ? error.code : undefined,
      hasDatabaseConfig: Boolean(process.env.MONGODB_URI),
      environment: process.env.VERCEL_ENV === 'production' ? 'production' : 'preview',
    });
    response.setHeader('Cache-Control', 'no-store');
    return response.status(503).json({ error: 'The service is unavailable. Try again.' });
  }
  app(request, response);
};
