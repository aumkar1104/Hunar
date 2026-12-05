import express from 'express';
import {
  createOrder,
  getArtisanOrders,
  getOrderById,
  getMyOrders,
  verifyPayment,
} from '../controllers/orders.controller.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = express.Router();

router.post('/orders', requireAuth, createOrder);
router.get('/orders', requireAuth, getMyOrders);
router.get('/orders/artisan', requireAuth, requireRole('artisan', 'admin'), getArtisanOrders);
router.get('/orders/:id', requireAuth, getOrderById);
router.post('/payments/verify', requireAuth, verifyPayment);

export default router;
