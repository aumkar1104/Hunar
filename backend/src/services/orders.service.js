import { prisma } from '../db/prisma.js';
import { AppError } from '../utils/appError.js';
import { logAudit } from '../utils/audit.js';
import { verifyTestPayment } from './paymentMock.js';

function inr(value) {
  return value == null ? null : Number(value);
}

const orderSelect = {
  id: true,
  buyer_id: true,
  total_inr: true,
  status: true,
  idempotency_key: true,
  created_at: true,
  order_items: {
    include: {
      products: {
        select: {
          id: true,
          title: true,
          product_images: {
            select: { public_url: true, blurhash: true },
            orderBy: { display_order: 'asc' },
            take: 1,
          },
        },
      },
    },
  },
  payments: {
    orderBy: { created_at: 'desc' },
  },
};

function serializeOrder(order) {
  if (!order) return order;
  return {
    ...order,
    total_inr: inr(order.total_inr),
    order_items: order.order_items?.map((item) => ({
      ...item,
      unit_price_inr: inr(item.unit_price_inr),
      product: item.products
        ? {
            id: item.products.id,
            title: item.products.title,
            primary_image: item.products.product_images?.[0]?.public_url ?? null,
          }
        : null,
      products: undefined,
    })),
    payments: order.payments?.map((payment) => ({
      ...payment,
      amount_inr: inr(payment.amount_inr),
    })),
  };
}

