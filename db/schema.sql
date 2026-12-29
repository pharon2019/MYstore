-- Storage management schema (PostgreSQL 13+)
-- Safe to run repeatedly: every object uses IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  username      VARCHAR(50)  NOT NULL UNIQUE,
  full_name     VARCHAR(120) NOT NULL DEFAULT '',
  password_hash TEXT         NOT NULL,
  role          VARCHAR(10)  NOT NULL DEFAULT 'staff' CHECK (role IN ('admin', 'staff')),
  active        BOOLEAN      NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token      CHAR(64)    PRIMARY KEY,
  user_id    INT         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);

-- A section is a storage location: a store, a room, a shelf area, a branch...
CREATE TABLE IF NOT EXISTS sections (
  id          SERIAL PRIMARY KEY,
  code        VARCHAR(30)  NOT NULL UNIQUE,
  name_en     VARCHAR(120) NOT NULL,
  name_ar     VARCHAR(120) NOT NULL,
  description TEXT         NOT NULL DEFAULT '',
  active      BOOLEAN      NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS items (
  id          SERIAL PRIMARY KEY,
  sku         VARCHAR(50)   NOT NULL UNIQUE,
  name_en     VARCHAR(160)  NOT NULL,
  name_ar     VARCHAR(160)  NOT NULL,
  unit        VARCHAR(30)   NOT NULL DEFAULT 'pcs',
  min_qty     NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (min_qty >= 0),
  active      BOOLEAN       NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT now()
);

-- Current quantity of each item in each section. Only changed by transactions.
CREATE TABLE IF NOT EXISTS stock (
  section_id INT           NOT NULL REFERENCES sections(id),
  item_id    INT           NOT NULL REFERENCES items(id),
  quantity   NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  updated_at TIMESTAMPTZ   NOT NULL DEFAULT now(),
  PRIMARY KEY (section_id, item_id)
);

-- Every movement, kept forever.
--   receive : into  to_section   (from supplier / outside)
--   issue   : out of from_section (consumed / sold / sent outside)
--   transfer: from_section -> to_section
--   adjust  : stock count correction; to_section = increase, from_section = decrease
CREATE TABLE IF NOT EXISTS transactions (
  id              SERIAL PRIMARY KEY,
  type            VARCHAR(10)   NOT NULL CHECK (type IN ('receive', 'issue', 'transfer', 'adjust')),
  item_id         INT           NOT NULL REFERENCES items(id),
  from_section_id INT           REFERENCES sections(id),
  to_section_id   INT           REFERENCES sections(id),
  quantity        NUMERIC(14,3) NOT NULL CHECK (quantity > 0),
  reference       VARCHAR(80)   NOT NULL DEFAULT '',
  note            TEXT          NOT NULL DEFAULT '',
  user_id         INT           REFERENCES users(id),
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT now(),
  CHECK (
    (type = 'receive'  AND to_section_id IS NOT NULL AND from_section_id IS NULL) OR
    (type = 'issue'    AND from_section_id IS NOT NULL AND to_section_id IS NULL) OR
    (type = 'transfer' AND from_section_id IS NOT NULL AND to_section_id IS NOT NULL
                       AND from_section_id <> to_section_id) OR
    (type = 'adjust'   AND (from_section_id IS NULL) <> (to_section_id IS NULL))
  )
);

CREATE INDEX IF NOT EXISTS idx_txn_created ON transactions (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_txn_item    ON transactions (item_id);
CREATE INDEX IF NOT EXISTS idx_txn_from    ON transactions (from_section_id);
CREATE INDEX IF NOT EXISTS idx_txn_to      ON transactions (to_section_id);
CREATE INDEX IF NOT EXISTS idx_stock_item  ON stock (item_id);

-- Added after the first release. The check keeps later starts from locking busy tables.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = current_schema() AND table_name = 'transactions' AND column_name = 'cancelled_at') THEN
    -- A cancelled transaction stays in the history; its effect on stock is reversed.
    ALTER TABLE transactions
      ADD COLUMN IF NOT EXISTS cancelled_at  TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS cancelled_by  INT REFERENCES users(id),
      ADD COLUMN IF NOT EXISTS cancel_reason TEXT NOT NULL DEFAULT '';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = current_schema() AND table_name = 'users' AND column_name = 'can_cancel') THEN
    -- What a staff user may do. Administrators may do everything, whatever these say.
    ALTER TABLE users
      ADD COLUMN IF NOT EXISTS can_view   BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS can_add    BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS can_edit   BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS can_cancel BOOLEAN NOT NULL DEFAULT FALSE;
  END IF;
END $$;
