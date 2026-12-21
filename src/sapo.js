// Lớp gọi Sapo Admin API (chỉ đọc). Xác thực Basic bằng API key + secret của Private App.
const PAGE = 250;

export function loadConfig(env = process.env) {
  const store = (env.SAPO_STORE || "").trim().replace(/^https?:\/\//, "").replace(/\.mysapo\.net.*$/, "");
  const apiKey = (env.SAPO_API_KEY || "").trim();
  const apiSecret = (env.SAPO_API_SECRET || "").trim();
  const missing = [["SAPO_STORE", store], ["SAPO_API_KEY", apiKey], ["SAPO_API_SECRET", apiSecret]].filter(([, v]) => !v).map(([k]) => k);
  const tzHours = Number(env.SAPO_TZ_OFFSET_HOURS ?? 7);
  const maxPages = Math.max(1, Number(env.SAPO_MAX_PAGES ?? 60));
  return { store, apiKey, apiSecret, missing, tzHours: Number.isFinite(tzHours) ? tzHours : 7, maxPages };
}

export class Sapo {
  constructor(cfg) {
    this.cfg = cfg;
    this.base = `https://${cfg.store}.mysapo.net/admin/`;
    this.headers = {
      Authorization: "Basic " + Buffer.from(`${cfg.apiKey}:${cfg.apiSecret}`).toString("base64"),
      "User-Agent": "Mozilla/5.0 sapo-mcp/0.1", // Cloudflare chặn request không có User-Agent
      Accept: "application/json",
    };
  }

  async get(path, params = {}) {
    if (this.cfg.missing.length) throw new Error(`Chưa cấu hình: ${this.cfg.missing.join(", ")}`);
    const url = new URL(this.base + path);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    for (let attempt = 0; ; attempt++) {
      const r = await fetch(url, { headers: this.headers, signal: AbortSignal.timeout(60000) });
      if (r.status === 429 && attempt < 4) { await new Promise((res) => setTimeout(res, 1500 * (attempt + 1))); continue; }
      if (!r.ok) {
        const hint = r.status === 401 ? " (sai API key/secret)" : r.status === 403 ? " (Private App chưa được cấp quyền đọc mục này)" : r.status === 404 ? " (không tìm thấy, hoặc sai tên cửa hàng)" : "";
        throw new Error(`Sapo trả HTTP ${r.status}${hint} khi đọc ${path}`);
      }
      return r.json();
    }
  }

  /** Đọc nhiều trang; dừng ở maxPages. Trả {items, truncated}. */
  async getAll(path, key, params = {}, maxPages = this.cfg.maxPages) {
    const items = [];
    for (let page = 1; page <= maxPages; page++) {
      const batch = (await this.get(path, { ...params, limit: PAGE, page }))[key] || [];
      items.push(...batch);
      if (batch.length < PAGE) return { items, truncated: false };
    }
    return { items, truncated: true };
  }
}

// ---------- ngày giờ ----------
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** "YYYY-MM-DD" theo giờ cửa hàng -> khoảng UTC [đầu ngày from, cuối ngày to]. */
export function dayRange(from, to, tzHours) {
  if (!DAY.test(from) || !DAY.test(to)) throw new Error("Ngày phải theo dạng YYYY-MM-DD");
  const start = Date.parse(from + "T00:00:00Z") - tzHours * 3600e3;
  const end = Date.parse(to + "T00:00:00Z") - tzHours * 3600e3 + 86400e3 - 1000;
  if (!(end > start)) throw new Error("Ngày kết thúc phải bằng hoặc sau ngày bắt đầu");
  const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
  return { created_on_min: iso(start), created_on_max: iso(end), days: Math.round((end - start) / 86400e3) };
}

export function today(tzHours) {
  return new Date(Date.now() + tzHours * 3600e3).toISOString().slice(0, 10);
}

export function localTime(isoUtc, tzHours) {
  if (!isoUtc) return null;
  const ms = Date.parse(isoUtc);
  return Number.isFinite(ms) ? new Date(ms + tzHours * 3600e3).toISOString().slice(0, 16).replace("T", " ") : isoUtc;
}

// ---------- rút gọn dữ liệu trả về cho agent ----------
export const isCancelled = (o) => !!o.cancelled_on || o.status === "cancelled";

export function slimOrder(o, tzHours, { withItems = false, withCustomer = false } = {}) {
  const out = {
    id: o.id,
    name: o.name,
    created: localTime(o.created_on, tzHours),
    source: o.source_name || null,
    status: isCancelled(o) ? "cancelled" : o.status,
    financial_status: o.financial_status,
    fulfillment_status: o.fulfillment_status,
    total_price: o.total_price,
    total_discounts: o.total_discounts,
    items_quantity: (o.line_items || []).reduce((s, l) => s + (Number(l.quantity) || 0), 0),
  };
  if (isCancelled(o)) { out.cancelled = localTime(o.cancelled_on, tzHours); out.cancel_reason = o.cancel_reason || null; }
  if (withItems) {
    out.items = (o.line_items || []).map((l) => ({ sku: l.sku, name: l.name, quantity: l.quantity, price: l.price, total_discount: l.total_discount, discounted_total: l.discounted_total }));
    out.note = o.note || null;
    out.tags = o.tags || null;
    out.shipping = (o.shipping_lines || []).map((s) => ({ title: s.title, carrier: s.carrier_name || s.carrier, price: s.price }));
    out.fulfillments = (o.fulfillments || []).map((f) => ({ status: f.status, tracking_number: f.tracking_number, tracking_company: f.tracking_company, created: localTime(f.created_on, tzHours) }));
    out.total_shipping_price = o.total_shipping_price;
    out.total_refunded = o.total_refunded;
    out.return_status = o.return_status;
  }
  if (withCustomer) {
    const a = o.shipping_address || {};
    out.customer = { id: o.customer?.id ?? null, name: a.name || [o.customer?.last_name, o.customer?.first_name].filter(Boolean).join(" ") || null, phone: a.phone || o.phone || o.customer?.phone || null, province: a.province || null, district: a.district || null, address: a.address1 || null };
  }
  return out;
}

export function slimProduct(p) {
  return {
    id: p.id, name: p.name, vendor: p.vendor || null, product_type: p.product_type || null, status: p.status, tags: p.tags || null,
    variants: (p.variants || []).map(slimVariant),
  };
}

export function slimVariant(v) {
  return { variant_id: v.id, product_id: v.product_id, sku: v.sku, title: v.title, barcode: v.barcode || null, unit: v.unit || null, price: v.price, compare_at_price: v.compare_at_price, inventory_quantity: v.inventory_quantity, inventory_item_id: v.inventory_item_id };
}

export function slimCustomer(c, tzHours) {
  return { id: c.id, name: [c.last_name, c.first_name].filter(Boolean).join(" ") || null, phone: c.phone || c.default_address?.phone || null, email: c.email || null, orders_count: c.orders_count, total_spent: c.total_spent, last_order_name: c.last_order_name || null, province: c.default_address?.province || null, tags: c.tags || null, note: c.note || null, created: localTime(c.created_on, tzHours) };
}

/** Gộp doanh số từ danh sách đơn. Doanh thu = total_price của đơn không hủy (giá sau giảm giá của shop, chưa trừ phí sàn). */
export function summarize(orders, tzHours, topN = 20) {
  const bySource = new Map(), byDay = new Map(), bySku = new Map();
  let ok = 0, cancelled = 0, revenue = 0, discounts = 0, units = 0;
  const bump = (m, k, n, rev) => { const c = m.get(k) || { orders: 0, revenue: 0 }; c.orders += n; c.revenue += rev; m.set(k, c); };
  for (const o of orders) {
    if (isCancelled(o)) { cancelled++; continue; }
    const rev = Number(o.total_price) || 0;
    ok++; revenue += rev; discounts += Number(o.total_discounts) || 0;
    bump(bySource, o.source_name || "khác", 1, rev);
    bump(byDay, (localTime(o.created_on, tzHours) || "").slice(0, 10), 1, rev);
    for (const l of o.line_items || []) {
      const q = Number(l.quantity) || 0; units += q;
      const k = l.sku || l.name || "?";
      const c = bySku.get(k) || { sku: l.sku || null, name: l.name, quantity: 0, revenue: 0, orders: 0 };
      c.quantity += q; c.revenue += Number(l.discounted_total ?? (Number(l.price) || 0) * q) || 0; c.orders++;
      bySku.set(k, c);
    }
  }
  const round = (n) => Math.round(n);
  return {
    orders: ok, cancelled, revenue: round(revenue), total_discounts: round(discounts), units,
    average_order_value: ok ? round(revenue / ok) : 0,
    by_source: [...bySource].map(([source, v]) => ({ source, orders: v.orders, revenue: round(v.revenue) })).sort((a, b) => b.revenue - a.revenue),
    by_day: [...byDay].map(([day, v]) => ({ day, orders: v.orders, revenue: round(v.revenue) })).sort((a, b) => a.day.localeCompare(b.day)),
    top_products: [...bySku.values()].map((v) => ({ ...v, revenue: round(v.revenue) })).sort((a, b) => b.revenue - a.revenue).slice(0, topN),
  };
}
