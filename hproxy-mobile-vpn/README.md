# BODEX Mobile VPN — HProxy owner-wallet integration

This isolated project uses the standard HProxy API on the BODEX owner's account. It does not use the Reseller API and does not modify the legacy Proxy-Seller project.

## Commercial flow

- BODEX owns the HProxy account and keeps the supplier wallet funded.
- A customer creates a BODEX account; they do not need an HProxy account.
- After BODEX has collected/verified the customer's payment or credited their BODEX store balance, the backend places the Mobile GB order with `method: "wallet"`.
- HProxy debits the BODEX owner's wallet. It does not charge the customer's HProxy wallet.
- Each resulting plan is tagged with `bdx_<BODEX-user-id>`; customer plan listing and generation are filtered by that tag.
- The HProxy API key remains only in the Cloudflare Worker secret store.

**Important:** the customer wallet ledger and manual payment-intent workflow are now present in source, but they have not been deployed or tested. Worker supplier sales remain deliberately disabled unless `SALES_ENABLED=true` is set after payment review, wallet accounting, supplier order reconciliation, and device tests pass. Do not enable this flag yet.

## Product and network policy

- Android 10+; no root.
- HProxy Mobile gateway plans only (`family=mobile`, `shape=gateway_gb`, `delivery=lines`).
- SOCKS5 only; TCP only. UDP is intentionally blocked; it must never bypass the VPN onto the physical network.
- Country/sticky controls must follow the live product and plan capabilities, not assumptions.
- Full-device routing uses Android VpnService. DNS and fail-closed behavior still require physical-device leak tests.

## BODEX wallet and payment workflow

- D1 migration `0002_bodex_wallet.sql` creates an append-only customer wallet ledger, payment intents, and supplier order records.
- `GET /v1/wallet`: customer-only balance and transaction history.
- `POST /v1/payments/intents`: creates a pending top-up or direct-package payment request using `sham_cash` or `nowpayments`. Purchase intents are priced again by the Worker; client-supplied prices are ignored.
- `GET /v1/payment-intents`: customer's own payment requests.
- Admin `GET /admin/payments`: pending payment review queue.
- Admin `POST /admin/payments/review`: confirm or reject a payment. A confirmed top-up credits the wallet; a confirmed direct purchase runs the normal supplier order path.
- Admin `POST /admin/wallet/credit`: audited manual wallet credit with a unique reference.
- Payment confirmation and the corresponding wallet credit are committed together in a D1 batch, preventing a confirmed payment from being stranded without its credit if the Worker is interrupted. Wallet-funded supplier orders reserve customer balance in the D1 transaction batch before calling HProxy. Definite supplier 4xx rejection is refunded; ambiguous supplier outcomes remain locked for reconciliation to avoid double-spending.
- The app currently records payment requests and waits for admin confirmation. **NOWPayments checkout creation/webhooks are not integrated yet**; NOWPayments intents require an operator to verify the payment in the provider dashboard before confirming. Sham Cash is also manually verified.
- No payment method, receipt, or customer "I paid" button can credit a wallet by itself. Never confirm a payment until the funds are independently verified.

## API implementation

- `POST /v1/auth/register`, `POST /v1/auth/login`: BODEX accounts and hashed sessions.
- `GET /v1/store/products`: active Mobile GB products.
- `GET /v1/store/quote`: server-side HProxy quote.
- `POST /v1/store/orders`: when sales are enabled, purchases from the BODEX owner's HProxy wallet, with idempotency and server-verified quote.
- `GET /v1/plans`, `GET /v1/plans/{id}`: only plans tagged to the signed-in BODEX user.
- `POST /v1/plans/{id}/generate`: SOCKS5 line generation after ownership and Mobile product checks.
- `GET /admin/hproxy/status`: standard API scope and sales status.
- `GET /admin/hproxy/wallet`: BODEX owner's supplier wallet balance; admin token required.
- No customer-facing route exposes the shared HProxy wallet or global supplier order history.

The standard API order endpoint documents wallet prepay as the default; `method: "wallet"` makes that intent explicit. HProxy plan labels are metadata that persist in plan reads and webhooks.

## Automated Cloudflare deployment

A manual GitHub Actions workflow is available at `.github/workflows/deploy-bodex-hproxy-mobile-worker.yml`. It applies D1 migrations, installs the HProxy and admin secrets, and deploys the Worker. Customer sales remain disabled.

