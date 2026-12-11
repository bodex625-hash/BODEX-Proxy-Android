# BODEX Mobile VPN — HProxy-only project

This directory is the isolated HProxy-only implementation. It does not import or call Proxy-Seller and does not change the legacy project.

## Product decisions
- Android 10+; no root.
- Full-device VPN through Android VpnService.
- HProxy Mobile gateway plans only (family=mobile, shape=gateway_gb, delivery=lines).
- SOCKS5 lines only.
- Country selection and rotating/sticky modes are read from the live product/plan capabilities; never hardcoded.
- HProxy API key stays in the Cloudflare Worker secret store.

## Important provider limitation
HProxy documents SOCKS5 generation for gateway plans, but its `udp: true` generation option is documented as Residential Premium-only. Mobile SOCKS5 must therefore be treated as TCP-only unless HProxy confirms UDP ASSOCIATE for the exact Mobile product. The app must not claim full UDP support or leak UDP directly outside the VPN. DNS and UDP behavior require explicit device tests.

## Reseller gate
Customer-isolated sales require HProxy approval and a key with `act_as_reseller_customer`. The sample scopes `buy` and `scrape` are not sufficient. Until approval, this project only provides supplier diagnostics/catalog discovery; it does not create customer orders or credit.

## Current implementation stage
- Isolated Worker source: added.
- Official API contracts: documented against HProxy's current products, orders, plans and reseller docs.
- Android native tunnel: not yet built or packaged.
- APK: not yet produced.
- No deployment or supplier purchase has been performed.

## Build path
1. Configure `HPROXY_API_KEY` and `ADMIN_TOKEN` as Cloudflare Worker secrets.
2. Read live Mobile product `howTo`, price and generate capabilities. Select only a Mobile gateway product that explicitly supports SOCKS5.
3. Obtain reseller approval before enabling customer-isolated accounts and purchases.
4. Build HevSocks5Tunnel for arm64-v8a and armeabi-v7a; do not ship placeholder .so files.
5. Implement and test the Android VpnService with TCP routing, DNS handling, UDP blocking (unless provider confirms UDP), reconnect and leak prevention.
6. Produce a signed APK only after physical-device acceptance tests.

## Official documentation
- https://hproxy.com/docs/proxy-api/products
- https://hproxy.com/docs/proxy-api/orders
- https://hproxy.com/docs/proxy-api/plans
- https://hproxy.com/docs/proxy-api/reseller
- https://hproxy.com/mobile-proxies
