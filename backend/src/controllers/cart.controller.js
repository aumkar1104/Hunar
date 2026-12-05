import { z } from 'zod';
import * as cartService from '../services/cart.service.js';

const uuidSchema = z.string().uuid();

function handleError(res, err) {
  console.error(err);
  return res.status(err.statusCode || 500).json({
    error: err.statusCode ? err.message : 'Unable to complete cart request',
  });
}

export async function getCart(req, res) {
  try {
    return res.json(await cartService.getCart(req.user.id));
  } catch (err) {
    return handleError(res, err);
  }
}

export async function addCartItem(req, res) {
  const parsed = z.object({
    product_id: uuidSchema,
    quantity: z.coerce.number().int().min(1),
  }).safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid cart item', details: parsed.error.issues });
  }
  try {
    const item = await cartService.addCartItem(req.user.id, parsed.data);
    return res.status(201).json({ item });
  } catch (err) {
    return handleError(res, err);
  }
}

export async function updateCartItem(req, res) {
  if (!uuidSchema.safeParse(req.params.itemId).success) {
    return res.status(400).json({ error: 'itemId must be a valid UUID' });
  }
  const parsed = z.object({ quantity: z.coerce.number().int() }).safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'quantity must be an integer', details: parsed.error.issues });
  }
  try {
    const result = await cartService.updateCartItem(
      req.user.id,
      req.params.itemId,
      parsed.data.quantity,
    );
    if (result.deleted) return res.json({ deleted: true });
    return res.json({ item: result.item });
  } catch (err) {
    return handleError(res, err);
  }
}

export async function removeCartItem(req, res) {
  if (!uuidSchema.safeParse(req.params.itemId).success) {
    return res.status(400).json({ error: 'itemId must be a valid UUID' });
  }
  try {
    await cartService.removeCartItem(req.user.id, req.params.itemId);
    return res.json({ deleted: true });
  } catch (err) {
    return handleError(res, err);
  }
}

export async function clearCart(req, res) {
  try {
    await cartService.clearCart(req.user.id);
    return res.json({ cleared: true });
  } catch (err) {
    return handleError(res, err);
  }
}
