# Review portal

A password-protected site where a second human reviewer checks the adult review's AI output.
It runs on Cloudflare: a Worker serves the pages and API, D1 holds the reviewers' answers, and a
private R2 bucket holds the papers. Nothing is reachable without signing in.

## What the reviewer does

Both review jobs are blind: the AI's answers and the first human's answers are never sent to the browser.

1. **Full-text check.** For every paper in `adults_fulltext_analysis_primary.csv` the reviewer reads the
   PDF (or, where there is none, the extracted text the AI read) in two steps. Step 1 checks scope: are adults
   the direct subjects, are the participants autistic or ADHD, and is the intervention digital. An excluding
   answer ends the paper there. Step 2, for in-scope papers, repeats the AI's detail questions: peer
   researcher, co-design, strongest lived-experience involvement, autism support level, intervention intent,
   framing. The list is in a fixed shuffled order, so its position says nothing about the AI's answers.
2. **Abstract screen.** A repeat of the first human screen of `validation_sample.csv`: the same four
   questions in the same order, stopping at the first excluding answer, as in `adjudicate_ui.py`'s
   validation mode.
3. **Missing PDFs.** Lists the papers that have no PDF, each with its DOI link and an upload button, so a
   reviewer with library access can add them.

## Layout

| Path | Role |
|---|---|
| `src/worker.js` | Routes, session gate, JSON API, paper files to and from R2 |
| `src/auth.js` | Password check, signed session cookie, failed-login limit |
| `src/fields.js` | Questions, options and guidance for both jobs (used by Worker and browser) |
| `public/` | Login page and the single-page app |
| `schema.sql` | D1 tables |
| `scripts/build_data.py` | Builds `data/seed.sql` and `data/upload_manifest.tsv` from the review CSVs |
| `scripts/fetch_missing_pdfs.py` | Downloads open-access PDFs for papers that have none |
| `scripts/upload_papers.sh` | Puts the files in the manifest into R2 |
| `scripts/sync_uploads.py` | Pulls reviewer-uploaded PDFs down into `data/pdfs/` |
| `scripts/compare_reviews.py` | Agreement between the reviewer, the AI and the first human screen |
| `data/`, `results/` | Generated, git-ignored: copyright abstracts and PDFs, secrets, reviewer answers |

## Setting up

Needs Node (for `npx wrangler`) and the repo's Poetry environment. Run wrangler commands from
`review-portal/` with `CLOUDFLARE_ACCOUNT_ID` set, and the Python scripts from the repo root.

```bash
# One-off: create the database and bucket, then put the database id in wrangler.jsonc
npx wrangler d1 create audhd-review-portal
npx wrangler r2 bucket create audhd-review-papers
npx wrangler d1 execute audhd-review-portal --remote --file schema.sql -y

# Reviewers and the cookie-signing key (keep this file out of git; data/ is ignored)
# data/secrets.json: {"SESSION_SECRET": "<long random string>",
#   "REVIEWERS_JSON": "{\"alex\":{\"name\":\"Alex\",\"password\":\"...\",\"role\":\"reviewer\"}}"}
# role "admin" also shows everyone's progress on the home page.
npx wrangler deploy
npx wrangler secret bulk data/secrets.json
```

## Loading and refreshing papers

```bash
poetry run python review-portal/scripts/fetch_missing_pdfs.py    # optional: open-access PDFs
poetry run python review-portal/scripts/sync_uploads.py          # optional: PDFs reviewers uploaded
poetry run python review-portal/scripts/build_data.py
(cd review-portal && npx wrangler d1 execute audhd-review-portal --remote --file data/seed.sql -y \
  && scripts/upload_papers.sh)
```

Reseeding replaces only the paper tables; saved answers are untouched. Paper ids are CSV row numbers, so
do not reorder rows in the source CSVs once reviewing has started.

## Results

```bash
poetry run python review-portal/scripts/compare_reviews.py <reviewer id>
```

Reports in-scope and per-field agreement (Cohen's kappa) between the reviewer and the AI for the full-text check, and
include/exclude agreement between the reviewer, the first human screen and the AI for the abstract screen.
Writes `results/fulltext_reviews.csv` and `results/abstract_reviews.csv`.

## Local development

`npx wrangler dev` uses `.dev.vars` (same two keys as `data/secrets.json`, in `KEY=value` form) and a local
database and bucket: pass `--local` instead of `--remote` to the `d1 execute` commands, and
`scripts/upload_papers.sh --local`. `PORTAL_D1_LOCAL=1` points `compare_reviews.py` at the local database.
