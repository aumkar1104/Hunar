import { prisma } from '../db/prisma.js';
import { AppError } from '../utils/appError.js';
import { logAudit } from '../utils/audit.js';

function inr(value) {
  return value == null ? null : Number(value);
}

async function findOwnedCart(buyerId) {
  return prisma.carts.findUnique({
    where: { buyer_id: buyerId },
    include: { cart_items: true },
  });
}

export async function getCart(buyerId) {
  const cart = await prisma.carts.findUnique({
    where: { buyer_id: buyerId },
    include: {
      cart_items: {
        include: {
          products: {
            select: {
              id: true,
              title: true,
              price_inr: true,
              status: true,
              product_images: {
                select: { public_url: true, blurhash: true },
                orderBy: { display_order: 'asc' },
                take: 1,
              },
            },
          },
        },
      },
    },
  });

  if (!cart) return { items: [], subtotal_inr: 0 };

  const items = cart.cart_items.map((item) => {
    const quantity = item.quantity ?? 0;
    const price = inr(item.products?.price_inr) ?? 0;
    return {
      id: item.id,
      product_id: item.product_id,
      quantity,
      product: item.products
        ? {
            id: item.products.id,
            title: item.products.title,
            price_inr: price,
            status: item.products.status,
            primary_image: item.products.product_images?.[0]?.public_url ?? null,
            primary_image_blurhash: item.products.product_images?.[0]?.blurhash ?? null,
          }
        : null,
      line_total_inr: quantity * price,
    };
  });

  return {
    id: cart.id,
    items,
    subtotal_inr: items.reduce((sum, item) => sum + item.line_total_inr, 0),
  };
}

export async function addCartItem(buyerId, { product_id: productId, quantity }) {
  const product = await prisma.products.findUnique({
    where: { id: productId },
    select: { id: true, status: true },
  });
  if (!product) throw new AppError('Product not found', 404);
  if (product.status !== 'published') throw new AppError('Product is not published', 400);

  let cart = await prisma.carts.findUnique({
    where: { buyer_id: buyerId },
  });
  if (!cart) {
    cart = await prisma.carts.create({
      data: { buyer_id: buyerId, updated_at: new Date() },
    });
  } else {
    cart = await prisma.carts.update({
      where: { id: cart.id },
      data: { updated_at: new Date() },
    });
  }

  const existing = await prisma.cart_items.findFirst({
    where: { cart_id: cart.id, product_id: productId },
  });
  const item = existing
    ? await prisma.cart_items.update({
        where: { id: existing.id },
        data: { quantity: (existing.quantity ?? 0) + quantity },
      })
    : await prisma.cart_items.create({
        data: { cart_id: cart.id, product_id: productId, quantity },
      });

  await logAudit({
    actorId: buyerId,
    action: existing ? 'CART_ITEM_QUANTITY_UPDATED' : 'CART_ITEM_ADDED',
    targetType: 'cart_item',
    targetId: item.id,
    metadata: { cart_id: cart.id, product_id: productId, quantity },
  });
  return item;
}

export async function updateCartItem(buyerId, itemId, quantity) {
  const cart = await findOwnedCart(buyerId);
  if (!cart) throw new AppError('Cart not found', 404);

  const item = await prisma.cart_items.findFirst({
    where: { id: itemId, cart_id: cart.id },
  });
  if (!item) throw new AppError('Cart item not found', 404);

  if (quantity <= 0) {
    await prisma.cart_items.delete({ where: { id: itemId } });
    await logAudit({
      actorId: buyerId,
      action: 'CART_ITEM_REMOVED',
      targetType: 'cart_item',
      targetId: itemId,
      metadata: { cart_id: cart.id, reason: 'quantity_removed' },
    });
    return { deleted: true };
  }

  const updated = await prisma.cart_items.update({
    where: { id: itemId },
    data: { quantity },
  });
  await logAudit({
    actorId: buyerId,
    action: 'CART_ITEM_QUANTITY_UPDATED',
    targetType: 'cart_item',
    targetId: itemId,
    metadata: { cart_id: cart.id, quantity },
  });
  return { deleted: false, item: updated };
}

export async function removeCartItem(buyerId, itemId) {
  const cart = await findOwnedCart(buyerId);
  if (!cart) throw new AppError('Cart not found', 404);
  const item = await prisma.cart_items.findFirst({
    where: { id: itemId, cart_id: cart.id },
  });
  if (!item) throw new AppError('Cart item not found', 404);
  await prisma.cart_items.delete({ where: { id: itemId } });
  await logAudit({
    actorId: buyerId,
    action: 'CART_ITEM_REMOVED',
    targetType: 'cart_item',
    targetId: itemId,
    metadata: { cart_id: cart.id },
  });
}

export async function clearCart(buyerId) {
  const cart = await findOwnedCart(buyerId);
  if (!cart) return;
  await prisma.cart_items.deleteMany({ where: { cart_id: cart.id } });
  await logAudit({
    actorId: buyerId,
    action: 'CART_CLEARED',
    targetType: 'cart',
    targetId: cart.id,
  });
}
