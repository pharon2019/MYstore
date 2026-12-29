require('dotenv').config();
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { pool, tx, migrate, hashPassword, verifyPassword } = require('./db');

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

// Create tables once per process (on Vercel, once per cold start) before any API call.
let ready = null;
app.use('/api', (req, res, next) => {
  if (!ready) ready = migrate().catch((e) => { ready = null; throw e; });
  ready.then(() => next(), (e) => {
    console.error('Database not reachable:', e.message);
    res.status(503).json({ error: 'err_server' });
  });
});

// ---------- helpers ----------

// Errors carry a code the UI translates (see public/i18n.js "err_*").
class AppError extends Error {
  constructor(status, code, detail) {
    super(code);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}
const bad = (code, detail) => new AppError(400, code, detail);
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function str(v, max = 200) {
  return String(v ?? '').trim().slice(0, max);
}
function req_str(v, code, max) {
  const s = str(v, max);
  if (!s) throw bad(code);
  return s;
}
function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 1000) / 1000 : NaN;
}
function intOrNull(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = parseInt(v, 10);
  return Number.isInteger(n) ? n : null;
}

// ---------- auth ----------

const SESSION_DAYS = 7;

async function auth(req, res, next) {
  try {
    const h = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : null;
    if (!token) throw new AppError(401, 'err_auth');
    const { rows } = await pool.query(
      `SELECT u.id, u.username, u.full_name, u.role
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token = $1 AND s.expires_at > now() AND u.active`,
      [token]
    );
    if (!rows[0]) throw new AppError(401, 'err_auth');
    req.user = rows[0];
    req.token = token;
    next();
  } catch (e) {
    next(e);
  }
}
function adminOnly(req, res, next) {
  if (req.user.role !== 'admin') return next(new AppError(403, 'err_forbidden'));
  next();
}

app.post('/api/login', wrap(async (req, res) => {
  const username = str(req.body.username, 50);
  const password = String(req.body.password || '');
  const { rows } = await pool.query('SELECT * FROM users WHERE username = $1 AND active', [username]);
  const user = rows[0];
  if (!user || !verifyPassword(password, user.password_hash)) throw new AppError(401, 'err_login');
  const token = crypto.randomBytes(32).toString('hex');
  await pool.query(
    `INSERT INTO sessions (token, user_id, expires_at) VALUES ($1, $2, now() + interval '${SESSION_DAYS} days')`,
    [token, user.id]
  );
  await pool.query('DELETE FROM sessions WHERE expires_at < now()');
  res.json({ token, user: { id: user.id, username: user.username, full_name: user.full_name, role: user.role } });
}));

app.use('/api', auth);

app.post('/api/logout', wrap(async (req, res) => {
  await pool.query('DELETE FROM sessions WHERE token = $1', [req.token]);
  res.json({ ok: true });
}));

app.get('/api/me', (req, res) => res.json(req.user));

app.post('/api/me/password', wrap(async (req, res) => {
  const { rows } = await pool.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
  if (!verifyPassword(String(req.body.current || ''), rows[0].password_hash)) throw bad('err_password_wrong');
  const next = String(req.body.password || '');
  if (next.length < 6) throw bad('err_password_short');
  await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hashPassword(next), req.user.id]);
  res.json({ ok: true });
}));

// ---------- dashboard ----------

app.get('/api/dashboard', wrap(async (req, res) => {
  const counts = await pool.query(`
    SELECT (SELECT count(*) FROM sections WHERE active)::int AS sections,
           (SELECT count(*) FROM items WHERE active)::int AS items,
           (SELECT coalesce(sum(quantity),0) FROM stock) AS total_qty,
           (SELECT count(*) FROM transactions WHERE created_at >= date_trunc('day', now()))::int AS today_txns`);
  const low = await pool.query(`
    SELECT i.id, i.sku, i.name_en, i.name_ar, i.unit, i.min_qty, coalesce(sum(s.quantity),0) AS total
      FROM items i LEFT JOIN stock s ON s.item_id = i.id
     WHERE i.active AND i.min_qty > 0
     GROUP BY i.id
    HAVING coalesce(sum(s.quantity),0) <= i.min_qty
     ORDER BY total ASC LIMIT 20`);
  const bySection = await pool.query(`
    SELECT sec.id, sec.code, sec.name_en, sec.name_ar,
           count(st.item_id) FILTER (WHERE st.quantity > 0)::int AS item_count,
           coalesce(sum(st.quantity),0) AS total_qty
      FROM sections sec LEFT JOIN stock st ON st.section_id = sec.id
     WHERE sec.active GROUP BY sec.id ORDER BY sec.code`);
  const recent = await listTransactions({ limit: 10 });
  res.json({ ...counts.rows[0], low_stock: low.rows, by_section: bySection.rows, recent: recent.rows });
}));

