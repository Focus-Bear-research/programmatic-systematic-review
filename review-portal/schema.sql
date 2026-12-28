-- Review portal schema. Paper tables are (re)loaded from data/seed.sql by
-- scripts/build_data.py; review tables hold the reviewers' answers and are never
-- touched by a reseed.

CREATE TABLE IF NOT EXISTS fulltext_papers (
  id INTEGER PRIMARY KEY,            -- row index in adults_fulltext_analysis_primary.csv
  doi TEXT NOT NULL,
  title TEXT NOT NULL,
  year TEXT,
  journal TEXT,
  sort_order INTEGER NOT NULL,       -- stable shuffled order (see build_data.py)
  has_pdf INTEGER NOT NULL,
  ai_json TEXT NOT NULL              -- the AI's answers; never served to reviewers (blind check)
);

CREATE TABLE IF NOT EXISTS abstract_papers (
  id INTEGER PRIMARY KEY,            -- row index in validation_sample.csv
  doi TEXT,
  title TEXT NOT NULL,
  abstract TEXT NOT NULL,
  authors TEXT,
  year TEXT,
  journal TEXT
);

CREATE TABLE IF NOT EXISTS fulltext_reviews (
  paper_id INTEGER NOT NULL,
  reviewer TEXT NOT NULL,
  answers_json TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  cannot_assess INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (paper_id, reviewer)
);

CREATE TABLE IF NOT EXISTS abstract_reviews (
  paper_id INTEGER NOT NULL,
  reviewer TEXT NOT NULL,
  answers_json TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (paper_id, reviewer)
);

-- PDFs added by reviewers for papers that had none (stored in R2 at fulltext/<paper_id>.pdf).
CREATE TABLE IF NOT EXISTS paper_uploads (
  paper_id INTEGER PRIMARY KEY,
  reviewer TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  uploaded_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS login_attempts (
  ip TEXT NOT NULL,
  attempted_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS login_attempts_by_ip ON login_attempts (ip, attempted_at);
