import express from 'express';
import {
  addCartItem,
  clearCart,
  getCart,
  removeCartItem,
  updateCartItem,
} from '../controllers/cart.controller.js';
import { requireAuth } from '../middleware/auth.js';

const router = express.Router();

router.get('/', requireAuth, getCart);
router.post('/items', requireAuth, addCartItem);
router.patch('/items/:itemId', requireAuth, updateCartItem);
router.delete('/items/:itemId', requireAuth, removeCartItem);
router.delete('/', requireAuth, clearCart);

export default router;
