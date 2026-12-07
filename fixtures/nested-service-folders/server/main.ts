import express from 'express';
import { now } from './shared/clock';

/**
 * The server's own application. Its folder also holds the applications in
 * `apps/`, each a service of its own in the configuration.
 */
const app = express();

app.get('/health', (_req, res) => {
  res.json({ ok: true, at: now() });
});

app.listen(3000);