// ---------- sections ----------

app.get('/api/sections', wrap(async (req, res) => {
  const all = req.query.all === '1';
  const { rows } = await pool.query(
    `SELECT sec.*, coalesce(sum(st.quantity),0) AS total_qty,
            count(st.item_id) FILTER (WHERE st.quantity > 0)::int AS item_count
       FROM sections sec LEFT JOIN stock st ON st.section_id = sec.id
      ${all ? '' : 'WHERE sec.active'}
      GROUP BY sec.id ORDER BY sec.code`
  );
  res.json(rows);
}));

function sectionBody(b) {
  return [
    req_str(b.code, 'err_code_required', 30),
    req_str(b.name_en, 'err_name_en_required', 120),
    req_str(b.name_ar, 'err_name_ar_required', 120),
    str(b.description, 1000),
    b.active === undefined ? true : !!b.active,
  ];
}
app.post('/api/sections', adminOnly, wrap(async (req, res) => {
  const { rows } = await pool.query(
    `INSERT INTO sections (code, name_en, name_ar, description, active) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    sectionBody(req.body)
  );
  res.status(201).json(rows[0]);
}));
app.put('/api/sections/:id', adminOnly, wrap(async (req, res) => {
  const { rows } = await pool.query(
    `UPDATE sections SET code=$1, name_en=$2, name_ar=$3, description=$4, active=$5 WHERE id=$6 RETURNING *`,
    [...sectionBody(req.body), intOrNull(req.params.id)]
  );
  if (!rows[0]) throw new AppError(404, 'err_not_found');
  res.json(rows[0]);
}));

// ---------- items ----------

app.get('/api/items', wrap(async (req, res) => {
  const all = req.query.all === '1';
  const q = str(req.query.q, 100);
  const params = [];
  const where = [];
  if (!all) where.push('i.active');
  if (q) {
    params.push(`%${q}%`);
    where.push(`(i.sku ILIKE $${params.length} OR i.name_en ILIKE $${params.length} OR i.name_ar ILIKE $${params.length})`);
  }
  const { rows } = await pool.query(
    `SELECT i.*, coalesce(sum(s.quantity),0) AS total_qty
       FROM items i LEFT JOIN stock s ON s.item_id = i.id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      GROUP BY i.id ORDER BY i.sku`,
    params
  );
  res.json(rows);
}));

function itemBody(b) {
  const min = b.min_qty === '' || b.min_qty === undefined ? 0 : num(b.min_qty);
  if (!(min >= 0)) throw bad('err_qty_invalid');
  return [
    req_str(b.sku, 'err_code_required', 50),
    req_str(b.name_en, 'err_name_en_required', 160),
    req_str(b.name_ar, 'err_name_ar_required', 160),
    str(b.unit, 30) || 'pcs',
    min,
    b.active === undefined ? true : !!b.active,
  ];
}
app.post('/api/items', adminOnly, wrap(async (req, res) => {
  const { rows } = await pool.query(
    `INSERT INTO items (sku, name_en, name_ar, unit, min_qty, active) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    itemBody(req.body)
  );
  res.status(201).json(rows[0]);
}));
app.put('/api/items/:id', adminOnly, wrap(async (req, res) => {
  const { rows } = await pool.query(
    `UPDATE items SET sku=$1, name_en=$2, name_ar=$3, unit=$4, min_qty=$5, active=$6 WHERE id=$7 RETURNING *`,
    [...itemBody(req.body), intOrNull(req.params.id)]
  );
  if (!rows[0]) throw new AppError(404, 'err_not_found');
  res.json(rows[0]);
}));

