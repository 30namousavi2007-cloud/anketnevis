// دیتابیس ساختگی در حافظه برای جدول‌های فاز ۴ (order_types, pricing_rules) و ستون‌های قیمت سفارش.
// نوع: MOCK (نه PostgreSQL واقعی). قفل‌ها (FOR SHARE/UPDATE) شبیه‌سازی نمی‌شوند؛ فقط محدودیت‌های مهم دیتابیس
// (ایندکس یکتای قاعده‌ی فعال، CHECKهای مبلغ) شبیه‌سازی می‌شوند. هیچ وابستگی npm ندارد.
const norm = (s) => s.replace(/\s+/g, ' ').trim();

function createPricingState({ applied = true } = {}) {
  return {
    applied, // آیا migration 003 اجرا شده؟ (false → to_regclass برابر null)
    types: [
      { code: 'digital', name_fa: 'نسخه‌ی دیجیتال', description_fa: '', requires_shipping: false, is_active: true, sort_order: 1, updated_at: new Date() },
      { code: 'print', name_fa: 'نسخه‌ی چاپی', description_fa: '', requires_shipping: true, is_active: true, sort_order: 2, updated_at: new Date() },
    ],
    rules: [
      { id: 1, order_type: 'digital', rule_type: 'price_limits', label_fa: 'محدوده‌ی دیجیتال', fee_amount: null, min_price: 1, max_price: 100000000, is_active: true, note: null },
      { id: 2, order_type: 'print', rule_type: 'price_limits', label_fa: 'محدوده‌ی چاپی', fee_amount: null, min_price: 1000, max_price: 100000000, is_active: true, note: null },
    ],
    nextRuleId: 3,
    queries: [],
  };
}

const dbErr = (code, message) => Object.assign(new Error(message), { code });

function checkRule(r) {
  if (r.rule_type === 'flat_fee') {
    if (!(Number.isInteger(r.fee_amount) && r.fee_amount >= 1 && r.fee_amount <= 10000000) || r.min_price != null || r.max_price != null) throw dbErr('23514', 'pricing_rules_shape');
  } else if (r.rule_type === 'price_limits') {
    if (r.fee_amount != null || !(Number.isInteger(r.min_price) && Number.isInteger(r.max_price) && r.min_price >= 1 && r.max_price <= 100000000 && r.min_price <= r.max_price)) throw dbErr('23514', 'pricing_rules_shape');
  } else throw dbErr('23514', 'rule_type');
}
function checkUnique(state, r) {
  if (r.is_active && state.rules.some((o) => o.id !== r.id && o.is_active && o.order_type === r.order_type && o.rule_type === r.rule_type)) throw dbErr('23505', 'idx_pricing_rules_one_active');
}

