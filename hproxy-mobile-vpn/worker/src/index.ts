export interface D1Database {
  prepare(query: string): {
    bind(...values: unknown[]): {
      first<T = any>(): Promise<T | null>;
      run(): Promise<unknown>;
    };
  };
}

export interface Env {
  HPROXY_API_KEY: string;
  ADMIN_TOKEN: string;
  SALES_ENABLED?: string;
  DB: D1Database;
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store"
    }
  });

function safeEqual(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function authorized(request: Request, env: Env): boolean {
  return safeEqual(request.headers.get("authorization") || "", `Bearer ${env.ADMIN_TOKEN || ""}`)
    && Boolean(env.ADMIN_TOKEN);
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function digest(value: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
}

async function passwordHash(password: string, saltHex: string): Promise<string> {
  const salt = new Uint8Array(saltHex.match(/.{2}/g)!.map(x => parseInt(x, 16)));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 210000 }, key, 256);
  return hex(new Uint8Array(bits));
}

async function hproxy(env: Env, path: string, options: {
  method?: string; body?: unknown; idempotencyKey?: string
} = {}): Promise<any> {
  if (!env.HPROXY_API_KEY) throw new Error("HProxy API key is not configured");
  const headers: Record<string, string> = {
    "X-API-Key": env.HPROXY_API_KEY,
    accept: "application/json"
  };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;
  const response = await fetch(`https://hproxy.com/api/v1${path}`, {
    method: options.method || "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body)
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const error: any = new Error(payload?.error?.message || payload?.message || `HProxy HTTP ${response.status}`);
    error.status = response.status;
    error.payload = payload;
    throw error;
  }
  return payload;
}

function findPlanId(value: any, depth = 0): string | null {
  if (!value || typeof value !== "object" || depth > 5) return null;
  if (typeof value.planId === "string") return value.planId;
  if (typeof value.plan_id === "string") return value.plan_id;
  if (value.plan && typeof value.plan.id === "string") return value.plan.id;
  if (value.data && typeof value.data.planId === "string") return value.data.planId;
  if (value.data && typeof value.data.plan_id === "string") return value.data.plan_id;
  for (const key of Object.keys(value)) {
    if (key === "plan" || key === "data" || key === "order") {
      const found = findPlanId(value[key], depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function items(payload: any, key: string): any[] {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.[key])) return payload[key];
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.data?.[key])) return payload.data[key];
  return [];
}

function failure(error: any) {
  const status = Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599 ? error.status : 502;
  // Keep provider payloads useful for payment/order state, but never return request headers or secrets.
  return json({
    ok: false,
    error: error instanceof Error ? error.message : "Request failed",
    ...(error?.payload && typeof error.payload === "object" ? { provider: error.payload } : {})
  }, status);
}

async function bodyJson(request: Request): Promise<any> {
  try { return await request.json(); } catch { throw Object.assign(new Error("Invalid JSON body"), { status: 400 }); }
}

async function issueSession(env: Env, userId: string): Promise<string> {
  const token = randomToken();
  const tokenHash = await digest(token);
  const expiresAt = Date.now() + 30 * 24 * 60 * 60 * 1000;
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
    .bind(tokenHash, userId, expiresAt, Date.now()).run();
  return token;
}

async function currentUser(request: Request, env: Env): Promise<{ id: string; email: string } | null> {
  const token = (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token || token.length > 200) return null;
  const tokenHash = await digest(token);
  const row = await env.DB.prepare(
    "SELECT users.id, users.email FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ? AND sessions.expires_at > ?"
  ).bind(tokenHash, Date.now()).first<{ id: string; email: string }>();
  return row || null;
}

async function requireCustomer(request: Request, env: Env) {
  const user = await currentUser(request, env);
  if (!user) return null;
  return { user };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET,POST,OPTIONS",
        "access-control-allow-headers": "authorization,content-type,idempotency-key"
      }});
    }
    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "BODEX HProxy Mobile API", supplier: "HProxy" });
    }

    try {
      if (url.pathname === "/v1/auth/register" && request.method === "POST") {
        const input = await bodyJson(request);
        const email = String(input.email || "").trim().toLowerCase();
        const password = String(input.password || "");
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 190) {
          return json({ ok: false, error: "Valid email required" }, 400);
        }
        if (password.length < 10 || password.length > 128) {
          return json({ ok: false, error: "Password must be 10 to 128 characters" }, 400);
        }
        const exists = await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
        if (exists) return json({ ok: false, error: "Account already exists" }, 409);
        const id = crypto.randomUUID().replace(/-/g, "");
        const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
        const hash = await passwordHash(password, salt);
        await env.DB.prepare("INSERT INTO users (id,email,password_salt,password_hash,created_at) VALUES (?,?,?,?,?)")
          .bind(id, email, salt, hash, Date.now()).run();
        const token = await issueSession(env, id);
        return json({ ok: true, token, user: { id, email } }, 201);
      }

      if (url.pathname === "/v1/auth/login" && request.method === "POST") {
        const input = await bodyJson(request);
        const email = String(input.email || "").trim().toLowerCase();
        const password = String(input.password || "");
        const user = await env.DB.prepare("SELECT id,email,password_salt,password_hash FROM users WHERE email = ?")
          .bind(email).first<{ id: string; email: string; password_salt: string; password_hash: string }>();
        if (!user || !safeEqual(await passwordHash(password, user.password_salt), user.password_hash)) {
          return json({ ok: false, error: "Invalid email or password" }, 401);
        }
        const token = await issueSession(env, user.id);
        return json({ ok: true, token, user: { id: user.id, email: user.email } });
      }

      if (url.pathname.startsWith("/v1/")) {
        const session = await requireCustomer(request, env);
        if (!session) return json({ ok: false, error: "Authentication required" }, 401);
        const { user } = session;

        if (url.pathname === "/v1/account" && request.method === "GET") {
          // All supplier purchases use the BODEX owner's HProxy account and wallet.
          // Never expose the shared supplier wallet balance or account profile to customers.
          return json({ ok: true, user, purchaseMode: "bodex_owner_wallet" });
        }

        if (url.pathname === "/v1/proxy/resolve" && request.method === "GET") {
          const host = (url.searchParams.get("host") || "").trim().toLowerCase().replace(/\.$/, "");
          if (!host || host.length > 253 || !/(^|\.)hproxy\.com$/.test(host) ||
              !/^[a-z0-9.-]+$/.test(host)) {
            return json({ ok: false, error: "Only HProxy gateway hostnames can be resolved" }, 400);
          }
          const dnsResponse = await fetch(
            "https://cloudflare-dns.com/dns-query?name=" + encodeURIComponent(host) + "&type=A",
            { headers: { accept: "application/dns-json" } }
          );
          if (!dnsResponse.ok) return json({ ok: false, error: "Gateway DNS lookup failed" }, 502);
          const dns = await dnsResponse.json() as any;
          const addresses = Array.isArray(dns?.Answer)
            ? dns.Answer.filter((answer: any) => answer?.type === 1 && typeof answer.data === "string")
                .map((answer: any) => answer.data)
                .filter((ip: string) => /^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip) &&
                  ip.split(".").every(part => Number(part) >= 0 && Number(part) <= 255) &&
                  !/^(10\.|127\.|169\.254\.|192\.168\.|0\.)/.test(ip) &&
                  !/^172\.(1[6-9]|2\d|3[01])\./.test(ip) &&
                  !/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip))
            : [];
          if (!addresses.length) return json({ ok: false, error: "No public IPv4 address found for gateway" }, 502);
          return json({ ok: true, host, addresses: Array.from(new Set(addresses)) });
        }

        if (url.pathname === "/v1/store/products" && request.method === "GET") {
          const catalog = await hproxy(env, "/products");
          const products = items(catalog, "products").filter((p: any) =>
            p?.family === "mobile" && p?.shape === "gateway_gb" && p?.delivery === "lines" && p?.state === "active"
          );
          return json({ ok: true, products });
        }

        if (url.pathname === "/v1/store/quote" && request.method === "GET") {
          const productId = url.searchParams.get("productId") || "";
          const quantity = Number(url.searchParams.get("quantity"));
          if (!/^[a-zA-Z0-9_-]{1,80}$/.test(productId) || !Number.isInteger(quantity) || quantity < 1 || quantity > 5000) {
            return json({ ok: false, error: "Invalid product or quantity" }, 400);
          }
          const catalog = await hproxy(env, "/products");
          const product = items(catalog, "products").find((p: any) =>
            p?.id === productId && p?.family === "mobile" && p?.shape === "gateway_gb" && p?.delivery === "lines" && p?.state === "active"
          );
          if (!product) return json({ ok: false, error: "Mobile GB plan unavailable" }, 404);
          const quote = await hproxy(env, `/products/${encodeURIComponent(productId)}/price?quantity=${quantity}`);
          return json({ ok: true, product, quote });
        }

        if (url.pathname === "/v1/store/orders" && request.method === "POST") {
          if (env.SALES_ENABLED !== "true") {
            return json({ ok: false, error: "BODEX sales are disabled until customer payment and balance controls are configured" }, 503);
          }
          const input = await bodyJson(request);
          const productId = String(input.productId || "");
          const quantity = Number(input.quantity);
          const requestId = String(input.requestId || "");
          if (!/^[a-zA-Z0-9_-]{1,80}$/.test(productId) || !Number.isInteger(quantity) || quantity < 1 || quantity > 5000 ||
              !/^[a-zA-Z0-9_-]{8,100}$/.test(requestId)) {
            return json({ ok: false, error: "Invalid order details" }, 400);
          }
          const catalog = await hproxy(env, "/products");
          const product = items(catalog, "products").find((p: any) =>
            p?.id === productId && p?.family === "mobile" && p?.shape === "gateway_gb" && p?.delivery === "lines" && p?.state === "active"
          );
          if (!product || quantity < Number(product.minQuantity || 1) || quantity > Number(product.maxQuantity || 5000)) {
            return json({ ok: false, error: "This Mobile package is not available" }, 400);
          }
          // Never trust a price supplied by the APK. Quote the exact SKU/quantity server-side.
          const quote = await hproxy(env, `/products/${encodeURIComponent(productId)}/price?quantity=${quantity}`);
          const expected = Number(quote?.amountCents ?? quote?.data?.amountCents);
          if (!Number.isSafeInteger(expected) || expected < 1) {
            return json({ ok: false, error: "HProxy did not return a valid server price" }, 502);
          }
          const result = await hproxy(env, "/orders", {
            method: "POST", idempotencyKey: requestId,
            body: { product_id: productId, quantity, method: "wallet", expected_amount_cents: expected }
          });
          // The supplier charges the BODEX owner's wallet. Tag the resulting plan
          // with the authenticated BODEX user so it is never shown to another buyer.
          const planId = findPlanId(result);
          let planAssigned = false;
          if (planId) {
            await hproxy(env, `/plans/${encodeURIComponent(planId)}`, {
              method: "PATCH", body: { label: `bdx_${user.id}` }
            });
            planAssigned = true;
          }
          return json({ ok: true, order: result, planAssigned });
        }

        if (url.pathname === "/v1/store/orders" && request.method === "GET") {
          const orders = await hproxy(env, "/orders?limit=50&offset=0");
          return json({ ok: true, orders });
        }

        const orderMatch = url.pathname.match(/^\/v1\/store\/orders\/([a-zA-Z0-9_-]{1,100})$/);
        if (orderMatch && request.method === "GET") {
          const order = await hproxy(env, `/orders/${encodeURIComponent(orderMatch[1])}`);
          return json({ ok: true, order });
        }

        if (url.pathname === "/v1/plans" && request.method === "GET") {
          const payload = await hproxy(env, "/plans?status=all");
          const ownerLabel = `bdx_${user.id}`;
          const plans = items(payload, "plans").filter((p: any) => p?.label === ownerLabel);
          return json({ ok: true, plans });
        }

        const planMatch = url.pathname.match(/^\/v1\/plans\/([a-zA-Z0-9_-]{1,100})$/);
        if (planMatch && request.method === "GET") {
          const plan = await hproxy(env, `/plans/${encodeURIComponent(planMatch[1])}`);
          if (plan?.label !== `bdx_${user.id}` && plan?.data?.label !== `bdx_${user.id}`) {
            return json({ ok: false, error: "Plan not found for this BODEX account" }, 404);
          }
          return json({ ok: true, plan });
        }

        const generateMatch = url.pathname.match(/^\/v1\/plans\/([a-zA-Z0-9_-]{1,100})\/generate$/);
        if (generateMatch && request.method === "POST") {
          const input = await bodyJson(request);
          const country = String(input.country || "").toUpperCase();
          const stickyMinutes = input.stickyMinutes === null || input.stickyMinutes === undefined ? undefined : Number(input.stickyMinutes);
          if (!/^[A-Z]{2}$/.test(country) || (stickyMinutes !== undefined && (!Number.isInteger(stickyMinutes) || stickyMinutes < 3 || stickyMinutes > 1440))) {
            return json({ ok: false, error: "Invalid country or sticky duration" }, 400);
          }
          const plan = await hproxy(env, `/plans/${encodeURIComponent(generateMatch[1])}`);
          const catalog = await hproxy(env, "/products");
          const mobileProductIds = items(catalog, "products")
            .filter((p: any) => p?.family === "mobile" && p?.shape === "gateway_gb" && p?.delivery === "lines")
            .map((p: any) => p.id);
          if ((plan?.label !== `bdx_${user.id}` && plan?.data?.label !== `bdx_${user.id}`) || !plan?.productId || !mobileProductIds.includes(plan.productId)) {
            return json({ ok: false, error: "Only HProxy Mobile plans are supported" }, 400);
          }
          const generated = await hproxy(env, `/plans/${encodeURIComponent(generateMatch[1])}/generate`, {
            method: "POST",
            body: { protocol: "socks5", country, ...(stickyMinutes ? { stickyMinutes } : {}) }
          });
          return json({ ok: true, generated });
        }

        return json({ ok: false, error: "Not found" }, 404);
      }

      if (!url.pathname.startsWith("/admin/")) return json({ error: "Not found" }, 404);
      if (!authorized(request, env)) return json({ error: "Unauthorized" }, 401);
      if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);

      if (url.pathname === "/admin/hproxy/status") {
        const account = await hproxy(env, "/me");
        const scopes = Array.isArray(account?.scopes) ? account.scopes : [];
        return json({ ok: true, supplier: "HProxy", scopes, accountMode: "standard_owner_wallet", resellerApprovalRequired: false, hasBuyScope: scopes.includes("buy"), salesEnabled: env.SALES_ENABLED === "true" });
      }
      if (url.pathname === "/admin/hproxy/wallet") {
        const wallet = await hproxy(env, "/wallet");
        return json({ ok: true, wallet });
      }
      if (url.pathname === "/admin/hproxy/mobile-products") {
        const catalog = await hproxy(env, "/products");
        const products = items(catalog, "products").filter((p: any) =>
          p?.family === "mobile" && p?.shape === "gateway_gb" && p?.delivery === "lines"
        );
        return json({ ok: true, products });
      }
      if (url.pathname === "/admin/hproxy/plans") {
        const payload = await hproxy(env, "/plans?status=all");
        return json({ ok: true, plans: items(payload, "plans") });
      }
      return json({ error: "Not found" }, 404);
    } catch (error) {
      return failure(error);
    }
  }
};
