import express from 'express';

const app = express();

app.post('/predict', (req, res) => res.json({ score: 1, sku: req.body.sku }));
app.get('/models', (_req, res) => res.json([]));
app.get('/health', (_req, res) => res.json({ ok: true }));

app.listen(4000);