export async function createOrder(buyerId, idempotencyKey) {
  const result = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(
        hashtext(${`${buyerId}:${idempotencyKey}`})
      )
    `;

    const existing = await tx.orders.findFirst({
      where: { buyer_id: buyerId, idempotency_key: idempotencyKey },
      select: orderSelect,
    });
    if (existing) return { existing: true, order: existing };

    const cart = await tx.carts.findUnique({
      where: { buyer_id: buyerId },
      include: {
        cart_items: {
          include: {
            products: {
              select: {
                id: true,
                artisan_id: true,
                status: true,
                price_inr: true,
              },
            },
          },
        },
      },
    });
    if (!cart || !cart.cart_items.length) {
      throw new AppError('Cart is empty', 400);
    }

    for (const item of cart.cart_items) {
      if (!item.products) throw new AppError('A cart product no longer exists', 400);
      if (item.products.status !== 'published') {
        throw new AppError(`Product ${item.products.id} is not published`, 400);
      }
      if (item.products.price_inr == null) {
        throw new AppError(`Product ${item.products.id} has no price`, 400);
      }
      if (!item.quantity || item.quantity < 1) {
        throw new AppError('Cart item quantity must be at least 1', 400);
      }
    }

    const total = cart.cart_items.reduce(
      (sum, item) => sum + Number(item.products.price_inr) * item.quantity,
      0,
    );

    const order = await tx.orders.create({
      data: {
        buyer_id: buyerId,
        total_inr: total.toFixed(2),
        status: 'pending_payment',
        idempotency_key: idempotencyKey,
      },
    });

    await tx.order_items.createMany({
      data: cart.cart_items.map((item) => ({
        order_id: order.id,
        product_id: item.product_id,
        artisan_id: item.products.artisan_id,
        quantity: item.quantity,
        unit_price_inr: item.products.price_inr,
      })),
    });

    await tx.cart_items.deleteMany({ where: { cart_id: cart.id } });
    await tx.audit_log.create({
      data: {
        actor_id: buyerId,
        action: 'ORDER_CREATED',
        target_type: 'order',
        target_id: order.id,
        metadata: { idempotency_key: idempotencyKey, total_inr: total.toFixed(2) },
      },
    });
    return { existing: false, order };
  });

  if (result.existing) {
    return { created: false, order: serializeOrder(result.order) };
  }

  await logAudit({
    actorId: buyerId,
    action: 'CHECKOUT_COMPLETED',
    targetType: 'order',
    targetId: result.order.id,
  });

  const order = await prisma.orders.findUnique({
    where: { id: result.order.id },
    select: orderSelect,
  });
  return { created: true, order: serializeOrder(order) };
}

export async function getMyOrders(buyerId, { limit, offset }) {
  const orders = await prisma.orders.findMany({
    where: { buyer_id: buyerId },
    select: {
      ...orderSelect,
      payments: {
        select: {
          id: true,
          status: true,
          amount_inr: true,
          is_test_mode: true,
          gateway: true,
          gateway_payment_id: true,
          created_at: true,
        },
        orderBy: { created_at: 'desc' },
        take: 1,
      },
    },
    orderBy: { created_at: 'desc' },
    skip: offset,
    take: limit,
  });
  return {
    orders: orders.map(serializeOrder),
    limit,
    offset,
  };
}

export async function getArtisanOrders(user) {
  if (user.role === 'admin') {
    const allItems = await prisma.order_items.findMany({
      include: {
        orders: { select: { id: true, status: true, created_at: true } },
        products: { select: { id: true, title: true } },
      },
    });
    return { order_items: allItems };
  }

  const profile = await prisma.artisan_profiles.findUnique({
    where: { user_id: user.id },
    select: { id: true },
  });
  if (!profile) return { order_items: [] };

  const items = await prisma.order_items.findMany({
    where: { artisan_id: profile.id },
    include: {
      orders: { select: { id: true, status: true, created_at: true } },
      products: { select: { id: true, title: true } },
    },
  });
  return { order_items: items };
}

export async function getOrderById(user, orderId) {
  const order = await prisma.orders.findUnique({
    where: { id: orderId },
    select: orderSelect,
  });
  if (!order) throw new AppError('Order not found', 404);

  const buyerAllowed = order.buyer_id === user.id;
  const adminAllowed = user.role === 'admin';
  let artisanAllowed = false;
  if (user.role === 'artisan') {
    const profile = await prisma.artisan_profiles.findUnique({
      where: { user_id: user.id },
      select: { id: true },
    });
    artisanAllowed = Boolean(
      profile && order.order_items.some((item) => item.artisan_id === profile.id),
    );
  }
  if (!buyerAllowed && !artisanAllowed && !adminAllowed) {
    throw new AppError('Forbidden: you cannot view this order', 403);
  }
  return serializeOrder(order);
}

export async function verifyPayment(buyerId, {
  order_id: orderId,
  gateway,
  gateway_payment_id: gatewayPaymentId,
  outcome,
}) {
  const paymentAdapter = verifyTestPayment({ outcome, gatewayPaymentId });

  const result = await prisma.$transaction(async (tx) => {
    const order = await tx.orders.findUnique({
      where: { id: orderId },
      select: { id: true, buyer_id: true, total_inr: true, status: true },
    });
    if (!order) throw new AppError('Order not found', 404);
    if (order.buyer_id !== buyerId) {
      throw new AppError('Forbidden: this order does not belong to you', 403);
    }
    if (order.status !== 'pending_payment') {
      throw new AppError('Order is not awaiting payment', 400);
    }

    const payment = await tx.payments.create({
      data: {
        order_id: order.id,
        gateway,
        gateway_payment_id: gatewayPaymentId,
        amount_inr: order.total_inr,
        status: paymentAdapter.status,
        is_test_mode: true,
        raw_payload: {
          ...paymentAdapter.raw_payload,
          buyer_id: buyerId,
          order_id: order.id,
        },
      },
    });

    await tx.orders.update({
      where: { id: order.id },
      data: { status: outcome === 'succeeded' ? 'paid' : 'payment_failed' },
    });
    await tx.audit_log.create({
      data: {
        actor_id: buyerId,
        action: 'TEST_PAYMENT_RESULT',
        target_type: 'payment',
        target_id: payment.id,
        metadata: {
          order_id: order.id,
          outcome,
          status: paymentAdapter.status,
          is_test_mode: true,
        },
      },
    });
    return payment;
  });

  await logAudit({
    actorId: buyerId,
    action: 'TEST_PAYMENT_VERIFIED',
    targetType: 'payment',
    targetId: result.id,
    metadata: { order_id: orderId, outcome, is_test_mode: true },
  });

  return {
    ...result,
    amount_inr: inr(result.amount_inr),
  };
}
