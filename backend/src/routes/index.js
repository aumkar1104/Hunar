import express from 'express';
import authRoutes from './auth.js';
import consentRoutes from './consents.js';
import cartRoutes from './cart.js';
import orderRoutes from './orders.js';

const router = express.Router();

router.use('/auth', authRoutes);
router.use('/consents', consentRoutes);
router.use('/cart', cartRoutes);
router.use('/', orderRoutes);

// Teammates mount their modules below:
// router.use('/', catalogRoutes);       // Module 2
// router.use('/artisans', artisanRoutes); // Module 2
// router.use('/products', productRoutes); // Module 3
// router.use('/cart', cartRoutes);        // Module 4
// router.use('/orders', orderRoutes);     // Module 4

export default router;