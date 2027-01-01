import express from 'express';
import { healthOf, itemsOf, searchOf } from './catalog.client';
import { modelsOf, scoreOf } from './scores';

const app = express();

app.get('/items', async (_req, res) => res.json(await itemsOf()));
app.get('/search', async (_req, res) => res.json(await searchOf()));
app.get('/ready', async (_req, res) => res.json(await healthOf()));
app.get('/scores/:sku', async (req, res) => res.json(await scoreOf([], req.params.sku)));
app.get('/health', (_req, res) => res.json({ ok: true }));
app.post('/models', async (req, res) => res.json(await modelsOf(req.body.address)));

app.listen(3000);
