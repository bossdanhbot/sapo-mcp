#!/usr/bin/env node
// MCP server (stdio) đọc số liệu cửa hàng Sapo. Chỉ đọc: không có công cụ nào tạo, sửa hay xóa dữ liệu.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { Sapo, loadConfig, dayRange, today, slimOrder, slimProduct, slimVariant, slimCustomer, summarize, localTime } from "./sapo.js";

const cfg = loadConfig();
const sapo = new Sapo(cfg);
const tz = cfg.tzHours;
const server = new McpServer({ name: "sapo-mcp", version: "0.1.0" });

const ok = (data) => ({ content: [{ type: "text", text: JSON.stringify(data, null, 1) }] });
const fail = (e) => ({ isError: true, content: [{ type: "text", text: String(e?.message || e) }] });
const tool = (name, description, inputSchema, fn) =>
  server.registerTool(name, { description, inputSchema, annotations: { readOnlyHint: true, openWorldHint: true } }, async (args) => {
    try { return ok(await fn(args)); } catch (e) { return fail(e); }
  });

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("Ngày dạng YYYY-MM-DD theo giờ cửa hàng");
const dayOpt = day.optional();
const limit = z.number().int().min(1).max(250).default(50).describe("Số dòng mỗi trang (tối đa 250)");
const page = z.number().int().min(1).default(1).describe("Trang, bắt đầu từ 1");

tool("sapo_store_info", "Thông tin cửa hàng Sapo và danh sách kho/chi nhánh. Dùng để kiểm tra kết nối.", {}, async () => {
  const [{ store }, { locations }] = await Promise.all([sapo.get("store.json"), sapo.get("locations.json")]);
  return {
    store: { name: store.name, domain: store.domain || store.sapo_domain, plan: store.plan_display_name || store.plan_name, currency: store.currency, timezone: store.timezone },
    locations: (locations || []).map((l) => ({ id: l.id, name: l.name, code: l.code, status: l.status, default: l.default_location, province: l.province })),
  };
});

tool("sapo_sales_summary",
  "Tổng hợp doanh số trong khoảng ngày: số đơn, đơn hủy, doanh thu, theo kênh bán, theo ngày, sản phẩm bán chạy. Doanh thu là giá sau giảm giá của shop, chưa trừ phí sàn. Mặc định hôm nay. Khoảng dài sẽ chậm; nếu `truncated` là true thì kết quả chưa đủ, hãy chia nhỏ khoảng ngày.",
  { from: dayOpt, to: dayOpt, top_products: z.number().int().min(0).max(100).default(20).describe("Số sản phẩm bán chạy trả về") },
  async ({ from, to, top_products }) => {
    const f = from || today(tz), t = to || from || today(tz);
    const rng = dayRange(f, t, tz);
    const { items, truncated } = await sapo.getAll("orders.json", "orders", { created_on_min: rng.created_on_min, created_on_max: rng.created_on_max });
    return { from: f, to: t, truncated, orders_read: items.length, ...summarize(items, tz, top_products) };
  });

tool("sapo_orders",
  "Danh sách đơn hàng (mới nhất trước), lọc theo khoảng ngày tạo, trạng thái và kênh bán. Tìm theo mã đơn bằng `query`.",
  {
    from: dayOpt, to: dayOpt,
    query: z.string().optional().describe("Mã đơn (ví dụ mã đơn Shopee/TikTok) hoặc từ khóa"),
    cancelled: z.boolean().optional().describe("true: chỉ đơn hủy"),
    financial_status: z.enum(["pending", "paid", "partially_paid", "refunded", "partially_refunded", "voided"]).optional(),
    fulfillment_status: z.enum(["fulfilled", "partial"]).optional(),
    source: z.string().optional().describe("Kênh bán, ví dụ shopee, tiktokshop, lazada, pos, web. Lọc trên trang đã đọc, nên trang trả về có thể ít hơn `limit`."),
    limit, page,
  },
  async ({ from, to, query, cancelled, financial_status, fulfillment_status, source, limit, page }) => {
    const params = { limit, page, query, financial_status, fulfillment_status };
    if (cancelled) params.status = "cancelled";
    if (from || to) Object.assign(params, (({ created_on_min, created_on_max }) => ({ created_on_min, created_on_max }))(dayRange(from || to, to || from, tz)));
    let orders = (await sapo.get("orders.json", params)).orders || [];
    const read = orders.length;
    if (source) orders = orders.filter((o) => String(o.source_name || "").toLowerCase().includes(source.toLowerCase()));
    return { page, read, has_more: read === limit, orders: orders.map((o) => slimOrder(o, tz)) };
  });