// برمی‌گرداند undefined اگر کوئری مربوط به قیمت‌گذاری نباشد (تا fake اصلی ادامه دهد)
function handlePricingQuery(sql, params, state) {
  const q = norm(sql);
  const rows = (r) => ({ rows: r, rowCount: r.length });
  const reg = (name) => (state.applied ? name : null);
  if (q === "SELECT to_regclass('public.order_types') AS ot, to_regclass('public.pricing_rules') AS pr") {
    return rows([{ ot: reg('order_types'), pr: reg('pricing_rules') }]);
  }
  if (q === "SELECT to_regclass('public.pricing_rules') AS pr") return rows([{ pr: reg('pricing_rules') }]);
  let m;
  if ((m = /^SELECT code, name_fa, description_fa, requires_shipping, is_active, sort_order, updated_at FROM order_types WHERE code = \$1( FOR SHARE)?$/.exec(q))) {
    return rows(state.types.filter((t) => t.code === params[0]).map((t) => ({ ...t })));
  }
  if (/^SELECT code, name_fa, description_fa, requires_shipping, is_active, sort_order, updated_at FROM order_types ORDER BY sort_order, code$/.test(q)
    || /^SELECT code, name_fa, description_fa, requires_shipping, is_active, sort_order FROM order_types ORDER BY sort_order, code$/.test(q)) {
    return rows([...state.types].sort((a, b) => a.sort_order - b.sort_order).map((t) => ({ ...t })));
  }
  if (/^SELECT id, order_type, rule_type, label_fa, fee_amount FROM pricing_rules WHERE order_type = \$1 AND rule_type = 'flat_fee' AND is_active = true ORDER BY id( FOR SHARE)?$/.test(q)) {
    return rows(state.rules.filter((r) => r.order_type === params[0] && r.rule_type === 'flat_fee' && r.is_active).map((r) => ({ ...r })));
  }
  if (/^SELECT order_type, label_fa, fee_amount FROM pricing_rules WHERE rule_type = 'flat_fee' AND is_active = true ORDER BY id$/.test(q)) {
    return rows(state.rules.filter((r) => r.rule_type === 'flat_fee' && r.is_active).map((r) => ({ ...r })));
  }
  if (/^SELECT order_type, min_price, max_price FROM pricing_rules WHERE rule_type = 'price_limits' AND is_active = true$/.test(q)) {
    return rows(state.rules.filter((r) => r.rule_type === 'price_limits' && r.is_active).map((r) => ({ ...r })));
  }
  if (/^SELECT \* FROM pricing_rules ORDER BY order_type, rule_type, is_active DESC, id$/.test(q)) {
    return rows([...state.rules].sort((a, b) => a.order_type.localeCompare(b.order_type) || a.rule_type.localeCompare(b.rule_type) || (b.is_active - a.is_active) || a.id - b.id).map((r) => ({ ...r })));
  }
  if (/^SELECT \* FROM pricing_rules WHERE id = \$1 FOR UPDATE$/.test(q)) {
    return rows(state.rules.filter((r) => r.id === Number(params[0])).map((r) => ({ ...r })));
  }
  if (/^SELECT id FROM pricing_rules WHERE order_type = \$1 AND rule_type = \$2 AND is_active = true AND id <> \$3$/.test(q)) {
    return rows(state.rules.filter((r) => r.order_type === params[0] && r.rule_type === params[1] && r.is_active && r.id !== Number(params[2])).map((r) => ({ id: r.id })));
  }
  if (/^INSERT INTO pricing_rules/.test(q)) {
    const [order_type, rule_type, label_fa, fee_amount, min_price, max_price, is_active, note, created_by] = params;
    if (!state.types.some((t) => t.code === order_type)) throw dbErr('23503', 'fk order_type');
    const r = { id: state.nextRuleId, order_type, rule_type, label_fa, fee_amount, min_price, max_price, is_active, note, created_by, updated_by: created_by, created_at: new Date(), updated_at: new Date() };
    checkRule(r); checkUnique(state, r);
    state.nextRuleId += 1; state.rules.push(r);
    return rows([{ ...r }]);
  }
  if ((m = /^UPDATE pricing_rules SET (.+), updated_by = \$(\d+), updated_at = now\(\) WHERE id = \$1 RETURNING \*$/.exec(q))) {
    const r = state.rules.find((x) => x.id === Number(params[0]));
    const next = { ...r };
    for (const part of m[1].split(', ')) { const [col, ph] = part.split(' = '); next[col] = params[Number(ph.slice(1)) - 1]; }
    next.updated_by = params[Number(m[2]) - 1];
    checkRule(next); checkUnique(state, next);
    Object.assign(r, next);
    return rows([{ ...r }]);
  }
  if (/^UPDATE pricing_rules SET is_active = \$2, updated_by = \$3, updated_at = now\(\) WHERE id = \$1 RETURNING \*$/.test(q)) {
    const r = state.rules.find((x) => x.id === Number(params[0]));
    const next = { ...r, is_active: params[1], updated_by: params[2] };
    checkUnique(state, next);
    Object.assign(r, next);
    return rows([{ ...r }]);
  }
  if ((m = /^UPDATE order_types SET (.+), updated_by = \$(\d+), updated_at = now\(\) WHERE code = \$1 RETURNING /.exec(q))) {
    const t = state.types.find((x) => x.code === params[0]);
    if (!t) return rows([]);
    for (const part of m[1].split(', ')) { const [col, ph] = part.split(' = '); t[col] = params[Number(ph.slice(1)) - 1]; }
    return rows([{ ...t }]);
  }
  if (/^SELECT 'digital' AS code, COUNT\(\*\)/.test(q)) {
    const items = state.items || [];
    const d = items.filter((i) => Number(i.price) > 0).map((i) => Number(i.price));
    const p = items.filter((i) => i.print_price != null).map((i) => Number(i.print_price));
    const st = (code, a) => ({ code, n: a.length, min_price: a.length ? Math.min(...a) : null, max_price: a.length ? Math.max(...a) : null });
    return rows([st('digital', d), st('print', p)]);
  }
  return undefined;
}

