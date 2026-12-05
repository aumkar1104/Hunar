import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { prisma } from '../src/db/prisma.js';

const baseUrl = (process.env.TEST_API_URL || 'http://127.0.0.1:5000').replace(/\/$/, '');
const runId = randomUUID().slice(0, 8);
const firstOrderKey = `module4-test-order-1-${runId}`;
const failedOrderKey = `module4-test-order-failed-${runId}`;
let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL ${name}: ${err.message}`);
  }
}

async function request(path, { method = 'GET', cookie, body, headers = {} } = {}) {
  const response = await fetch(`${baseUrl}/api/v1${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }
  return { status: response.status, data, response };
}

async function authenticate({ email, fullName, role }) {
  const requestOtp = await request('/auth/otp/request', {
    method: 'POST',
    body: { email },
  });
  assert(requestOtp.status === 200, `OTP request failed for ${email}`);

  const verification = await request('/auth/otp/verify', {
    method: 'POST',
    body: {
      email,
      code: process.env.MOCK_OTP_CODE || '123456',
      full_name: fullName,
      role,
    },
  });
  assert(verification.status === 200, `OTP verification failed for ${email}`);

  const setCookie = verification.response.headers.get('set-cookie');
  assert(setCookie, `No auth cookie returned for ${email}`);
  const cookie = setCookie.split(',')[0].split(';')[0];
  return { cookie, user: verification.data.user };
}

async function findOrCreate(model, where, data) {
  const existing = await model.findFirst({ where });
  return existing || model.create({ data });
}

async function setupTestData() {
  const region = await findOrCreate(
    prisma.regions,
    { name: 'Module 4 Test Region' },
    { name: 'Module 4 Test Region', state: 'Test State', geojson_code: 'TEST-M4' },
  );
  const craft = await findOrCreate(
    prisma.crafts,
    { slug: 'module4-test-craft' },
    {
      name: 'Module 4 Test Craft',
      slug: 'module4-test-craft',
      description: 'Non-destructive automated test craft',
      region_id: region.id,
    },
  );

  const admin = await findOrCreate(
    prisma.users,
    { email: 'module4.admin.test@hunar.test' },
    {
      email: 'module4.admin.test@hunar.test',
      role: 'admin',
      full_name: 'Module 4 Admin',
      is_active: true,
    },
  );
  const artisan = await findOrCreate(
    prisma.users,
    { email: 'module4.artisan.test@hunar.test' },
    {
      email: 'module4.artisan.test@hunar.test',
      role: 'artisan',
      full_name: 'Module 4 Artisan',
      is_active: true,
    },
  );
  const buyerOne = await findOrCreate(
    prisma.users,
    { email: 'module4.buyer1.test@hunar.test' },
    {
      email: 'module4.buyer1.test@hunar.test',
      role: 'buyer',
      full_name: 'Module 4 Buyer One',
      is_active: true,
    },
  );
  const buyerTwo = await findOrCreate(
    prisma.users,
    { email: 'module4.buyer2.test@hunar.test' },
    {
      email: 'module4.buyer2.test@hunar.test',
      role: 'buyer',
      full_name: 'Module 4 Buyer Two',
      is_active: true,
    },
  );
  const artisanProfile = await findOrCreate(
    prisma.artisan_profiles,
    { user_id: artisan.id },
    {
      user_id: artisan.id,
      craft_id: craft.id,
      region_id: region.id,
      display_name: 'Module 4 Artisan',
      slug: 'module4-test-artisan',
      verification_status: 'verified',
      is_featured: false,
    },
  );
  const published = await findOrCreate(
    prisma.products,
    { title: 'Module 4 Published Test Product' },
    {
      artisan_id: artisanProfile.id,
      craft_id: craft.id,
      title: 'Module 4 Published Test Product',
      description: 'Automated commerce test product',
      category: 'Test',
      price_inr: '1750.50',
      status: 'published',
      is_ai_generated: false,
      approved_by_id: admin.id,
      approved_at: new Date(),
    },
  );
  const unpublished = await findOrCreate(
    prisma.products,
    { title: 'Module 4 Unpublished Test Product' },
    {
      artisan_id: artisanProfile.id,
      craft_id: craft.id,
      title: 'Module 4 Unpublished Test Product',
      description: 'Automated commerce unpublished test product',
      category: 'Test',
      price_inr: '999.00',
      status: 'draft',
      is_ai_generated: false,
    },
  );

  return { admin, artisan, buyerOne, buyerTwo, artisanProfile, published, unpublished };
}

