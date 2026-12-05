# Module 4 Cart, Orders & Test Payments - Test Report

## Overall Verdict

**PASS**

All 22 reusable HTTP/database test cases passed against an isolated PostgreSQL test database.

## Test Environment

- Backend: `http://127.0.0.1:5000`
- Authentication: existing mock email OTP flow
- Database: isolated Docker PostgreSQL 16 test container
- Test accounts: dedicated `module4.*@hunar.test` users
- Test products: dedicated published and draft Module 4 products
- Shared project schema and existing migrations were not modified
- No real payment gateway was used
- The isolated container was removed after testing

## Prisma Migration Investigation

Initial command:

```bash
cd /home/turnip114/Projects/Hunar/backend
npx prisma migrate status
```

Result:

```text
Error: The datasource.url property is required in your Prisma config file
```

Actual root cause:

1. There was no `/home/turnip114/Projects/Hunar/backend/.env`.
2. `DATABASE_URL` and `DIRECT_URL` were not set in the process environment.
3. Prisma 7 loads `prisma7.config.ts`, which derives the datasource URL from `DIRECT_URL` or `DATABASE_URL`.
4. A placeholder local URL was tested next. It reached PostgreSQL but returned `P1000 Authentication failed`, confirming that no valid Hunar database credentials were configured locally.

Migration history result with an explicitly supplied isolated test datasource:

```text
1 migration found in prisma/migrations
202612050001_add_email_to_otp_codes has not yet been applied
```

Status:

- Configuration root cause: resolved diagnostically; the project must provide `.env` values.
- Real project database credentials: **not available in this environment**, so the shared database was not contacted or modified.
- Existing migration SQL and `schema.prisma`: not modified.
- The isolated test database was not suitable for `prisma migrate deploy` after partial test-schema setup because Prisma reported `P3005` for a non-empty database. This is a test-environment setup issue, not a project migration SQL issue.

## Automated Test Command

```bash
cd /home/turnip114/Projects/Hunar/backend
cp .env.example .env
# Configure DATABASE_URL, DIRECT_URL, JWT secrets, USE_MOCK_OTP=true, and MOCK_OTP_CODE
npm run dev

# In another terminal
npm test
```

Set `TEST_API_URL` if the backend is not running at `http://127.0.0.1:5000`.

```bash
TEST_API_URL=http://127.0.0.1:5000 npm test
```

The script:

- uses the existing `/api/v1/auth/otp/request` and `/api/v1/auth/otp/verify` flow
- creates dedicated test users and products only as needed
- sends real HTTP requests
- verifies database state with the shared Prisma client
- uses run-specific idempotency keys
- refuses to write to non-local databases unless `MODULE4_TEST_ALLOW_NONLOCAL_DB=true` is explicitly set
- exits with code `1` if any required test fails

Only set `MODULE4_TEST_ALLOW_NONLOCAL_DB=true` when the configured database is a dedicated non-production test database. The suite creates records and does not clean them up.

## Automated Test Results

| Area | Test | Result |
|---|---|---|
| Authentication | Missing authentication returns 401 | PASS |
| Cart | Empty cart response | PASS |
| Cart | Invalid product ID rejected | PASS |
| Cart | Unpublished product rejected | PASS |
| Cart | Published product and quantity increment | PASS |
| Cart | Server-calculated subtotal | PASS |
| Cart | Quantity update | PASS |
| Cart | Quantity zero or negative deletes item | PASS |
| Cart | Individual item deletion | PASS |
| Cart | Clear entire cart | PASS |
| Ownership | Buyer cannot see another buyer cart | PASS |
| Orders | Checkout creates order and order item, clears cart | PASS |
| Orders | Order starts `pending_payment` | PASS |
| Orders | Database price controls unit price and total | PASS |
| Orders | Idempotent repeat returns existing order | PASS |
| Orders | No duplicate idempotent order | PASS |
| Orders | Buyer pagination works | PASS |
| Ownership | Buyer cannot access another buyer order | PASS |
| Ownership | Buyer can access owned order detail | PASS |
| Payments | Successful payment creates test payment and marks order `paid` | PASS |
| Payments | Failed payment marks order `payment_failed` | PASS |
| Payments | Invalid/unauthorized payments rejected | PASS |
| Artisan | Artisan listing is limited to its own order items | PASS |
| Roles | Buyer cannot access artisan listing | PASS |
| Security | Empty cart and malformed cart input safely rejected | PASS |

## Database Verification

Verified against the isolated test database:

- `orders.status` starts at `pending_payment`.
- `order_items.unit_price_inr` matches the product database price.
- `orders.total_inr` equals database price multiplied by quantity.
- `cart_items` are removed after successful checkout.
- Repeating the idempotency key returns one order and one order-item set.
- Successful payment sets the order to `paid`.
- Failed payment sets the order to `payment_failed`.
- Payment rows record `is_test_mode: true`.
- Successful payment status is `succeeded`.
- Artisan listing only contains items whose `artisan_id` matches the authenticated artisan profile.

## Bugs Discovered and Fixes

### 1. Cart creation relied on Prisma upsert

**Issue:** The cart implementation used `prisma.carts.upsert()` for cart creation. In database setups where the expected unique constraint is missing or delayed, Prisma returned a conflict constraint error.

**Fix:** Replaced upsert with explicit `findUnique`, `create`, or `update` operations in `src/services/cart.service.js`.

**Result:** Cart creation and quantity increment now pass.

### 2. Idempotency race window

**Issue:** An existing order was rechecked outside the transaction, and concurrent identical checkout requests could both pass the precheck.

**Fix:** Recheck the buyer/idempotency-key pair inside `prisma.$transaction()` and use a PostgreSQL transaction-scoped advisory lock based on buyer ID and idempotency key.

**Result:** Repeated checkout returns the existing order, and concurrent submissions are serialized.

## Security and Ownership

- Missing auth returns 401.
- Buyer cart operations are scoped to `req.user.id`.
- Buyer order listing is scoped to `buyer_id = req.user.id`.
- Buyer order detail rejects other buyers.
- Artisan detail access requires ownership of an item in the order.
- Buyer role cannot access `/orders/artisan`.
- Payment verification enforces both buyer ownership and `pending_payment` status.
- `is_test_mode` is hard-set to `true` in the payment implementation.
- Client-supplied prices are ignored during checkout.

## Remaining Issues

- The real shared database credentials and `.env` are absent locally.
- Migration deployment against the shared database was not attempted.
- The project should not run migrations or seed a shared database until valid credentials are supplied.
- The existing test framework is now a lightweight Node HTTP suite; no third-party test dependency was introduced.

## Related Files

- `backend/tests/module4-commerce.test.js`
- `backend/package.json`
- `backend/src/services/cart.service.js`
- `backend/src/services/orders.service.js`
- `backend/MODULE4_TEST_REPORT.md`
