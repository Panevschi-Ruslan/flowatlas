import express from 'express';
import { ordersRouter } from './routes/orders.mjs';
import { healthRouter } from './routes/health.js';

// An ES module written in TypeScript: `./routes/orders.mjs` is `orders.mts`,
// `./routes/health.js` is `health.ts`.
const app = express();
app.use(express.json());
app.use('/orders', ordersRouter);
app.use('/health', healthRouter);

app.listen(4600);
