const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Pool, types } = require('pg');

// Return NUMERIC columns as JS numbers instead of strings.
types.setTypeParser(1700, (v) => (v === null ? null : parseFloat(v)));

const connectionString = process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/storage_db';
// Hosted databases need SSL. On by default for any non-local host; DATABASE_SSL=true/false overrides.
const isLocal = /@(localhost|127\.0\.0\.1|db)(:|\/)/.test(connectionString);
const sslSetting = process.env.DATABASE_SSL;
const useSsl = sslSetting ? sslSetting === 'true' : !isLocal;

const pool = new Pool({
  connectionString,
  max: process.env.VERCEL ? 3 : 10, // serverless: keep few connections per instance
  ssl: useSsl ? { rejectUnauthorized: false } : false,
});

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = String(stored).split(':');
  if (!salt || !hash) return false;
  const test = crypto.scryptSync(password, salt, 64);
  const known = Buffer.from(hash, 'hex');
  return known.length === test.length && crypto.timingSafeEqual(known, test);
}

async function migrate() {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
  await pool.query(sql);
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM users');
  if (rows[0].n === 0) {
    const username = process.env.ADMIN_USERNAME || 'admin';
    const password = process.env.ADMIN_PASSWORD || 'admin123';
    await pool.query(
      `INSERT INTO users (username, full_name, password_hash, role) VALUES ($1, 'Administrator', $2, 'admin') ON CONFLICT (username) DO NOTHING`,
      [username, hashPassword(password)]
    );
    console.log(`Created first admin user "${username}". Change its password after logging in.`);
  }
  // Emergency reset: set ADMIN_RESET=true (with ADMIN_PASSWORD) and redeploy, log in, then remove ADMIN_RESET.
  if (process.env.ADMIN_RESET === 'true' && process.env.ADMIN_PASSWORD) {
    const username = process.env.ADMIN_USERNAME || 'admin';
    await pool.query(
      `INSERT INTO users (username, full_name, password_hash, role) VALUES ($1, 'Administrator', $2, 'admin')
       ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = 'admin', active = TRUE`,
      [username, hashPassword(process.env.ADMIN_PASSWORD)]
    );
    await pool.query('DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE username = $1)', [username]);
    console.log(`Admin password for "${username}" was reset from ADMIN_PASSWORD.`);
  }
}

// Run fn(client) inside a transaction; rolls back on any error.
async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { pool, tx, migrate, hashPassword, verifyPassword };
