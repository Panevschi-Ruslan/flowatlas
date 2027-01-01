import { Router } from 'express';
import { itemOf } from './catalog.client';

export const ordersRouter = Router();

// Asked for by `catalog` alone, which is Python.
ordersRouter.get('/:id/lines', (req, res) => res.json([{ sku: 'a', qty: 1, order: req.params.id }]));

ordersRouter.post('/', async (req, res) => {
  const item = await itemOf(req.body.sku);
  res.status(201).json({ id: 1, item });
});

ordersRouter.get('/', (req, res) => res.json([]));

ordersRouter.delete('/:id', (req, res) => res.status(204).end());