// ---------- stock ----------

app.get('/api/stock', wrap(async (req, res) => {
  const params = [];
  const where = ['st.quantity > 0'];
  const sectionId = intOrNull(req.query.section_id);
  const itemId = intOrNull(req.query.item_id);
  const q = str(req.query.q, 100);
  if (sectionId) { params.push(sectionId); where.push(`st.section_id = $${params.length}`); }
  if (itemId) { params.push(itemId); where.push(`st.item_id = $${params.length}`); }
  if (q) {
    params.push(`%${q}%`);
    where.push(`(i.sku ILIKE $${params.length} OR i.name_en ILIKE $${params.length} OR i.name_ar ILIKE $${params.length})`);
  }
  const { rows } = await pool.query(
    `SELECT st.section_id, st.item_id, st.quantity, st.updated_at,
            sec.code AS section_code, sec.name_en AS section_name_en, sec.name_ar AS section_name_ar,
            i.sku, i.name_en AS item_name_en, i.name_ar AS item_name_ar, i.unit, i.min_qty
       FROM stock st
       JOIN sections sec ON sec.id = st.section_id
       JOIN items i ON i.id = st.item_id
      WHERE ${where.join(' AND ')}
      ORDER BY sec.code, i.sku`,
    params
  );
  res.json(rows);
}));

// ---------- transactions ----------

async function changeStock(client, sectionId, itemId, delta) {
  // Lock the row (or create it) so concurrent movements cannot oversell.
  await client.query(
    `INSERT INTO stock (section_id, item_id, quantity) VALUES ($1, $2, 0) ON CONFLICT DO NOTHING`,
    [sectionId, itemId]
  );
  const { rows } = await client.query(
    `SELECT quantity FROM stock WHERE section_id = $1 AND item_id = $2 FOR UPDATE`,
    [sectionId, itemId]
  );
  const next = Math.round((rows[0].quantity + delta) * 1000) / 1000;
  if (next < 0) throw bad('err_insufficient', { available: rows[0].quantity });
  await client.query(
    `UPDATE stock SET quantity = $3, updated_at = now() WHERE section_id = $1 AND item_id = $2`,
    [sectionId, itemId, next]
  );
}

async function checkActive(client, table, id, code) {
  const { rows } = await client.query(`SELECT active FROM ${table} WHERE id = $1`, [id]);
  if (!rows[0] || !rows[0].active) throw bad(code);
}