tool("sapo_order", "Chi tiết một đơn hàng: sản phẩm, giảm giá, vận chuyển, người nhận. Truyền `id` (số nội bộ Sapo) hoặc `name` (mã đơn).",
  { id: z.union([z.number(), z.string()]).optional(), name: z.string().optional() },
  async ({ id, name }) => {
    if (!id && !name) throw new Error("Cần `id` hoặc `name`");
    let o;
    if (id) o = (await sapo.get(`orders/${encodeURIComponent(id)}.json`)).order;
    else {
      const found = (await sapo.get("orders.json", { query: name, limit: 5 })).orders || [];
      o = found.find((x) => x.name === name) || found[0];
      if (!o) throw new Error(`Không thấy đơn ${name}`);
    }
    return slimOrder(o, tz, { withItems: true, withCustomer: true });
  });

tool("sapo_products", "Tìm sản phẩm theo tên/SKU, trả về các phân loại kèm giá và tồn kho tổng. Bỏ `query` để liệt kê.",
  { query: z.string().optional(), limit: limit.default(20), page },
  async ({ query, limit, page }) => {
    const [list, count] = await Promise.all([sapo.get("products.json", { query, limit, page }), sapo.get("products/count.json", { query })]);
    return { total: count.count, page, products: (list.products || []).map(slimProduct) };
  });

tool("sapo_stock", "Tồn kho của một SKU theo từng kho: tồn thực (on_hand), có thể bán (available), đang giữ cho đơn (committed), đang về (incoming).",
  { sku: z.string().describe("Mã SKU chính xác") },
  async ({ sku }) => {
    const variants = ((await sapo.get("variants.json", { sku, limit: 10 })).variants || []).filter((v) => String(v.sku).toLowerCase() === sku.toLowerCase());
    if (!variants.length) throw new Error(`Không thấy SKU ${sku}`);
    const { locations } = await sapo.get("locations.json");
    const locName = new Map((locations || []).map((l) => [l.id, l.name]));
    const out = [];
    for (const v of variants) {
      const levels = (await sapo.get("inventory_levels.json", { inventory_item_ids: v.inventory_item_id, limit: 250 })).inventory_levels || [];
      out.push({ ...slimVariant(v), levels: levels.map((l) => ({ location: locName.get(l.location_id) || l.location_id, on_hand: l.on_hand, available: l.available, committed: l.committed, incoming: l.incoming })) });
    }
    return out;
  });

tool("sapo_customers", "Tìm khách hàng theo tên, số điện thoại hoặc email. Trả về số đơn và tổng chi tiêu.",
  { query: z.string().min(2).describe("Tên, số điện thoại hoặc email"), limit: limit.default(20), page },
  async ({ query, limit, page }) => {
    const [list, count] = await Promise.all([sapo.get("customers.json", { query, limit, page }), sapo.get("customers/count.json", { query })]);
    return { total: count.count, page, customers: (list.customers || []).map((c) => slimCustomer(c, tz)) };
  });

tool("sapo_returns", "Danh sách đơn trả hàng tạo trong khoảng ngày (mặc định hôm nay), kèm trạng thái hoàn tiền và nhập lại kho.",
  { from: dayOpt, to: dayOpt, limit, page },
  async ({ from, to, limit, page }) => {
    const f = from || today(tz), t = to || from || today(tz);
    const rng = dayRange(f, t, tz);
    const list = (await sapo.get("order_returns.json", { created_on_min: rng.created_on_min, created_on_max: rng.created_on_max, limit, page })).order_returns || [];
    return {
      from: f, to: t, page, has_more: list.length === limit,
      returns: list.map((r) => ({ id: r.id, name: r.name, order_id: r.order_id, source: r.order_source || null, created: localTime(r.created_on, tz), status: r.status, refund_status: r.refund_status, restock_status: r.restock_status, total_price: r.total_price, total_quantity: r.total_quantity, note: r.note || null, items: (r.line_items || []).map((l) => ({ sku: l.sku, name: l.name, quantity: l.quantity })) })),
    };
  });

if (cfg.missing.length) console.error(`[sapo-mcp] Thiếu biến môi trường: ${cfg.missing.join(", ")}. Các công cụ sẽ báo lỗi cho tới khi cấu hình xong.`);
await server.connect(new StdioServerTransport());
