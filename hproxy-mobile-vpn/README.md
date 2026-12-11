# BODEX Mobile VPN — HProxy-only project

This directory is the isolated HProxy-only implementation. It does not import or call Proxy-Seller and does not change the legacy project.

## Product decisions
- Android 10+; no root.
- Full-device VPN through Android VpnService.
- HProxy Mobile gateway plans only (family=mobile, shape=gateway_gb, delivery=lines).
- SOCKS5 lines only.
- TCP transport only. UDP is intentionally blocked; it must never bypass the VPN onto the physical network.
- Country selection and rotating/sticky modes are read from the live product/plan capabilities; never hardcoded.
- HProxy API key stays in the Cloudflare Worker secret store.

## Provider limitation
HProxy documents SOCKS5 generation for gateway plans, but its `udp: true` generation option is documented as Residential Premium-only, not Mobile. BODEX Mobile VPN therefore has a fixed TCP-only policy. UDP forwarding, UDP fallback, and direct-network UDP are prohibited. DNS must be handled through a verified TCP-capable path inside the tunnel; if that path is unavailable, the VPN must fail closed rather than leak DNS.

## Fail-closed requirements
- Establish and retain Android VpnService routing before enabling the connected state.
- Route supported TCP traffic through the SOCKS5 tunnel.
- Do not create a direct UDP route or bypass route.
- If the native tunnel exits, the VPN must stop reporting connected and must not silently fall back to the device network.
- Validate DNS behavior and leak prevention on a physical Android device before enabling the Connect button.
- The current Android screen remains deliberately disabled until the native tunnel and tests are complete.

## Reseller approval and activation
Customer-isolated sales are not self-service through the API. Sign in to the HProxy account that owns the current API key, open the **Reseller** section in the HProxy dashboard, and submit the partner application there. HProxy reviews applications manually and replies to the account email. After approval, the business dashboard and negotiated rate card are provisioned; create a dedicated reseller API key under **Storefront → API access** and store it as the Cloudflare Worker `HPROXY_API_KEY` secret. Never paste the key into the app, GitHub, or chat.

The reseller key must expose the `act_as_reseller_customer` scope. The earlier key scopes `buy` and `scrape` alone are not sufficient for isolated customer sales. The Worker `/admin/hproxy/status` endpoint checks the live `/me` scopes. Until approval and a reseller key are confirmed, this project remains diagnostics/catalog-only and must not create customer orders, credit, or customer records. HProxy's official instructions: https://hproxy.com/docs/proxy-api/reseller

## Storefront API implementation
The Worker now contains the first customer-facing storefront API:
- `POST /v1/auth/register` and `POST /v1/auth/login`: email/password accounts, PBKDF2 password hashes and opaque 30-day bearer sessions.
- `GET /v1/store/products`: active Mobile gateway-GB products only.
- `GET /v1/store/quote?productId=...&quantity=...`: live HProxy price quote.
- `POST /v1/store/orders`: server-validated Mobile product purchase with a mandatory idempotency key; accepts `crypto` or `card`. When the customer lacks credit, HProxy can return its configured hosted payment URL and automatically place the order after payment.
- `GET /v1/store/orders`, `GET /v1/store/orders/{id}`: customer-scoped order history/status.
- `GET /v1/plans`, `GET /v1/plans/{id}`: customer-scoped plans and remaining data.
- `POST /v1/plans/{id}/generate`: generates SOCKS5 lines for a verified Mobile plan, with country and optional sticky duration.
- Every supplier customer call uses a server-derived `X-Reseller-Customer-Id`; the app cannot choose another customer's identity.
- D1 migration: `worker/migrations/0001_customer_accounts.sql`.

## Deployment blockers (must be completed before sales)
1. Create the Cloudflare D1 database and replace the placeholder `database_id` in `worker/wrangler.toml`.
2. Apply migrations with `npx wrangler d1 migrations apply bodex-hproxy-mobile-db --remote`.
3. Set `HPROXY_API_KEY` and `ADMIN_TOKEN` as Worker secrets.
4. Confirm `/admin/hproxy/status` reports `resellerApproved: true`; the key must carry `act_as_reseller_customer`.
5. Connect a supported payment gateway (crypto and/or card) in HProxy's reseller dashboard and test a real low-value payment/refund.
6. Build Android with the deployed Worker URL: from `hproxy-mobile-vpn/android`, run `gradle assembleDebug -PbodexApiBaseUrl=https://YOUR-WORKER.workers.dev`. The API URL is compiled into the app; no supplier key is placed in the APK.
7. Install and test on a physical Android device. Confirm login, live products, quote, crypto checkout (including HProxy's 402 payUrl path), paid order, plan balance, SOCKS5 line generation, gateway DNS bootstrap and full-device TCP routing.
8. Keep release connection/sales disabled until device tests pass and the HProxy reseller/payment account is approved.

## Current implementation stage
- Customer account and storefront Worker routes: implemented in source, not deployed.
- D1 schema/migration: added, database not created or migrated.
- HProxy reseller approval/payment gateway: not confirmed.
- Android customer UI: sign-in/register, storefront, live quote, crypto order checkout, plans, GB display, SOCKS5 line generation, gateway DoH resolution and VPN start/stop controls added; not yet device-tested.
- Android Worker base URL is a Gradle build property (`-PbodexApiBaseUrl=...`); default is deliberately a placeholder.
- Native Hev TCP-only tunnel build previously succeeded; current integrated Android source is awaiting a fresh CI build and physical-device routing, SOCKS5, DNS and leak tests.
- No supplier order or customer payment has been performed.

## Build path
1. Configure `HPROXY_API_KEY` and `ADMIN_TOKEN` as Cloudflare Worker secrets.
2. Read live Mobile product `howTo`, price and generate capabilities. Select only a Mobile gateway product that explicitly supports SOCKS5.
3. Obtain reseller approval before enabling customer-isolated accounts and purchases.
4. Build and pin the official Hev SOCKS5 tunnel for arm64-v8a and armeabi-v7a; verify release artifacts and SHA256 before packaging.
5. Implement Android VpnService with TCP routing, TCP-capable DNS, explicit UDP blocking, reconnect and fail-closed behavior.
6. Run physical-device leak tests before enabling connection or producing a release APK.
7. Produce a signed APK only after acceptance tests.

## Official documentation
- https://hproxy.com/docs/proxy-api/products
- https://hproxy.com/docs/proxy-api/orders
- https://hproxy.com/docs/proxy-api/plans
- https://hproxy.com/docs/proxy-api/reseller
- https://hproxy.com/mobile-proxies
