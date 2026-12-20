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
  // Vercel may expose the rewrite destination as req.url. Reconstruct only
  // the internal API path, retaining the caller's original query parameters.
  const url = new URL(request.url, 'http://localhost');
  const paths = url.searchParams.getAll('__hwms_path');
  url.searchParams.delete('__hwms_path');
  if (url.pathname === '/api/handler' || url.pathname === '/api/handler.js') {
    if (paths.length !== 1 || !/^[A-Za-z0-9-]+(?:\/[A-Za-z0-9-]+)*$/.test(paths[0])) {
      return response.status(404).json({ error: 'Endpoint was not found.' });
    }
    url.pathname = '/api/' + paths[0];
  }
  request.url = url.pathname + url.search;
  app(request, response);
};
