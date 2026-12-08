// Schema changes, applied in order. Add a new entry to change the schema; never edit an old one.
export const MIGRATIONS: string[] = [
  `
CREATE TABLE IF NOT EXISTS locations (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'fridge',
  shelves INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS bottles (
  id INTEGER PRIMARY KEY,
  category TEXT NOT NULL DEFAULT 'wine',
  name TEXT NOT NULL,
  producer TEXT NOT NULL DEFAULT '',
  vintage INTEGER,
  style TEXT NOT NULL DEFAULT '',
  varietals TEXT NOT NULL DEFAULT '[]',
  region TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  abv REAL,
  volume_ml INTEGER,
  quantity INTEGER NOT NULL DEFAULT 1,
  price_paid REAL,
  currency TEXT NOT NULL DEFAULT '',
  purchased_from TEXT NOT NULL DEFAULT '',
  purchased_at TEXT NOT NULL DEFAULT '',
  reorder_url TEXT NOT NULL DEFAULT '',
  location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL,
  shelf INTEGER,
  notes TEXT NOT NULL DEFAULT '',
  my_rating INTEGER,
  photo TEXT NOT NULL DEFAULT '',
  research TEXT,
  research_status TEXT NOT NULL DEFAULT 'none',
  research_error TEXT NOT NULL DEFAULT '',
  researched_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS pours (
  id INTEGER PRIMARY KEY,
  bottle_id INTEGER NOT NULL REFERENCES bottles(id) ON DELETE CASCADE,
  poured_at TEXT NOT NULL DEFAULT (datetime('now')),
  rating INTEGER,
  note TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`,
  `
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  colour TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE ratings (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bottle_id INTEGER NOT NULL REFERENCES bottles(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, bottle_id)
);
CREATE TABLE events (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  user_name TEXT NOT NULL DEFAULT '',
  bottle_id INTEGER REFERENCES bottles(id) ON DELETE SET NULL,
  bottle_name TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE placements (
  id INTEGER PRIMARY KEY,
  bottle_id INTEGER NOT NULL REFERENCES bottles(id) ON DELETE CASCADE,
  location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  shelf INTEGER NOT NULL,
  slot INTEGER NOT NULL,
  UNIQUE (location_id, shelf, slot)
);
ALTER TABLE pours ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE bottles ADD COLUMN added_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE bottles ADD COLUMN slot_width INTEGER NOT NULL DEFAULT 1;
ALTER TABLE locations ADD COLUMN slots INTEGER NOT NULL DEFAULT 0;
ALTER TABLE locations ADD COLUMN shelf_slots TEXT NOT NULL DEFAULT '{}';
ALTER TABLE locations ADD COLUMN alternating INTEGER NOT NULL DEFAULT 1;
ALTER TABLE locations ADD COLUMN zones TEXT NOT NULL DEFAULT '[]';
UPDATE bottles SET slot_width = 2 WHERE lower(style) LIKE '%spark%' OR lower(style) LIKE '%champ%';
`,
  `
ALTER TABLE bottles ADD COLUMN more_photos TEXT NOT NULL DEFAULT '[]';
`,
  `
CREATE TABLE ai_usage (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  kind TEXT NOT NULL,
  model TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 1,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  searches INTEGER NOT NULL DEFAULT 0
);
`,
  `
CREATE TABLE scans (
  id INTEGER PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  status TEXT NOT NULL DEFAULT 'reading',
  photo TEXT NOT NULL,
  more_photos TEXT NOT NULL DEFAULT '[]',
  result TEXT,
  error TEXT NOT NULL DEFAULT ''
);
`,
  `
ALTER TABLE bottles ADD COLUMN special INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bottles ADD COLUMN special_note TEXT NOT NULL DEFAULT '';
`,
  `
CREATE TABLE wishlist (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  producer TEXT NOT NULL DEFAULT '',
  vintage TEXT NOT NULL DEFAULT '',
  style TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  retailer TEXT NOT NULL DEFAULT '',
  price TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  added_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`,
  // An opened bottle stays open until someone says it is finished: finished_at is empty until then.
  // Everything poured before this existed was finished long ago, so it is marked as such.
  `
ALTER TABLE pours ADD COLUMN finished_at TEXT;
UPDATE pours SET finished_at = poured_at;
`,
  // A barcode on the bottle, so a second scan of it is recognised; and a kind and a picture for wishes.
  `
ALTER TABLE bottles ADD COLUMN barcode TEXT NOT NULL DEFAULT '';
ALTER TABLE wishlist ADD COLUMN category TEXT NOT NULL DEFAULT '';
ALTER TABLE wishlist ADD COLUMN photo TEXT NOT NULL DEFAULT '';
`,
  // Spirits as a kind of their own, with an age statement and a cask. Bottles filed under
  // "other" whose style plainly names a spirit are moved across.
  `
ALTER TABLE bottles ADD COLUMN age_years INTEGER;
ALTER TABLE bottles ADD COLUMN cask TEXT NOT NULL DEFAULT '';
UPDATE bottles SET category = 'spirit' WHERE category = 'other' AND (
  style LIKE '%whisk%' OR style LIKE '%scotch%' OR style LIKE '%bourbon%' OR style LIKE '%single malt%' OR style LIKE '%gin%'
  OR style LIKE '%rum%' OR style LIKE '%rhum%' OR style LIKE '%vodka%' OR style LIKE '%tequila%' OR style LIKE '%mezcal%'
  OR style LIKE '%brandy%' OR style LIKE '%cognac%' OR style LIKE '%armagnac%' OR style LIKE '%calvados%' OR style LIKE '%liqueur%'
  OR style LIKE '%spirit%' OR style LIKE '%grappa%' OR style LIKE '%eau de vie%'
);
`,
  // Ideas written from the household's record, one row each time they are written.
  `
CREATE TABLE insights (
  id INTEGER PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  result TEXT NOT NULL
);
`,
];
