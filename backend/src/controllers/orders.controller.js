import { z } from 'zod';
import * as ordersService from '../services/orders.service.js';

const uuidSchema = z.string().uuid();

function handleError(res, err) {
  console.error(err);
  return res.status(err.statusCode || 500).json({
    error: err.statusCode ? err.message : 'Unable to complete order request',
  });
}

export async function createOrder(req, res) {
  const headerKey = req.headers['idempotency-key'];
  const idempotencyKey = typeof headerKey === 'string'
    ? headerKey
    : typeof req.body?.idempotency_key === 'string'
      ? req.body.idempotency_key
      : null;
  if (!idempotencyKey?.trim()) {
    return res.status(400).json({ error: 'idempotency_key is required' });
  }
  try {
    const result = await ordersService.createOrder(req.user.id, idempotencyKey.trim());
    return res.status(result.created ? 201 : 200).json({ order: result.order });
  } catch (err) {
    return handleError(res, err);
  }
}

export async function getMyOrders(req, res) {
  const parsed = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    offset: z.coerce.number().int().min(0).default(0),
  }).safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid pagination', details: parsed.error.issues });
  }
  try {
    return res.json(await ordersService.getMyOrders(req.user.id, parsed.data));
  } catch (err) {
    return handleError(res, err);
  }
}

export async function getArtisanOrders(req, res) {
  try {
    return res.json(await ordersService.getArtisanOrders(req.user));
  } catch (err) {
    return handleError(res, err);
  }
}

export async function getOrderById(req, res) {
  if (!uuidSchema.safeParse(req.params.id).success) {
    return res.status(400).json({ error: 'Order id must be a valid UUID' });
  }
  try {
    return res.json({ order: await ordersService.getOrderById(req.user, req.params.id) });
  } catch (err) {
    return handleError(res, err);
  }
}

export async function verifyPayment(req, res) {
  const parsed = z.object({
    order_id: uuidSchema,
    gateway: z.string().trim().min(1).max(100),
    gateway_payment_id: z.string().trim().min(1).max(255),
    outcome: z.enum(['succeeded', 'failed']).optional().default('succeeded'),
  }).safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid payment request', details: parsed.error.issues });
  }
  try {
    const payment = await ordersService.verifyPayment(req.user.id, parsed.data);
    return res.status(201).json({ payment });
  } catch (err) {
    return handleError(res, err);
  }
}
