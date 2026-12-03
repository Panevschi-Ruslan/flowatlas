import express from 'express';
import { recentOrders, orderNow } from './orders-client.cjs';
import './notify.cjs';

// A CommonJS server written in TypeScript.
const app = express();

app.get('/shelf', async (_req, res) => {
  res.json({ orders: await recentOrders() });
});

app.post('/checkout', async (req, res) => {
  res.json(await orderNow(req.body));
});

app.listen(4700);
