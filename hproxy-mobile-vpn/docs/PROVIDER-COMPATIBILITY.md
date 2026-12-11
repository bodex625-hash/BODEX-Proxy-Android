# HProxy Mobile compatibility notes

## Confirmed by current official docs
- Mobile proxies are 4G/5G carrier IPs, billed per GB, with rotating or sticky sessions.
- Mobile supports HTTP, HTTPS and SOCKS5.
- Gateway products with `delivery: lines` are purchased as plans and generated with `POST /plans/{id}/generate`.
- The generator accepts `protocol: "socks5"`.
- `udp: true` is explicitly documented as Residential Premium-only, not Mobile.

## Fixed BODEX transport policy
BODEX Mobile VPN is TCP-only. UDP is blocked, not proxied, and never sent directly through the device's physical network. There is no UDP fallback.

DNS must use a verified TCP-capable resolver path carried inside the VPN tunnel. If DNS cannot be handled without UDP leakage, connection must fail closed. Do not show a connected state until route ownership, DNS behavior, tunnel failure handling, and leak prevention have passed physical-device tests.

## Customer resale
The reseller API requires account approval and `act_as_reseller_customer`. Without it, do not expose multi-customer purchases, balances, credit, or customer-specific order calls.

## Product selection
Never hardcode a Mobile product ID. Read `GET /products`, filter `family=mobile`, `shape=gateway_gb`, `delivery=lines`, inspect `howTo` and `generate`, and quote via that product's `/price?quantity=N` endpoint before placing any order.
