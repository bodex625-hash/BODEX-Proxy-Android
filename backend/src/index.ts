export interface Env {
  DB: D1Database;
  ADMIN_TOKEN: string;
  PROXY_SELLER_API_KEY?: string;
  HPROXY_API_KEY?: string;
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function isAdmin(request: Request, env: Env): boolean {
  const supplied = request.headers.get("authorization") || "";
  return Boolean(env.ADMIN_TOKEN) && safeEqual(supplied, `Bearer ${env.ADMIN_TOKEN}`);
}
async function hproxyGet(env: Env, path: string): Promise<any> {
  if (!env.HPROXY_API_KEY) throw new Error("HPROXY_API_KEY is not configured");
  const response = await fetch(`https://hproxy.com/api/v1${path}`, {
    headers: { "X-API-Key": env.HPROXY_API_KEY, accept: "application/json" }
  });
  const body: any = await response.json().catch(() => null);
  if (!response.ok) throw new Error(body?.error?.message || body?.message || `HProxy HTTP ${response.status}`);
  return body;
}
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "BODEX Mobile Proxy API", stage: "hproxy-readonly" });
    }
    if (url.pathname.startsWith("/admin/")) {
      if (!isAdmin(request, env)) return json({ error: "Unauthorized" }, 401);
      if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
      if (url.pathname === "/admin/hproxy/status") {
        if (!env.HPROXY_API_KEY) return json({ error: "HPROXY_API_KEY is not configured" }, 503);
        try {
          const me = await hproxyGet(env, "/me");
          return json({ ok: true, supplier: "HProxy", userId: me.userId, scopes: me.scopes || [] });
        } catch (e) {
          return json({ ok: false, error: e instanceof Error ? e.message : "HProxy request failed" }, 502);
        }
      }
      if (url.pathname === "/admin/hproxy/products") {
        try {
          const data = await hproxyGet(env, "/products");
          const products = Array.isArray(data) ? data : (data.products || data.data || []);
          return json({ ok: true, products });
        } catch (e) {
          return json({ ok: false, error: e instanceof Error ? e.message : "HProxy request failed" }, 502);
        }
      }
      if (url.pathname === "/admin/hproxy/plans") {
        try {
          const data = await hproxyGet(env, "/plans?status=all");
          const plans = Array.isArray(data) ? data : (data.plans || data.data || []);
          const safePlans = plans.map((p: any) => ({
            id: p.id, productId: p.productId, product: p.product, status: p.status,
            dataGbTotal: p.dataGbTotal, dataGbRemaining: p.dataGbRemaining,
            label: p.label, createdAt: p.createdAt, updatedAt: p.updatedAt
          }));
          return json({ ok: true, plans: safePlans });
        } catch (e) {
          return json({ ok: false, error: e instanceof Error ? e.message : "HProxy request failed" }, 502);
        }
      }
      return json({ error: "Not found" }, 404);
    }
    return json({ error: "Not found" }, 404);
  }
};