Before running it, create the D1 database once in the same Cloudflare account and add these GitHub Actions repository secrets:
- `CLOUDFLARE_ACCOUNT_ID`
- `CLOUDFLARE_API_TOKEN` (Workers Scripts edit + D1 edit permissions)
- `BODEX_D1_DATABASE_ID` (the ID returned when creating `bodex-hproxy-mobile-db`)
- `HPROXY_API_KEY` (standard HProxy API key with buy scope)
- `BODEX_ADMIN_TOKEN` (long random admin token)

Then run Actions → Deploy BODEX HProxy Mobile Worker → Run workflow. Do not paste any of these secrets into chat or commit them to the repository. The workflow intentionally does not enable sales.

## Deployment and acceptance

1. Create the Cloudflare D1 database and set its ID in `worker/wrangler.toml`.
2. Apply all migrations, including the wallet ledger: `npx wrangler d1 migrations apply bodex-hproxy-mobile-db --remote`.
3. Set Worker secrets `HPROXY_API_KEY` and `ADMIN_TOKEN`. The HProxy key needs the standard `buy` scope; reseller approval and `act_as_reseller_customer` are not required for this owner-wallet model.
4. Deploy the Worker and verify `/admin/hproxy/status` and `/admin/hproxy/wallet`.
5. Configure the real Sham Cash payment instructions and implement NOWPayments checkout creation plus signed IPN/webhook verification before calling its payments "automated". Until then, review both provider intents manually in the relevant payment account, and only then use `/admin/payments/review`.
6. Test wallet credits, duplicate payment references, insufficient balances, direct purchase settlement, supplier failures/refunds, and ambiguous supplier responses. Keep `SALES_ENABLED` unset/false until those tests pass.
7. Build Android with the deployed Worker URL: `gradle assembleDebug -PbodexApiBaseUrl=https://YOUR-WORKER.workers.dev`.
8. Test a low-value supplier order from the BODEX owner wallet, plan labeling, customer isolation, balance/GB refresh, SOCKS5 generation, DNS and TCP-only VPN on a physical Android device.
9. Do not enable sales or call the app customer-ready until payment, ownership, tunnel, DNS and leak tests pass.

## Current limitations

- The standard owner-wallet purchase path and BODEX wallet/payment-intent source code are present, but sales are gated off pending deployment and end-to-end verification.
- Plan tagging depends on the order response returning a plan identifier; verify this against a real low-value order before activation.
- Worker is not deployed; D1 and secrets are not configured here.
- Android debug build succeeded previously, but the latest Android source change needs a fresh CI build.
- The app has not been physically tested; the debug APK is not a production-signed/customer-ready release.

## Official HProxy documentation

- https://hproxy.com/docs/proxy-api/products
- https://hproxy.com/docs/proxy-api/orders
- https://hproxy.com/docs/proxy-api/plans


## Customer storefront (Cloudflare Pages)

A standalone Arabic-first responsive storefront is in `storefront/index.html`. It uses the existing customer API and does not contain the HProxy API key or admin token.

### Publish the storefront

1. In `storefront/index.html`, replace `https://YOUR-WORKER.workers.dev` in `API_BASE` with the deployed BODEX Worker URL (the public customer API URL, not an admin URL).
2. Create a Cloudflare Pages project connected to this repository.
3. Set the production branch to `feature/bodex-hproxy-mobile-vpn`, root directory to `hproxy-mobile-vpn/storefront`, build command to none, and output directory to `.`.
4. Deploy the Pages project. The Pages domain is the customer-facing BODEX store.

The Worker now returns permissive CORS headers for the JSON customer API so the Pages origin can call it. The API uses bearer-token sessions and does not rely on browser cookies.

### Current storefront limitations

- The storefront supports account registration/login, active Mobile product listing, server-side quote lookup, wallet balance, payment-intent creation, payment-intent history, and customer plan listing.
- Payment intents are still manual-review requests. The storefront does not claim that Sham Cash or NOWPayments has been automatically verified.
- Purchasing and direct fulfillment remain disabled by the Worker `SALES_ENABLED=false` gate. Do not enable it until payment verification, supplier order reconciliation, plan ownership isolation, and Android SOCKS5/TCP leak tests pass.
- Before opening the store publicly, replace the generic payment instructions with verified BODEX payment details and add rate limiting / abuse controls to account endpoints.
