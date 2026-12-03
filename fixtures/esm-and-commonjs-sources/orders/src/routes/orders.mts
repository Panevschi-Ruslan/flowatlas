import { Router } from 'express';
import type { Order } from '../types.mjs';
import { listOrders, placeOrder } from '../store.cjs';

export const ordersRouter = Router();

ordersRouter.get('/', async (_req, res) => {
  res.json(await listOrders());
});

ordersRouter.post('/', async (req, res) => {
  const order: Order = req.body;
  res.status(201).json(await placeOrder(order));
});
