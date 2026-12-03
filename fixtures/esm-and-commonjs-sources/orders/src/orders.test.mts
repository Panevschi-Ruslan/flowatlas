import express from 'express';

// A test, by its name: never read, whatever its extension.
const app = express();

app.get('/only-in-a-test', (_req, res) => {
  res.json({});
});
