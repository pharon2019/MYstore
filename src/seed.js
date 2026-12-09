// Loads demo sections, items and opening stock. Run once: npm run seed
require('dotenv').config();
const { pool, tx, migrate } = require('./db');

const sections = [
  ['MAIN', 'Main Warehouse', 'المستودع الرئيسي', 'Central receiving store'],
  ['ELEC', 'Electrical Section', 'قسم الكهرباء', ''],
  ['MECH', 'Mechanical Section', 'قسم الميكانيكا', ''],
  ['OFFC', 'Office Supplies', 'اللوازم المكتبية', ''],
];
const items = [
  ['CBL-25', 'Electric cable 2.5mm', 'كيبل كهربائي 2.5 مم', 'm', 100],
  ['BRK-16', 'Circuit breaker 16A', 'قاطع كهربائي 16 أمبير', 'pcs', 10],
  ['BLT-M10', 'Bolt M10', 'مسمار M10', 'pcs', 200],
  ['OIL-5L', 'Hydraulic oil 5L', 'زيت هيدروليك 5 لتر', 'can', 5],
  ['PPR-A4', 'A4 paper', 'ورق A4', 'box', 20],
  ['GLV-01', 'Safety gloves', 'قفازات سلامة', 'pair', 30],
];

(async () => {
  await migrate();
  await tx(async (c) => {
    for (const s of sections) {
      await c.query(
        `INSERT INTO sections (code, name_en, name_ar, description) VALUES ($1,$2,$3,$4) ON CONFLICT (code) DO NOTHING`, s);
    }
    for (const i of items) {
      await c.query(
        `INSERT INTO items (sku, name_en, name_ar, unit, min_qty) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (sku) DO NOTHING`, i);
    }
    const { rows } = await c.query('SELECT count(*)::int AS n FROM transactions');
    if (rows[0].n > 0) return;
    const main = (await c.query(`SELECT id FROM sections WHERE code='MAIN'`)).rows[0].id;
    const admin = (await c.query(`SELECT id FROM users ORDER BY id LIMIT 1`)).rows[0].id;
    const opening = { 'CBL-25': 500, 'BRK-16': 40, 'BLT-M10': 1000, 'OIL-5L': 12, 'PPR-A4': 15, 'GLV-01': 60 };
    for (const [sku, qty] of Object.entries(opening)) {
      const item = (await c.query('SELECT id FROM items WHERE sku=$1', [sku])).rows[0].id;
      await c.query(
        `INSERT INTO stock (section_id, item_id, quantity) VALUES ($1,$2,$3)
         ON CONFLICT (section_id, item_id) DO UPDATE SET quantity = stock.quantity + EXCLUDED.quantity`,
        [main, item, qty]);
      await c.query(
        `INSERT INTO transactions (type, item_id, to_section_id, quantity, reference, note, user_id)
         VALUES ('receive',$1,$2,$3,'OPENING','Opening balance / رصيد افتتاحي',$4)`,
        [item, main, qty, admin]);
    }
  });
  console.log('Demo data loaded.');
  await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
