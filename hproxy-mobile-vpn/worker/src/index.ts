export interface D1Result { meta?: { changes?: number }; }
export interface D1PreparedStatement {
  first<T = any>(): Promise<T | null>;
  all<T = any>(): Promise<{ results?: T[] }>;
  run(): Promise<D1Result>;
}
export interface D1Statement {
  bind(...values: unknown[]): D1PreparedStatement;
}
export interface D1Database {
  prepare(query: string): D1Statement;
  batch<T = D1Result>(statements: D1PreparedStatement[]): Promise<T[]>;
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
      "cache-control": "no-store",
      "access-control-allow-origin": "*"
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

async function walletBalance(env: Env, userId: string): Promise<number> {
  const row = await env.DB.prepare(
    "SELECT COALESCE(SUM(amount_cents),0) AS balance FROM wallet_transactions WHERE user_id = ?"
  ).bind(userId).first<{ balance: number }>();
  return Number(row?.balance || 0);
}

async function addWalletEntry(env: Env, entry: {
  id: string; userId: string; amount: number; kind: string; source: string; reference: string; note?: string
}): Promise<boolean> {
  const result = await env.DB.prepare(
    "INSERT OR IGNORE INTO wallet_transactions (id,user_id,amount_cents,kind,source,reference,note,created_at) VALUES (?,?,?,?,?,?,?,?)"
  ).bind(entry.id,entry.userId,entry.amount,entry.kind,entry.source,entry.reference,entry.note || null,Date.now()).run();
  return Number(result?.meta?.changes || 0) === 1;
}

async function mobileProductAndQuote(env: Env, productId: string, quantity: number): Promise<{ product: any; cost: number }> {
  const catalog = await hproxy(env, "/products");
  const product = items(catalog, "products").find((p: any) =>
    p?.id === productId && p?.family === "mobile" && p?.shape === "gateway_gb" &&
    p?.delivery === "lines" && p?.state === "active"
  );
  if (!product || quantity < Number(product.minQuantity || 1) || quantity > Number(product.maxQuantity || 5000)) {
    throw Object.assign(new Error("This Mobile package is not available"), { status: 400 });
  }
  const quote = await hproxy(env, `/products/${encodeURIComponent(productId)}/price?quantity=${quantity}`);
  const cost = Number(quote?.amountCents ?? quote?.data?.amountCents);
  if (!Number.isSafeInteger(cost) || cost < 1) throw Object.assign(new Error("HProxy did not return a valid server price"), { status: 502 });
  return { product, cost };
}

async function placeSupplierOrder(env: Env, userId: string, productId: string, quantity: number, requestId: string): Promise<any> {
  const prior = await env.DB.prepare("SELECT * FROM store_orders WHERE request_id = ?")
    .bind(requestId).first<any>();
  if (prior) {
    if (prior.user_id !== userId) throw Object.assign(new Error("Order request ID conflict"), { status: 409 });
    if (prior.status === "completed") return { order: prior.supplier_order_json ? JSON.parse(prior.supplier_order_json) : {}, planAssigned: Boolean(prior.plan_id), replay: true };
    throw Object.assign(new Error("This order is already being processed or needs supplier reconciliation"), { status: 409 });
  }
  const { cost } = await mobileProductAndQuote(env, productId, quantity);
  const now = Date.now();
  const debitId = crypto.randomUUID();
  const reservation = await env.DB.batch([
    env.DB.prepare("INSERT INTO store_orders (request_id,user_id,product_id,quantity,cost_cents,status,created_at,updated_at) VALUES (?,?,?,?,?,'reserved',?,?)")
      .bind(requestId,userId,productId,quantity,cost,now,now),
    env.DB.prepare(
      "INSERT INTO wallet_transactions (id,user_id,amount_cents,kind,source,reference,note,created_at) " +
      "SELECT ?,?,-?,'debit','mobile_plan_purchase',?,?,? " +
      "WHERE (SELECT COALESCE(SUM(amount_cents),0) FROM wallet_transactions WHERE user_id=?) >= ?"
    ).bind(debitId,userId,cost,`order:${requestId}`,`HProxy Mobile ${quantity} GB`,now,userId,cost)
  ]);
  if (Number(reservation?.[1]?.meta?.changes || 0) !== 1) {
    await env.DB.prepare("DELETE FROM store_orders WHERE request_id = ? AND status = 'reserved'").bind(requestId).run();
    throw Object.assign(new Error("رصيد BODEX غير كافٍ لهذه الباقة"), { status: 402 });
  }
  await env.DB.prepare("UPDATE store_orders SET status='processing',updated_at=? WHERE request_id=?")
    .bind(Date.now(),requestId).run();
  let result: any;
  try {
    result = await hproxy(env, "/orders", {
      method: "POST", idempotencyKey: requestId,
      body: { product_id: productId, quantity, method: "wallet", expected_amount_cents: cost }
    });
  } catch (error: any) {
    if (Number(error?.status) >= 400 && Number(error?.status) < 500) {
      await addWalletEntry(env,{id:crypto.randomUUID(),userId,amount:cost,kind:"refund",source:"supplier_order_refund",reference:`refund:${requestId}`,note:"HProxy rejected the order"});
      await env.DB.prepare("UPDATE store_orders SET status='failed',updated_at=? WHERE request_id=?").bind(Date.now(),requestId).run();
    } else {
      await env.DB.prepare("UPDATE store_orders SET status='supplier_unknown',updated_at=? WHERE request_id=?").bind(Date.now(),requestId).run();
    }
    throw error;
  }
  const planId = findPlanId(result);
  if (!planId) {
    await env.DB.prepare("UPDATE store_orders SET status='supplier_unknown',supplier_order_json=?,updated_at=? WHERE request_id=?")
      .bind(JSON.stringify(result),Date.now(),requestId).run();
    throw Object.assign(new Error("HProxy accepted the order but did not return a plan ID; admin reconciliation required"), { status: 502 });
  }
  try {
    await hproxy(env, `/plans/${encodeURIComponent(planId)}`, {
      method: "PATCH", body: { label: `bdx_${userId}` }
    });
  } catch (error) {
    await env.DB.prepare("UPDATE store_orders SET status='supplier_unknown',supplier_order_json=?,plan_id=?,updated_at=? WHERE request_id=?")
      .bind(JSON.stringify(result),planId,Date.now(),requestId).run();
    throw Object.assign(new Error("Supplier order succeeded but customer ownership tagging failed; admin reconciliation required"), { status: 502 });
  }
  await env.DB.prepare("UPDATE store_orders SET status='completed',supplier_order_json=?,plan_id=?,updated_at=? WHERE request_id=?")
    .bind(JSON.stringify(result),planId,Date.now(),requestId).run();
  return { order: result, planAssigned: true, planId, costCents: cost };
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
        "access-control-allow-headers": "authorization,content-type,idempotency-key",
        "access-control-max-age": "86400"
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

        if (url.pathname === "/v1/wallet" && request.method === "GET") {
          const balanceCents = await walletBalance(env,user.id);
          const history = await env.DB.prepare(
            "SELECT id,amount_cents,kind,source,reference,note,created_at FROM wallet_transactions WHERE user_id=? ORDER BY created_at DESC LIMIT 50"
          ).bind(user.id).all<any>();
          return json({ok:true,balanceCents,transactions:history.results || []});
        }

        if (url.pathname === "/v1/payments/intents" && request.method === "POST") {
          const input = await bodyJson(request);
          const purpose = String(input.purpose || "");
          const provider = String(input.provider || "");
          if (!["topup","purchase"].includes(purpose) || !["sham_cash","nowpayments"].includes(provider)) {
            return json({ok:false,error:"Invalid payment purpose or provider"},400);
          }
          let amount = Number(input.amountCents);
          let productId: string | null = null;
          let quantity: number | null = null;
          if (purpose === "purchase") {
            if (env.SALES_ENABLED !== "true") return json({ok:false,error:"Direct package sales are not enabled yet"},503);
            productId = String(input.productId || "");
            quantity = Number(input.quantity);
            if (!/^[a-zA-Z0-9_-]{1,80}$/.test(productId) || !Number.isInteger(quantity) || quantity < 1 || quantity > 5000) {
              return json({ok:false,error:"Invalid Mobile package"},400);
            }
            const priced = await mobileProductAndQuote(env,productId,quantity);
            amount = priced.cost;
          }
          if (!Number.isSafeInteger(amount) || amount < 100 || amount > 100000000) {
            return json({ok:false,error:"Payment amount is outside allowed limits"},400);
          }
          const id = crypto.randomUUID().replace(/-/g,"");
          const reference = String(input.customerReference || "").trim().slice(0,120) || null;
          await env.DB.prepare(
            "INSERT INTO payment_intents (id,user_id,purpose,provider,amount_cents,product_id,quantity,customer_reference,status,created_at) VALUES (?,?,?,?,?,?,?,?, 'pending',?)"
          ).bind(id,user.id,purpose,provider,amount,productId,quantity,reference,Date.now()).run();
          return json({ok:true,intent:{id,purpose,provider,amountCents:amount,status:"pending"},
            instructions:provider==="sham_cash"?"أرسل المبلغ إلى وسيلة Sham Cash المعتمدة لدى BODEX، ثم احتفظ برقم العملية.":"أكمل الدفع وفق تعليمات NOWPayments التي يزودك بها BODEX، ثم احتفظ بمعرّف العملية.",
            verification:"manual_admin_review"},201);
        }

        if (url.pathname === "/v1/payment-intents" && request.method === "GET") {
          const rows = await env.DB.prepare(
            "SELECT id,purpose,provider,amount_cents,product_id,quantity,customer_reference,status,created_at,reviewed_at FROM payment_intents WHERE user_id=? ORDER BY created_at DESC LIMIT 30"
          ).bind(user.id).all<any>();
          return json({ok:true,intents:rows.results || []});
        }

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
          if (env.SALES_ENABLED !== "true") return json({ok:false,error:"BODEX sales are disabled until payment controls are tested"},503);
          const input = await bodyJson(request);
          const productId = String(input.productId || "");
          const quantity = Number(input.quantity);
          const requestId = String(input.requestId || "");
          if (!/^[a-zA-Z0-9_-]{1,80}$/.test(productId) || !Number.isInteger(quantity) || quantity < 1 || quantity > 5000 ||
              !/^[a-zA-Z0-9_-]{8,100}$/.test(requestId)) return json({ok:false,error:"Invalid order details"},400);
          const placed = await placeSupplierOrder(env,user.id,productId,quantity,requestId);
          return json({ok:true,...placed});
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
      if (url.pathname === "/admin/payments" && request.method === "GET") {
        const rows = await env.DB.prepare(
          "SELECT p.*,u.email FROM payment_intents p JOIN users u ON u.id=p.user_id WHERE p.status='pending' ORDER BY p.created_at ASC LIMIT 100"
        ).bind().all<any>();
        return json({ok:true,payments:rows.results || []});
      }
      if (url.pathname === "/admin/payments/review" && request.method === "POST") {
        const input = await bodyJson(request);
        const intentId = String(input.intentId || "");
        const decision = String(input.decision || "");
        const note = String(input.note || "").slice(0,500);
        if (!/^[a-f0-9]{32}$/.test(intentId) || !["confirm","reject"].includes(decision)) {
          return json({ok:false,error:"Invalid payment review"},400);
        }
        const intent = await env.DB.prepare("SELECT * FROM payment_intents WHERE id=?").bind(intentId).first<any>();
        if (!intent) return json({ok:false,error:"Payment intent not found"},404);
        if (intent.status !== "pending") return json({ok:false,error:"Payment intent already reviewed"},409);
        if (decision === "confirm" && intent.purpose === "purchase" && env.SALES_ENABLED !== "true") {
          return json({ok:false,error:"Direct package fulfillment is disabled until acceptance tests pass"},503);
        }
        const status = decision === "confirm" ? "confirmed" : "rejected";
        // Commit the payment state and its wallet credit atomically. If the Worker
        // is interrupted, a confirmed payment can never be left without its credit.
        const creditReference = intent.purpose === "topup"
          ? `payment:${intentId}`
          : `direct-payment:${intentId}`;
        const creditNote = intent.purpose === "topup"
          ? "Admin-confirmed customer top-up"
          : "Admin-confirmed direct package payment";
        const statements = [
          env.DB.prepare("UPDATE payment_intents SET status=?,admin_note=?,reviewed_at=? WHERE id=? AND status='pending'")
            .bind(status,note,Date.now(),intentId)
        ];
        if (decision === "confirm") {
          statements.push(env.DB.prepare(
            "INSERT OR IGNORE INTO wallet_transactions (id,user_id,amount_cents,kind,source,reference,note,created_at) " +
            "VALUES (?,?,?,'credit',?,?,?,?)"
          ).bind(crypto.randomUUID(),intent.user_id,intent.amount_cents,intent.provider,creditReference,creditNote,Date.now()));
        }
        const committed = await env.DB.batch(statements);
        if (Number(committed?.[0]?.meta?.changes || 0) !== 1) {
          return json({ok:false,error:"Payment intent already reviewed"},409);
        }
        if (decision === "confirm" && intent.purpose === "purchase") {
          // The verified direct payment is credited atomically above. The normal
          // order path reserves/debits it; on supplier failure it remains refundable
          // as wallet balance or an explicit supplier-order refund.
          const placed = await placeSupplierOrder(env,intent.user_id,intent.product_id,intent.quantity,`pay_${intentId}`);
          return json({ok:true,status,order:placed});
        }
        return json({ok:true,status});
      }
      if (url.pathname === "/admin/wallet/credit" && request.method === "POST") {
        const input = await bodyJson(request);
        const userId = String(input.userId || "");
        const amount = Number(input.amountCents);
        const reference = String(input.reference || "").trim();
        if (!/^[a-f0-9]{32}$/.test(userId) || !Number.isSafeInteger(amount) || amount < 1 ||
            !/^[a-zA-Z0-9_-]{6,100}$/.test(reference)) return json({ok:false,error:"Invalid wallet credit"},400);
        const userExists = await env.DB.prepare("SELECT id FROM users WHERE id=?").bind(userId).first();
        if (!userExists) return json({ok:false,error:"Customer not found"},404);
        const added = await addWalletEntry(env,{id:crypto.randomUUID(),userId,amount,kind:"credit",source:"admin_manual",
          reference:`admin:${reference}`,note:String(input.note || "").slice(0,300)});
        if (!added) return json({ok:false,error:"This credit reference was already used"},409);
        return json({ok:true,balanceCents:await walletBalance(env,userId)});
      }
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