function isLocalDatabase() {
  try {
    const hostname = new URL(process.env.DATABASE_URL).hostname;
    return ['localhost', '127.0.0.1', '::1'].includes(hostname);
  } catch {
    return false;
  }
}

async function main() {
  if (process.env.USE_MOCK_OTP !== 'true') {
    console.error('BLOCKED: Set USE_MOCK_OTP=true to run this HTTP test suite.');
    process.exitCode = 1;
    return;
  }

  if (!isLocalDatabase() && process.env.MODULE4_TEST_ALLOW_NONLOCAL_DB !== 'true') {
    console.error(
      'BLOCKED: This suite creates test records. Use a local test database or explicitly set MODULE4_TEST_ALLOW_NONLOCAL_DB=true for a dedicated non-production test database.',
    );
    process.exitCode = 1;
    return;
  }

  let testData;
  try {
    testData = await setupTestData();
  } catch (err) {
    console.error(`BLOCKED: Database setup failed: ${err.message}`);
    process.exitCode = 1;
    return;
  }

  let buyerOneAuth;
  let buyerTwoAuth;
  let artisanAuth;
  try {
    buyerOneAuth = await authenticate({
      email: 'module4.buyer1.test@hunar.test',
      fullName: 'Module 4 Buyer One',
      role: 'buyer',
    });
    buyerTwoAuth = await authenticate({
      email: 'module4.buyer2.test@hunar.test',
      fullName: 'Module 4 Buyer Two',
      role: 'buyer',
    });
    artisanAuth = await authenticate({
      email: 'module4.artisan.test@hunar.test',
      fullName: 'Module 4 Artisan',
      role: 'artisan',
    });
  } catch (err) {
    console.error(`BLOCKED: Authentication failed: ${err.message}`);
    process.exitCode = 1;
    return;
  }

  let cartItemId;
  let successfulOrderId;

  await test('missing authentication is rejected', async () => {
    const result = await request('/cart');
    assert(result.status === 401, `Expected 401, got ${result.status}`);
  });

  await test('buyer starts with an empty cart after clearing test cart', async () => {
    await request('/cart', { method: 'DELETE', cookie: buyerOneAuth.cookie });
    const result = await request('/cart', { cookie: buyerOneAuth.cookie });
    assert(result.status === 200, `Expected 200, got ${result.status}`);
    assert(Array.isArray(result.data.items), 'items must be an array');
    assert(result.data.items.length === 0, 'buyer test cart is not empty');
  });

  await test('invalid product ID is rejected', async () => {
    const result = await request('/cart/items', {
      method: 'POST',
      cookie: buyerOneAuth.cookie,
      body: { product_id: randomUUID(), quantity: 1 },
    });
    assert(result.status === 404, `Expected 404, got ${result.status}`);
  });

  await test('unpublished product is rejected', async () => {
    const result = await request('/cart/items', {
      method: 'POST',
      cookie: buyerOneAuth.cookie,
      body: { product_id: testData.unpublished.id, quantity: 1 },
    });
    assert(result.status === 400, `Expected 400, got ${result.status}`);
  });

  await test('published product can be added and quantity incremented', async () => {
    const first = await request('/cart/items', {
      method: 'POST',
      cookie: buyerOneAuth.cookie,
      body: { product_id: testData.published.id, quantity: 1 },
    });
    assert(first.status === 201, `Add returned ${first.status}`);
    const second = await request('/cart/items', {
      method: 'POST',
      cookie: buyerOneAuth.cookie,
      body: { product_id: testData.published.id, quantity: 2 },
    });
    assert(second.status === 201, `Increment returned ${second.status}`);
    const cart = await request('/cart', { cookie: buyerOneAuth.cookie });
    assert(cart.status === 200, `Cart returned ${cart.status}`);
    assert(cart.data.items.length === 1, 'duplicate cart row was created');
    cartItemId = cart.data.items[0].id;
    assert(cart.data.items[0].quantity === 3, 'quantity was not incremented');
  });

  await test('subtotal is calculated from database price', async () => {
    const cart = await request('/cart', { cookie: buyerOneAuth.cookie });
    assert(cart.status === 200, `Cart returned ${cart.status}`);
    const dbProduct = await prisma.products.findUnique({
      where: { id: testData.published.id },
      select: { price_inr: true },
    });
    const expected = Number(dbProduct.price_inr) * 3;
    assert(Number(cart.data.subtotal_inr) === expected, `subtotal ${cart.data.subtotal_inr} != ${expected}`);
  });

  await test('cart quantity can be updated', async () => {
    const result = await request(`/cart/items/${cartItemId}`, {
      method: 'PATCH',
      cookie: buyerOneAuth.cookie,
      body: { quantity: 4 },
    });
    assert(result.status === 200, `Expected 200, got ${result.status}`);
    const cart = await request('/cart', { cookie: buyerOneAuth.cookie });
    assert(cart.data.items[0].quantity === 4, 'quantity update was not persisted');
  });

  await test('quantity <= 0 deletes the cart item', async () => {
    const result = await request(`/cart/items/${cartItemId}`, {
      method: 'PATCH',
      cookie: buyerOneAuth.cookie,
      body: { quantity: 0 },
    });
    assert(result.status === 200, `Expected 200, got ${result.status}`);
    const cart = await request('/cart', { cookie: buyerOneAuth.cookie });
    assert(cart.data.items.length === 0, 'zero quantity did not delete the item');
  });

  await test('individual cart item can be deleted', async () => {
    await request('/cart/items', {
      method: 'POST',
      cookie: buyerOneAuth.cookie,
      body: { product_id: testData.published.id, quantity: 1 },
    });
    const cartBeforeDelete = await request('/cart', { cookie: buyerOneAuth.cookie });
    cartItemId = cartBeforeDelete.data.items[0].id;
    const result = await request(`/cart/items/${cartItemId}`, {
      method: 'DELETE',
      cookie: buyerOneAuth.cookie,
    });
    assert(result.status === 200, `Expected 200, got ${result.status}`);
    const cart = await request('/cart', { cookie: buyerOneAuth.cookie });
    assert(cart.data.items.length === 0, 'item was not deleted');
  });

  await test('entire cart can be cleared', async () => {
    await request('/cart/items', {
      method: 'POST',
      cookie: buyerOneAuth.cookie,
      body: { product_id: testData.published.id, quantity: 2 },
    });
    const result = await request('/cart', {
      method: 'DELETE',
      cookie: buyerOneAuth.cookie,
    });
    assert(result.status === 200, `Expected 200, got ${result.status}`);
    const cart = await request('/cart', { cookie: buyerOneAuth.cookie });
    assert(cart.data.items.length === 0, 'cart was not cleared');
  });

  await test('buyers cannot see another buyer cart', async () => {
    await request('/cart/items', {
      method: 'POST',
      cookie: buyerOneAuth.cookie,
      body: { product_id: testData.published.id, quantity: 1 },
    });
    const buyerOneCart = await request('/cart', { cookie: buyerOneAuth.cookie });
    const buyerTwoCart = await request('/cart', { cookie: buyerTwoAuth.cookie });
    assert(buyerOneCart.data.items.length === 1, 'buyer one cart setup failed');
    assert(buyerTwoCart.data.items.length === 0, 'buyer two saw buyer one cart');
  });

  let firstCheckout;
  let secondCheckout;
  await test('checkout uses database prices, creates order_items, and clears cart', async () => {
    firstCheckout = await request('/orders', {
      method: 'POST',
      cookie: buyerOneAuth.cookie,
      headers: { 'Idempotency-Key': firstOrderKey },
      body: { idempotency_key: 'ignored-client-key', price_inr: 0.01, quantity: 999 },
    });
    assert(firstCheckout.status === 201, `Checkout returned ${firstCheckout.status}: ${JSON.stringify(firstCheckout.data)}`);
    successfulOrderId = firstCheckout.data.order.id;
    assert(firstCheckout.data.order.status === 'pending_payment', 'order did not start pending_payment');

    const dbOrder = await prisma.orders.findUnique({
      where: { id: successfulOrderId },
      include: { order_items: true },
    });
    assert(dbOrder.status === 'pending_payment', 'database order status is wrong');
    assert(dbOrder.order_items.length === 1, 'order_items count is wrong');
    assert(Number(dbOrder.total_inr) === Number(testData.published.price_inr) * 1, 'checkout total ignored database price');
    assert(dbOrder.order_items[0].unit_price_inr.toString() === testData.published.price_inr.toString(), 'unit_price snapshot is wrong');
    assert(dbOrder.order_items[0].artisan_id === testData.artisanProfile.id, 'artisan snapshot is wrong');

    const cart = await request('/cart', { cookie: buyerOneAuth.cookie });
    assert(cart.data.items.length === 0, 'cart was not cleared by checkout');
  });

  await test('repeated idempotent checkout returns same order without duplicates', async () => {
    secondCheckout = await request('/orders', {
      method: 'POST',
      cookie: buyerOneAuth.cookie,
      headers: { 'Idempotency-Key': firstOrderKey },
      body: {},
    });
    assert(secondCheckout.status === 200, `Repeat returned ${secondCheckout.status}`);
    assert(secondCheckout.data.order.id === successfulOrderId, 'repeat created or returned a different order');
    const count = await prisma.orders.count({
      where: {
        buyer_id: testData.buyerOne.id,
        idempotency_key: firstOrderKey,
      },
    });
    assert(count === 1, `expected 1 idempotent order, got ${count}`);
  });

  await test('buyer order listing and pagination work', async () => {
    const result = await request('/orders?limit=1&offset=0', { cookie: buyerOneAuth.cookie });
    assert(result.status === 200, `Expected 200, got ${result.status}`);
    assert(Array.isArray(result.data.orders), 'orders must be an array');
    assert(result.data.orders.length >= 1, 'buyer order list is empty');
  });

  await test('buyer cannot access another buyer order', async () => {
    const result = await request(`/orders/${successfulOrderId}`, { cookie: buyerTwoAuth.cookie });
    assert(result.status === 403, `Expected 403, got ${result.status}`);
  });

  await test('buyer can access owned order detail', async () => {
    const result = await request(`/orders/${successfulOrderId}`, { cookie: buyerOneAuth.cookie });
    assert(result.status === 200, `Expected 200, got ${result.status}`);
    assert(result.data.order.id === successfulOrderId, 'wrong order detail returned');
  });

  await test('successful test payment updates order and payment record', async () => {
    const result = await request('/payments/verify', {
      method: 'POST',
      cookie: buyerOneAuth.cookie,
      body: {
        order_id: successfulOrderId,
        gateway: 'mock_razorpay',
        gateway_payment_id: 'module4_success_001',
        outcome: 'succeeded',
      },
    });
    assert(result.status === 201, `Payment returned ${result.status}: ${JSON.stringify(result.data)}`);
    assert(result.data.payment.is_test_mode === true, 'payment is_test_mode is not true');
    const dbOrder = await prisma.orders.findUnique({ where: { id: successfulOrderId } });
    assert(dbOrder.status === 'paid', 'successful payment did not mark order paid');
    const dbPayment = await prisma.payments.findUnique({ where: { id: result.data.payment.id } });
    assert(dbPayment.status === 'succeeded', 'successful payment row status is wrong');
    assert(dbPayment.is_test_mode === true, 'payment row is_test_mode is not true');
  });

  let failedOrderId;
  await test('failed test payment updates order to payment_failed', async () => {
    await request('/cart/items', {
      method: 'POST',
      cookie: buyerOneAuth.cookie,
      body: { product_id: testData.published.id, quantity: 1 },
    });
    const checkout = await request('/orders', {
      method: 'POST',
      cookie: buyerOneAuth.cookie,
      headers: { 'Idempotency-Key': failedOrderKey },
      body: {},
    });
    assert(checkout.status === 201, `Failed-payment setup checkout returned ${checkout.status}`);
    failedOrderId = checkout.data.order.id;
    const result = await request('/payments/verify', {
      method: 'POST',
      cookie: buyerOneAuth.cookie,
      body: {
        order_id: failedOrderId,
        gateway: 'mock_razorpay',
        gateway_payment_id: 'module4_failed_001',
        outcome: 'failed',
      },
    });
    assert(result.status === 201, `Failed payment returned ${result.status}`);
    const dbOrder = await prisma.orders.findUnique({ where: { id: failedOrderId } });
    assert(dbOrder.status === 'payment_failed', 'failed payment status is wrong');
  });

  await test('invalid and unauthorized payment attempts are rejected', async () => {
    const invalid = await request('/payments/verify', {
      method: 'POST',
      cookie: buyerOneAuth.cookie,
      body: {
        order_id: randomUUID(),
        gateway: 'mock_razorpay',
        gateway_payment_id: 'invalid',
      },
    });
    assert(invalid.status === 404, `Invalid order returned ${invalid.status}`);

    const unauthorized = await request('/payments/verify', {
      method: 'POST',
      cookie: buyerTwoAuth.cookie,
      body: {
        order_id: successfulOrderId,
        gateway: 'mock_razorpay',
        gateway_payment_id: 'unauthorized',
      },
    });
    assert(unauthorized.status === 403, `Unauthorized payment returned ${unauthorized.status}`);
  });

  await test('artisan sees only own order items', async () => {
    const result = await request('/orders/artisan', { cookie: artisanAuth.cookie });
    assert(result.status === 200, `Artisan listing returned ${result.status}`);
    assert(Array.isArray(result.data.order_items), 'artisan order_items must be an array');
    assert(result.data.order_items.length >= 2, 'artisan listing missing checkout items');
    assert(
      result.data.order_items.every((item) => item.artisan_id === testData.artisanProfile.id),
      'artisan listing leaked another artisan item',
    );
  });

  await test('buyer cannot access artisan order listing', async () => {
    const result = await request('/orders/artisan', { cookie: buyerOneAuth.cookie });
    assert(result.status === 403, `Expected 403, got ${result.status}`);
  });

  await test('invalid checkout and cart input are safely rejected', async () => {
    await request('/cart', { method: 'DELETE', cookie: buyerTwoAuth.cookie });
    const emptyCheckout = await request('/orders', {
      method: 'POST',
      cookie: buyerTwoAuth.cookie,
      headers: { 'Idempotency-Key': `module4-empty-cart-${runId}` },
      body: {},
    });
    assert(emptyCheckout.status === 400, `Empty checkout returned ${emptyCheckout.status}`);
    const badItem = await request('/cart/items', {
      method: 'POST',
      cookie: buyerTwoAuth.cookie,
      body: { product_id: 'not-a-uuid', quantity: 0 },
    });
    assert(badItem.status === 400, `Invalid cart input returned ${badItem.status}`);
  });

  await prisma.$disconnect();
  console.log(`\nModule 4 HTTP test summary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch(async (err) => {
  console.error(`Module 4 test suite crashed: ${err.message}`);
  await prisma.$disconnect().catch(() => {});
  process.exitCode = 1;
});
