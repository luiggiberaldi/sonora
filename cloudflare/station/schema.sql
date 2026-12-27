-- Estación Sonora — Esquema D1 (Cloudflare SQLite)
-- Todas las reglas de negocio viven en station_config (100% configurables en vivo).

CREATE TABLE IF NOT EXISTS station_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  auto_demo_enabled INTEGER NOT NULL DEFAULT 1,
  demo_days INTEGER NOT NULL DEFAULT 7,
  demo_warn_days INTEGER NOT NULL DEFAULT 2,
  demo_offline_hours INTEGER NOT NULL DEFAULT 24,
  monthly_price_usd REAL NOT NULL DEFAULT 2,
  monthly_rate_label TEXT NOT NULL DEFAULT 'tasa BCV',
  billing_day INTEGER NOT NULL DEFAULT 27,
  billing_warn_days INTEGER NOT NULL DEFAULT 3,
  paid_offline_hours INTEGER NOT NULL DEFAULT 72,
  global_video_enabled INTEGER NOT NULL DEFAULT 1,
  video_locked_mode TEXT NOT NULL DEFAULT 'hidden',
  video_locked_message TEXT NOT NULL DEFAULT 'Zona Video está disponible en el Plan Full. Escribe al administrador para activarla.',
  access_mode TEXT NOT NULL DEFAULT 'key_offline',
  require_name INTEGER NOT NULL DEFAULT 1,
  report_now_playing INTEGER NOT NULL DEFAULT 1,
  whatsapp_number TEXT NOT NULL DEFAULT '',
  payment_instructions TEXT NOT NULL DEFAULT 'Mensualidad: $2 a tasa BCV · Fecha de pago: 27 de cada mes.',
  maintenance_mode INTEGER NOT NULL DEFAULT 0,
  maintenance_message TEXT NOT NULL DEFAULT 'Sonora está en mantenimiento breve. Vuelve en unos minutos.',
  min_version TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO station_config (id, updated_at) VALUES (1, strftime('%s','now') * 1000);

CREATE TABLE IF NOT EXISTS licenses (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  plan TEXT NOT NULL DEFAULT 'monthly',          -- 'demo' | 'monthly' | 'permanent'
  status TEXT NOT NULL DEFAULT 'active',         -- 'active' | 'banned' | 'revoked'
  owner_name TEXT NOT NULL DEFAULT '',
  admin_note TEXT NOT NULL DEFAULT '',
  video_enabled INTEGER NOT NULL DEFAULT 0,      -- 0 = apagado de fábrica
  max_devices INTEGER NOT NULL DEFAULT 1,
  started_at INTEGER,
  expires_at INTEGER,                            -- NULL = permanente (sin vencimiento)
  ban_reason TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_licenses_code ON licenses(code);
CREATE INDEX IF NOT EXISTS idx_licenses_status ON licenses(status);
CREATE INDEX IF NOT EXISTS idx_licenses_plan ON licenses(plan);

CREATE TABLE IF NOT EXISTS devices (
  device_hash TEXT PRIMARY KEY,
  license_id TEXT REFERENCES licenses(id) ON DELETE SET NULL,
  user_name TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT 'web',          -- 'android' | 'windows' | 'web'
  app_version TEXT NOT NULL DEFAULT '',
  ip_hash TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  is_playing INTEGER NOT NULL DEFAULT 0,
  now_playing TEXT NOT NULL DEFAULT '',
  demo_used_at INTEGER,                          -- Nunca se borra: impide 2do Auto-Demo al reinstalar
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',         -- 'active' | 'banned'
  ban_reason TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_devices_license ON devices(license_id);
CREATE INDEX IF NOT EXISTS idx_devices_last_seen ON devices(last_seen_at);
CREATE INDEX IF NOT EXISTS idx_devices_ip_demo ON devices(ip_hash, demo_used_at);

CREATE TABLE IF NOT EXISTS admin_auth (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  password_hash TEXT NOT NULL,
  jwt_secret TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