// دیتابیس کامل مستقل (برای تست‌های این فاز): items، orders و جدول‌های قیمت‌گذاری. BEGIN/ROLLBACK وضعیت را برمی‌گرداند.
function createFakeDb({ items = {}, applied = true, orders = [] } = {}) {
  const state = createPricingState({ applied });
  state.items = Object.values(items);
  const store = { items, orders, state, log: [] };
  let snapshot = null;
  async function exec(sql, params = []) {
    const q = norm(sql);
    store.log.push(q);
    if (q === 'BEGIN') { snapshot = JSON.stringify({ orders: store.orders, rules: state.rules, types: state.types, next: state.nextRuleId }); return rows0(); }
    if (q === 'COMMIT') { snapshot = null; return rows0(); }
    if (q === 'ROLLBACK') {
      if (snapshot) { const s = JSON.parse(snapshot); store.orders.splice(0, store.orders.length, ...s.orders); state.rules.splice(0, state.rules.length, ...s.rules); state.types.splice(0, state.types.length, ...s.types); state.nextRuleId = s.next; }
      snapshot = null; return rows0();
    }
    const pr = handlePricingQuery(q, params, state);
    if (pr) return pr;
    let m;
    if (/^SELECT \* FROM items WHERE id = \$1( FOR SHARE)?$/.test(q)) { const it = items[params[0]]; return { rows: it ? [{ ...it }] : [], rowCount: it ? 1 : 0 }; }
    if ((m = /^INSERT INTO orders \(item_id, item_title, seller_id, buyer_id, kind, amount, ship_name, ship_address, ship_phone, ship_postal_code(, base_amount, fee_amount, pricing_snapshot)?\) VALUES/.exec(q))) {
      const o = { id: 900 + store.orders.length, item_id: params[0], item_title: params[1], seller_id: params[2], buyer_id: params[3], kind: params[4], amount: params[5], ship_name: params[6], ship_address: params[7], ship_phone: params[8], ship_postal_code: params[9], status: 'pending' };
      if (m[1]) {
        Object.assign(o, { base_amount: params[10], fee_amount: params[11], pricing_snapshot: JSON.parse(params[12]) });
        if (o.amount !== o.base_amount + o.fee_amount || o.amount <= 0) throw dbErr('23514', 'orders_amount_breakdown_check');
      }
      store.orders.push(o);
      return { rows: [m[1] ? { id: o.id, amount: o.amount } : { id: o.id }], rowCount: 1 };
    }
    throw new Error('کوئری پیش‌بینی‌نشده در fakePricingDb: ' + q);
  }
  const rows0 = () => ({ rows: [], rowCount: 0 });
  const pool = { query: exec, async connect() { return { query: exec, release() {} }; }, on() {}, end() {} };
  return { pool, store, state, exec };
}

module.exports = { createPricingState, handlePricingQuery, createFakeDb, norm };
