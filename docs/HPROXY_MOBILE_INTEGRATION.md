# BODEX Mobile VPN — HProxy integration

## Safety and current stage
- This is a development branch. Do not deploy it to the live Worker until its bindings and existing routes are checked against the live deployment.
- The existing Proxy-Seller `/admin/seller/status` route and `PROXY_SELLER_API_KEY` binding are retained.
- HProxy endpoints in this branch are read-only diagnostics. They do not buy proxies, credit customers, or generate credentials.
- No Android APK is produced by this branch yet. The HevSocks5Tunnel native libraries still need to be built and packaged for supported Android ABIs, then tested on a physical Android 10 device.

## HProxy read-only routes
All routes require `Authorization: Bearer <ADMIN_TOKEN>`:
- `GET /admin/hproxy/status` — calls the documented `GET /me`.
- `GET /admin/hproxy/products` — returns the complete catalog from `GET /products`.
- `GET /admin/hproxy/mobile-products` — filters that catalog by the documented `family: "mobile"` field.
- `GET /admin/hproxy/plans` — calls `GET /plans?status=all`.

The API key stays server-side in the `HPROXY_API_KEY` secret. Never put it in Android app code or browser JavaScript.

## Mobile product selection
Do not hardcode a product id or infer product type from its display name. Inspect the live Mobile catalog response:
- For a per-GB gateway that delivers proxy lines, confirm `family: "mobile"`, `shape: "gateway_gb"` and `delivery: "lines"` before using the plan/generate workflow.
- A dedicated mobile-address product has a different shape and delivery flow; it is not interchangeable with a per-GB gateway plan.
- Read the product's `howTo` and live price endpoint before any order implementation.

## Reseller gate
The Reseller API is available only after HProxy approves the account and issues a key with `act_as_reseller_customer`. The previously shown example scopes `buy` and `scrape` do not demonstrate that approval. Do not send `X-Reseller-Customer-Id` or implement customer-isolated purchases until the account has that permission.

## Next engineering work
1. Confirm the exact Mobile per-GB product and its live order/generation instructions.
2. Confirm the account can generate Mobile SOCKS5 lines and whether the required sticky/rotation controls are supported by that product.
3. Build and package HevSocks5Tunnel native libraries for `armeabi-v7a` and `arm64-v8a`.
4. Implement the Android `VpnService` tunnel and test TCP, DNS, UDP behavior, IPv4/IPv6 leaks, reconnect and Android 10.
5. Only after reseller approval, implement customer isolation, idempotent orders, customer credit, payment reconciliation and usage reporting.

## Official HProxy references
- https://hproxy.com/docs/proxy-api/products
- https://hproxy.com/docs/proxy-api/orders
- https://hproxy.com/docs/proxy-api/plans
- https://hproxy.com/docs/proxy-api/reseller
