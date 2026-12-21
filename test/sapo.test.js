import test from "node:test";
import assert from "node:assert/strict";
import { dayRange, localTime, summarize, slimOrder, loadConfig } from "../src/sapo.js";

test("dayRange đổi ngày giờ Việt Nam sang UTC", () => {
  const r = dayRange("2026-12-20", "2026-12-20", 7);
  assert.equal(r.created_on_min, "2026-12-19T17:00:00Z");
  assert.equal(r.created_on_max, "2026-12-20T16:59:59Z");
  assert.throws(() => dayRange("20/12/2026", "2026-12-20", 7));
  assert.throws(() => dayRange("2026-12-21", "2026-12-20", 7));
});

test("localTime", () => {
  assert.equal(localTime("2026-12-21T04:11:18Z", 7), "2026-12-21 11:11");
  assert.equal(localTime(null, 7), null);
});

test("summarize bỏ đơn hủy và gộp theo kênh, SKU", () => {
  const orders = [
    { created_on: "2026-12-20T02:00:00Z", source_name: "shopee", total_price: 100, total_discounts: 10, line_items: [{ sku: "A", name: "a", quantity: 2, discounted_total: 100 }] },
    { created_on: "2026-12-20T03:00:00Z", source_name: "tiktokshop", total_price: 50, line_items: [{ sku: "A", name: "a", quantity: 1, price: 50 }] },
    { created_on: "2026-12-20T04:00:00Z", source_name: "shopee", total_price: 999, cancelled_on: "2026-12-20T05:00:00Z", line_items: [] },
  ];
  const s = summarize(orders, 7);
  assert.equal(s.orders, 2);
  assert.equal(s.cancelled, 1);
  assert.equal(s.revenue, 150);
  assert.equal(s.units, 3);
  assert.deepEqual(s.by_source.map((x) => x.source), ["shopee", "tiktokshop"]);
  assert.deepEqual(s.top_products[0], { sku: "A", name: "a", quantity: 3, revenue: 150, orders: 2 });
});

test("slimOrder đánh dấu đơn hủy", () => {
  const o = slimOrder({ id: 1, name: "X", status: "closed", cancelled_on: "2026-12-20T05:00:00Z", line_items: [] }, 7);
  assert.equal(o.status, "cancelled");
});

test("loadConfig báo thiếu biến và chuẩn hóa tên cửa hàng", () => {
  assert.deepEqual(loadConfig({}).missing, ["SAPO_STORE", "SAPO_API_KEY", "SAPO_API_SECRET"]);
  assert.equal(loadConfig({ SAPO_STORE: "https://abc.mysapo.net/admin", SAPO_API_KEY: "k", SAPO_API_SECRET: "s" }).store, "abc");
});
