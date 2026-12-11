# HProxy Mobile compatibility notes

## Confirmed by current official docs
- Mobile proxies are 4G/5G carrier IPs, billed per GB, with rotating or sticky sessions.
- Mobile supports HTTP, HTTPS and SOCKS5.
- Gateway products with `delivery: lines` are purchased as plans and generated with `POST /plans/{id}/generate`.
- The generator accepts `protocol: "socks5"`.
- `udp: true` is explicitly documented as Residential Premium-only, not Mobile.

## Consequence for BODEX
The target implementation is Mobile SOCKS5 over Android VpnService. Treat this as TCP-only until HProxy support confirms otherwise. A VPN that forwards UDP directly to the physical network would leak traffic and is unacceptable. The tunnel must block unsupported UDP or use a provider-supported UDP path verified for the exact product.

## Customer resale
The reseller API requires account approval and `act_as_reseller_customer`. Without it, do not expose multi-customer purchases, balances, credit, or customer-specific order calls.

## Product selection
Never hardcode a Mobile product ID. Read `GET /products`, filter `family=mobile`, `shape=gateway_gb`, `delivery=lines`, inspect `howTo` and `generate`, and quote via that product's `/price?quantity=N` endpoint before placing any order.