// Body: { type, lines: [{ item_id, quantity }], from_section_id, to_section_id, reference, note }
// A single { item_id, quantity } without lines is accepted too.
app.post('/api/transactions', wrap(async (req, res) => {
  const b = req.body;
  const type = str(b.type, 10);
  if (!['receive', 'issue', 'transfer', 'adjust'].includes(type)) throw bad('err_type_invalid');
  let from = intOrNull(b.from_section_id);
  let to = intOrNull(b.to_section_id);
  if (type === 'receive') { from = null; if (!to) throw bad('err_to_required'); }
  if (type === 'issue') { to = null; if (!from) throw bad('err_from_required'); }
  if (type === 'transfer') {
    if (!from) throw bad('err_from_required');
    if (!to) throw bad('err_to_required');
    if (from === to) throw bad('err_same_section');
  }
  if (type === 'adjust') {
    if (b.direction === 'decrease') { to = null; from = from || intOrNull(b.section_id); if (!from) throw bad('err_from_required'); }
    else { from = null; to = to || intOrNull(b.section_id); if (!to) throw bad('err_to_required'); }
  }
  const lines = (Array.isArray(b.lines) ? b.lines : [{ item_id: b.item_id, quantity: b.quantity }])
    .map((l) => ({ item_id: intOrNull(l.item_id), quantity: num(l.quantity) }))
    .filter((l) => l.item_id || l.quantity);
  if (!lines.length) throw bad('err_item_required');
  for (const l of lines) {
    if (!l.item_id) throw bad('err_item_required');
    if (!(l.quantity > 0)) throw bad('err_qty_invalid');
  }
  const reference = str(b.reference, 80);
  const note = str(b.note, 2000);

  const created = await tx(async (client) => {
    if (from) await checkActive(client, 'sections', from, 'err_section_inactive');
    if (to) await checkActive(client, 'sections', to, 'err_section_inactive');
    const ids = [];
    for (const l of lines) {
      await checkActive(client, 'items', l.item_id, 'err_item_inactive');
      try {
        if (from) await changeStock(client, from, l.item_id, -l.quantity);
      } catch (e) {
        if (e.code === 'err_insufficient') e.detail = { ...e.detail, item_id: l.item_id };
        throw e;
      }
      if (to) await changeStock(client, to, l.item_id, l.quantity);
      const { rows } = await client.query(
        `INSERT INTO transactions (type, item_id, from_section_id, to_section_id, quantity, reference, note, user_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [type, l.item_id, from, to, l.quantity, reference, note, req.user.id]
      );
      ids.push(rows[0].id);
    }
    return ids;
  });
  res.status(201).json({ ids: created });
}));

function txnFilters(q) {
  const params = [];
  const where = [];
  const add = (sql, v) => { params.push(v); where.push(sql.replace('?', `$${params.length}`)); };
  if (['receive', 'issue', 'transfer', 'adjust'].includes(q.type)) add('t.type = ?', q.type);
  const sec = intOrNull(q.section_id);
  if (sec) { params.push(sec); where.push(`(t.from_section_id = $${params.length} OR t.to_section_id = $${params.length})`); }
  const item = intOrNull(q.item_id);
  if (item) add('t.item_id = ?', item);
  if (/^\d{4}-\d{2}-\d{2}$/.test(q.from || '')) add('t.created_at >= ?::date', q.from);
  if (/^\d{4}-\d{2}-\d{2}$/.test(q.to || '')) add(`t.created_at < (?::date + interval '1 day')`, q.to);
  const text = str(q.q, 100);
  if (text) {
    params.push(`%${text}%`);
    const p = `$${params.length}`;
    where.push(`(t.reference ILIKE ${p} OR t.note ILIKE ${p} OR i.sku ILIKE ${p} OR i.name_en ILIKE ${p} OR i.name_ar ILIKE ${p})`);
  }
  return { params, where };
}

async function listTransactions(q) {
  const { params, where } = txnFilters(q);
  const limit = Math.min(Math.max(intOrNull(q.limit) || 50, 1), 5000);
  const offset = Math.max(intOrNull(q.offset) || 0, 0);
  return pool.query(
    `SELECT t.*, count(*) OVER()::int AS total_count,
            i.sku, i.name_en AS item_name_en, i.name_ar AS item_name_ar, i.unit,
            fs.code AS from_code, fs.name_en AS from_name_en, fs.name_ar AS from_name_ar,
            ts.code AS to_code, ts.name_en AS to_name_en, ts.name_ar AS to_name_ar,
            u.username, u.full_name
       FROM transactions t
       JOIN items i ON i.id = t.item_id
       LEFT JOIN sections fs ON fs.id = t.from_section_id
       LEFT JOIN sections ts ON ts.id = t.to_section_id
       LEFT JOIN users u ON u.id = t.user_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY t.created_at DESC, t.id DESC
      LIMIT ${limit} OFFSET ${offset}`,
    params
  );
}

app.get('/api/transactions', wrap(async (req, res) => {
  const { rows } = await listTransactions(req.query);
  res.json({ total: rows[0] ? rows[0].total_count : 0, rows });
}));

// CSV export; UTF-8 with BOM so Excel shows Arabic correctly.
app.get('/api/transactions.csv', wrap(async (req, res) => {
  const { rows } = await listTransactions({ ...req.query, limit: 5000 });
  const ar = req.query.lang === 'ar';
  const typeNames = ar
    ? { receive: 'استلام', issue: 'صرف', transfer: 'تحويل', adjust: 'تسوية' }
    : { receive: 'Receive', issue: 'Issue', transfer: 'Transfer', adjust: 'Adjust' };
  const head = ar
    ? ['رقم', 'التاريخ', 'النوع', 'رمز الصنف', 'الصنف', 'الكمية', 'الوحدة', 'من قسم', 'إلى قسم', 'المرجع', 'ملاحظات', 'المستخدم']
    : ['No', 'Date', 'Type', 'SKU', 'Item', 'Quantity', 'Unit', 'From section', 'To section', 'Reference', 'Note', 'User'];
  const esc = (v) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [head.map(esc).join(',')];
  for (const r of rows) {
    lines.push([
      r.id, new Date(r.created_at).toISOString().replace('T', ' ').slice(0, 19), typeNames[r.type],
      r.sku, ar ? r.item_name_ar : r.item_name_en, r.quantity, r.unit,
      r.from_code ? `${r.from_code} ${ar ? r.from_name_ar : r.from_name_en}` : '',
      r.to_code ? `${r.to_code} ${ar ? r.to_name_ar : r.to_name_en}` : '',
      r.reference, r.note, r.username,
    ].map(esc).join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="transactions.csv"');
  res.send('﻿' + lines.join('\r\n'));
}));

// ---------- reports ----------

// Dates arrive as exact instants so that "a day" is the user's own day, not the server's.
function instant(v) {
  if (!v) return null;
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}
const round3 = (n) => Math.round(n * 1000) / 1000;

const TXN_SELECT = `
  SELECT t.*, i.sku, i.name_en AS item_name_en, i.name_ar AS item_name_ar, i.unit,
         fs.code AS from_code, fs.name_en AS from_name_en, fs.name_ar AS from_name_ar,
         ts.code AS to_code, ts.name_en AS to_name_en, ts.name_ar AS to_name_ar,
         u.username, u.full_name`;
const TXN_JOINS = `
  JOIN items i ON i.id = t.item_id
  LEFT JOIN sections fs ON fs.id = t.from_section_id
  LEFT JOIN sections ts ON ts.id = t.to_section_id
  LEFT JOIN users u ON u.id = t.user_id`;

// Item card: opening balance, every movement with in / out / running balance, closing balance.
// Without a section, transfers do not change the balance and are reported as "moved".
app.get('/api/reports/movement', wrap(async (req, res) => {
  const itemId = intOrNull(req.query.item_id);
  if (!itemId) throw bad('err_item_required');
  const sectionId = intOrNull(req.query.section_id);
  const from = instant(req.query.from);
  const to = instant(req.query.to);
  const item = (await pool.query('SELECT id, sku, name_en, name_ar, unit FROM items WHERE id = $1', [itemId])).rows[0];
  if (!item) throw new AppError(404, 'err_not_found');

  const params = [itemId];
  let where = 't.item_id = $1';
  if (sectionId) { params.push(sectionId); where += ' AND (t.from_section_id = $2 OR t.to_section_id = $2)'; }
  if (to) { params.push(to); where += ` AND t.created_at < $${params.length}`; }
  const { rows: all } = await pool.query(`${TXN_SELECT} FROM transactions t ${TXN_JOINS} WHERE ${where} ORDER BY t.id`, params);

  let balance = 0;
  let opening = 0;
  const totals = { in: 0, out: 0, moved: 0 };
  const rows = [];
  for (const r of all) {
    const moved = !sectionId && r.type === 'transfer' ? r.quantity : 0;
    const isIn = sectionId ? r.to_section_id === sectionId : r.to_section_id !== null;
    const qtyIn = !moved && isIn ? r.quantity : 0;
    const qtyOut = !moved && !isIn ? r.quantity : 0;
    if (from && r.created_at < from) { opening = round3(opening + qtyIn - qtyOut); balance = opening; continue; }
    balance = round3(balance + qtyIn - qtyOut);
    totals.in = round3(totals.in + qtyIn);
    totals.out = round3(totals.out + qtyOut);
    totals.moved = round3(totals.moved + moved);
    rows.push({ ...r, qty_in: qtyIn, qty_out: qtyOut, qty_moved: moved, balance });
  }
  res.json({ item, opening, closing: balance, totals, rows });
}));

// Stock count adjustments with the quantity before and after each one.
// txn_id returns the whole adjustment that line was saved with (its lines share one user and timestamp).
app.get('/api/reports/adjustments', wrap(async (req, res) => {
  const params = [];
  const where = [`a.type = 'adjust'`];
  const add = (sql, v) => { params.push(v); where.push(sql.replaceAll('?', `$${params.length}`)); };
  const txnId = intOrNull(req.query.txn_id);
  const sectionId = intOrNull(req.query.section_id);
  const from = instant(req.query.from);
  const to = instant(req.query.to);
  if (txnId) {
    add(`(a.created_at, a.user_id) IN (SELECT created_at, user_id FROM transactions WHERE id = ? AND type = 'adjust')`, txnId);
  }
  if (sectionId) add('coalesce(a.from_section_id, a.to_section_id) = ?', sectionId);
  if (from) add('a.created_at >= ?', from);
  if (to) add('a.created_at < ?', to);
  const { rows } = await pool.query(
    `${TXN_SELECT}, b.after
       FROM (SELECT a.* FROM transactions a WHERE ${where.join(' AND ')}) t ${TXN_JOINS}
       CROSS JOIN LATERAL (
         SELECT sum(CASE WHEN x.to_section_id = coalesce(t.from_section_id, t.to_section_id) THEN x.quantity ELSE -x.quantity END) AS after
           FROM transactions x
          WHERE x.item_id = t.item_id AND x.id <= t.id
            AND coalesce(t.from_section_id, t.to_section_id) IN (x.from_section_id, x.to_section_id)
       ) b
      ORDER BY t.id`,
    params
  );
  if (txnId && !rows.length) throw new AppError(404, 'err_not_found');
  res.json(rows.map((r) => {
    const change = r.to_section_id ? r.quantity : -r.quantity;
    return { ...r, change, before: round3(r.after - change) };
  }));
}));

// ---------- users (admin) ----------

app.get('/api/users', adminOnly, wrap(async (req, res) => {
  const { rows } = await pool.query('SELECT id, username, full_name, role, active, created_at FROM users ORDER BY id');
  res.json(rows);
}));
app.post('/api/users', adminOnly, wrap(async (req, res) => {
  const b = req.body;
  const password = String(b.password || '');
  if (password.length < 6) throw bad('err_password_short');
  const { rows } = await pool.query(
    `INSERT INTO users (username, full_name, password_hash, role) VALUES ($1,$2,$3,$4)
     RETURNING id, username, full_name, role, active`,
    [req_str(b.username, 'err_username_required', 50), str(b.full_name, 120), hashPassword(password),
     b.role === 'admin' ? 'admin' : 'staff']
  );
  res.status(201).json(rows[0]);
}));
app.put('/api/users/:id', adminOnly, wrap(async (req, res) => {
  const b = req.body;
  const id = intOrNull(req.params.id);
  if (id === req.user.id && (b.role !== 'admin' || b.active === false)) throw bad('err_self_demote');
  if (b.password && String(b.password).length < 6) throw bad('err_password_short');
  const { rows } = await pool.query(
    `UPDATE users SET full_name=$1, role=$2, active=$3 WHERE id=$4 RETURNING id, username, full_name, role, active`,
    [str(b.full_name, 120), b.role === 'admin' ? 'admin' : 'staff', b.active !== false, id]
  );
  if (!rows[0]) throw new AppError(404, 'err_not_found');
  if (b.password) {
    await pool.query('UPDATE users SET password_hash=$1 WHERE id=$2', [hashPassword(String(b.password)), id]);
  }
  if (b.active === false) await pool.query('DELETE FROM sessions WHERE user_id=$1', [id]);
  res.json(rows[0]);
}));

// ---------- errors ----------

app.use('/api', (req, res) => res.status(404).json({ error: 'err_not_found' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof AppError) return res.status(err.status).json({ error: err.code, detail: err.detail });
  if (err.code === '23505') return res.status(409).json({ error: 'err_duplicate' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'err_bad_request' });
  console.error(err);
  res.status(500).json({ error: 'err_server' });
});

module.exports = app;

// Run as a normal server with `npm start`; on Vercel the app is imported by api/index.js instead.
if (require.main === module) {
  const PORT = parseInt(process.env.PORT, 10) || 3000;
  migrate()
    .then(() => { ready = Promise.resolve(); app.listen(PORT, () => console.log(`Storage app running at http://localhost:${PORT}`)); })
    .catch((e) => {
      console.error('Could not connect to PostgreSQL or create tables:', e.message);
      process.exit(1);
    });
}
