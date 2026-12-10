# BODEX Mobile VPN — HProxy integration branch

This branch adapts the existing Android VPN project to HProxy Mobile per-GB.

## Current implementation stage
- Existing Android app and VPN service are preserved.
- Existing HevSocks5Tunnel JNI contract is present, but the native .so files are not yet built or packaged. Therefore this repository is **not yet a working VPN release**.
- Cloudflare Worker has read-only HProxy diagnostics for account, catalog, and owned plans.
- HProxy API keys remain server-side as the `HPROXY_API_KEY` secret.
- No HProxy purchase, reseller impersonation, or credential delivery is enabled in this stage.

## Cloudflare setup
Set secrets:
- `ADMIN_TOKEN`
- `HPROXY_API_KEY`

Deploy the Worker, then call these routes with `Authorization: Bearer <ADMIN_TOKEN>`:
- `GET /admin/hproxy/status`
- `GET /admin/hproxy/products`
- `GET /admin/hproxy/plans`

The products endpoint is the source of truth for the exact Mobile per-GB product ID and current catalog properties. Do not guess product IDs or prices.

## Next engineering gates
1. Confirm the account's Mobile per-GB product appears in the live catalog.
2. Verify the personal plan can generate SOCKS5 lines with the desired country and sticky-session setting.
3. Build and package HevSocks5Tunnel native libraries for armeabi-v7a and arm64-v8a from the pinned upstream source.
4. Test TCP, DNS, UDP ASSOCIATE, IPv4/IPv6 leak behavior, reconnect, and Android 10 on a physical device.
5. Only after reseller approval, add `X-Reseller-Customer-Id`, customer-isolated orders, idempotency, pricing, and usage reconciliation.

## Official HProxy API references
- https://hproxy.com/docs/proxy-api/products
- https://hproxy.com/docs/proxy-api/orders
- https://hproxy.com/docs/proxy-api/plans
- https://hproxy.com/docs/proxy-api/reseller
