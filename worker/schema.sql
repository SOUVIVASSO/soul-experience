CREATE TABLE IF NOT EXISTS comentarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  edicao TEXT NOT NULL,
  texto TEXT NOT NULL,
  instagram TEXT,
  status TEXT NOT NULL DEFAULT 'pendente',
  criado INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_com_status ON comentarios(status, criado);
CREATE TABLE IF NOT EXISTS eventos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  sid TEXT NOT NULL,
  tipo TEXT NOT NULL,
  rotulo TEXT,
  caminho TEXT,
  ref TEXT,
  disp TEXT,
  pais TEXT,
  cidade TEXT,
  dur INTEGER
);
CREATE INDEX IF NOT EXISTS idx_ev_ts ON eventos(ts, tipo);
CREATE TABLE IF NOT EXISTS limites (
  chave TEXT NOT NULL,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lim ON limites(chave, ts);
CREATE TABLE IF NOT EXISTS clarity (dia TEXT PRIMARY KEY, json TEXT NOT NULL, criado INTEGER NOT NULL);

-- Migracao (banco ja existente): ALTER TABLE comentarios ADD COLUMN instagram TEXT;
