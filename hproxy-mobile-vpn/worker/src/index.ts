export interface Env {
  HPROXY_API_KEY: string;
  ADMIN_TOKEN: string;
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
  return safeEqual(
    request.headers.get("authorization") || "",
    `Bearer ${env.ADMIN_TOKEN || ""}`
  ) && Boolean(env.ADMIN_TOKEN);
}

async function hproxy(env: Env, path: string): Promise<any> {
  if (!env.HPROXY_API_KEY) throw new Error("HPROXY_API_KEY is not configured");
  const response = await fetch(`https://hproxy.com/api/v1${path}`, {
    headers: { "X-API-Key": env.HPROXY_API_KEY, accept: "application/json" }
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(payload?.error?.message || payload?.message || `HProxy HTTP ${response.status}`);
  }
  return payload;
}

function items(payload: any, key: string): any[] {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.[key])) return payload[key];
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.data?.[key])) return payload.data[key];
  return [];
}

function failure(error: unknown) {
  return json({ ok: false, error: error instanceof Error ? error.message : "HProxy request failed" }, 502);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "BODEX HProxy Mobile API", supplier: "HProxy", mode: "read-only" });
    }
    if (!url.pathname.startsWith("/admin/")) return json({ error: "Not found" }, 404);
    if (!authorized(request, env)) return json({ error: "Unauthorized" }, 401);
    if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);

    try {
      if (url.pathname === "/admin/hproxy/status") {
        const account = await hproxy(env, "/me");
        const scopes = Array.isArray(account?.scopes) ? account.scopes : [];
        return json({
          ok: true,
          supplier: "HProxy",
          userId: account?.userId ?? null,
          scopes,
          resellerApproved: scopes.includes("act_as_reseller_customer")
        });
      }

      if (url.pathname === "/admin/hproxy/mobile-products") {
        const catalog = await hproxy(env, "/products");
        const products = items(catalog, "products").filter((p: any) =>
          p?.family === "mobile" && p?.shape === "gateway_gb" && p?.delivery === "lines"
        );
        return json({
          ok: true,
          products: products.map((p: any) => ({
            id: p.id,
            name: p.name ?? p.title ?? p.id,
            family: p.family,
            shape: p.shape,
            delivery: p.delivery,
            state: p.state,
            unit: p.unit,
            minQuantity: p.minQuantity,
            maxQuantity: p.maxQuantity,
            howTo: p.howTo,
            generate: p.generate
          }))
        });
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
