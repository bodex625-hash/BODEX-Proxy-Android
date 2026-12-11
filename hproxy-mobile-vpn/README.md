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

## Current implementation stage
- Isolated Worker source: added.
- Official API contracts: documented against HProxy's current products, orders, plans and reseller docs.
- Android UI shell: added; connection remains disabled.
- Native TCP-only VPN tunnel: not yet built or packaged.
- APK: not yet produced.
- No deployment or supplier purchase has been performed.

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
