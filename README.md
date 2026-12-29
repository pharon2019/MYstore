# Storage Manager / نظام إدارة المخازن

A web app for managing stock by **sections** (stores, rooms, branches) with a full history of
every movement. The interface works in **Arabic (right to left) and English**, and all data is
stored in **PostgreSQL**.

## What it does

- **Sections**: create storage sections with Arabic and English names.
- **Items**: item code, Arabic/English names, unit, minimum quantity (low stock alert).
- **Transactions** (one or many items per transaction):
  - **Receive**: goods come into a section from outside.
  - **Issue**: goods leave a section.
  - **Transfer**: goods move from one section to another.
  - **Adjust**: correct quantities after a stock count.
- **Stock**: current quantity of every item in every section, with filters.
- **History**: every transaction with date, user, reference number and note; filter by type,
  section, item, date range, text; export to CSV (opens correctly in Excel with Arabic).
- **Printable reports** (print, or save as PDF from the print window): stock by section or total
  per item, with optional blank columns for counting; movement of one item with opening, running
  and closing balance; stock adjustments with the quantity before and after, with signature lines.
- **Dashboard**: totals, stock per section, low stock items, recent movements.
- **Users and permissions**: an administrator can do everything and manages users. For each staff
  user the administrator chooses any of:
  - **View**: see stock, transactions and reports (included in each of the others).
  - **Add**: record transactions, add items and sections.
  - **Edit**: edit items and sections, and the reference and note of a transaction.
  - **Cancel**: cancel transactions (the stock change is reversed and the transaction stays in the
    history, marked as cancelled), activate or deactivate items and sections.

Stock can never go below zero. Each transaction runs inside a database transaction with row
locks, so two people issuing the same item at the same moment cannot oversell it.

## Requirements

- Node.js 18 or newer
- PostgreSQL 13 or newer (local install, or Docker)

## Run it

```bash
# 1. Start PostgreSQL. Either use your own server and create a database:
#      createdb storage_db
#    or start one with Docker:
docker compose up -d

# 2. Configure
cp .env.example .env          # edit DATABASE_URL if your user/password differ

# 3. Install and start
npm install
npm run seed                  # optional: loads demo sections and items
npm start
```

Open http://localhost:3000 and log in with **admin / admin123**. Change the password at once
(click your name at the top of the page).

Tables are created automatically on first start. To use the app from other computers on your
network, open `http://<this-computer's-IP>:3000`.

## Project layout

```
db/schema.sql      PostgreSQL tables (sections, items, stock, transactions, users)
src/server.js      REST API (Express)
src/db.js          Connection, migrations, password hashing
src/seed.js        Demo data
public/            Web interface (no build step)
public/i18n.js     All Arabic and English text — edit here to change wording
```

## API summary

All endpoints except login need `Authorization: Bearer <token>`. Each needs the matching permission
(view, add, edit, cancel), or an administrator.

| Method | Path | Purpose |
|---|---|---|
| POST | /api/login | `{username, password}` → `{token, user}` |
| GET | /api/dashboard | Totals, low stock, recent |
| GET/POST/PUT | /api/sections | List / create / edit sections |
| GET/POST/PUT | /api/items | List / create / edit items |
| POST | /api/sections/:id/active, /api/items/:id/active | `{active}`: activate or deactivate (cancel permission) |
| GET | /api/stock?section_id=&item_id=&q= | Current stock |
| POST | /api/transactions | `{type, from_section_id, to_section_id, lines:[{item_id, quantity}], reference, note}` |
| PUT | /api/transactions/:id | `{reference, note}` |
| POST | /api/transactions/:id/cancel | `{reason}`: reverse the stock change and mark as cancelled |
| GET | /api/transactions?type=&section_id=&item_id=&from=&to=&q= | History |
| GET | /api/transactions.csv?lang=ar | CSV export |
| GET | /api/reports/movement?item_id=&section_id=&from=&to= | One item's movements with balances (`from` ≤ date < `to`, ISO timestamps) |
| GET | /api/reports/adjustments?txn_id= or ?section_id=&from=&to= | Adjustments with quantity before and after |
| GET/POST/PUT | /api/users | User management (admin) |

---

## بالعربية

تطبيق ويب لإدارة المخزون حسب **الأقسام** مع سجل كامل لكل حركة، بواجهة **عربية وإنجليزية**،
وقاعدة بيانات **PostgreSQL**.

**المزايا:** الأقسام، الأصناف (مع حد أدنى وتنبيه)، حركات الاستلام والصرف والتحويل بين الأقسام
والتسوية بعد الجرد، عرض المخزون الحالي لكل قسم، سجل الحركات مع التصفية والتصدير إلى Excel،
تقارير للطباعة (المخزون، حركة صنف، التسويات)،
لوحة تحكم، ومستخدمون بصلاحيات يحددها المدير لكل موظف (قراءة، إضافة، تعديل، إلغاء). لا يمكن أن يصبح المخزون بالسالب.

**التشغيل:**

1. شغّل PostgreSQL وأنشئ قاعدة بيانات `storage_db` (أو `docker compose up -d`).
2. انسخ `.env.example` إلى `.env` وعدّل بيانات الاتصال إن لزم.
3. نفّذ: `npm install` ثم `npm run seed` (بيانات تجريبية، اختياري) ثم `npm start`.
4. افتح http://localhost:3000 وادخل بـ **admin / admin123** ثم غيّر كلمة المرور فوراً.

## Deploy online (Render)

1. Push this folder to a GitHub repository.
2. On https://render.com choose **New > Blueprint** and pick the repository. `render.yaml`
   creates the web service and a PostgreSQL database together.
3. When it finishes, open the service's **Environment** tab to see the generated
   `ADMIN_PASSWORD`, log in as `admin`, and change the password.

Any other host works too: run `npm install` and `npm start`, and set `DATABASE_URL`
(SSL is turned on automatically for non-local databases; set `DATABASE_SSL=false` to turn it off).
