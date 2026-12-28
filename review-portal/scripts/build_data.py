"""Build the review portal's data from the literature-search repo.

Writes (into ../data, which holds publisher-copyright abstracts and is never deployed as an asset):
  seed.sql             replaces the two paper tables in D1 (review tables are left alone)
  upload_manifest.tsv  one line per paper file to put in R2: <local path> TAB <R2 key> TAB <content type>

Usage (from the literature-search repo root, so its Poetry environment is used):
  poetry run python review-portal/scripts/build_data.py
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import pandas as pd
from portal_data import (
    DATA_DIR,
    FULLTEXT_ANALYSIS_CSV,
    MIN_TEXT_BYTES,
    R2_PREFIX,
    TEXT_DIRS,
    VALIDATION_SAMPLE_CSV,
    file_key,
    find_file,
    find_pdf,
)

SEED_SQL = DATA_DIR / "seed.sql"
UPLOAD_MANIFEST = DATA_DIR / "upload_manifest.tsv"
PDF_CONTENT_TYPE = "application/pdf"
TEXT_CONTENT_TYPE = "text/plain; charset=utf-8"

AI_COLUMNS = [
    "population_neurotype",
    "adults_direct_subjects",
    "peer_researcher",
    "co_design",
    "involvement_type",
    "le_evidence",
    "autism_support_level",
    "support_level_evidence",
    "intent",
    "neuroaffirming_framing",
    "intent_reasoning",
]
# Fixed so the order never changes between rebuilds, even when papers are added.
SHUFFLE_SEED = "audhd-review-portal"


def shuffled_position(doi: str) -> int:
    """A stable pseudo-random list position. Shuffling stops the order hinting at the AI's answers
    (e.g. listing the papers it judged in scope first), which would unblind the reviewer."""
    digest = hashlib.sha256(f"{SHUFFLE_SEED}:{doi}".encode()).hexdigest()
    return int(digest[:8], 16)


def sql_value(value) -> str:
    if isinstance(value, int):
        return str(value)
    return "'" + str(value).replace("'", "''") + "'"


def insert_statement(table: str, row: dict) -> str:
    columns = ", ".join(row)
    values = ", ".join(sql_value(value) for value in row.values())
    return f"INSERT INTO {table} ({columns}) VALUES ({values});"


def build_fulltext_rows() -> tuple[list[dict], list[tuple[Path, str, str]]]:
    analysis = pd.read_csv(FULLTEXT_ANALYSIS_CSV, dtype=str).fillna("")
    rows, uploads = [], []
    for paper_id, record in analysis.iterrows():
        if record["error"]:
            continue
        pdf = find_pdf(record["DOI"])
        text = find_file(TEXT_DIRS, f"{file_key(record['DOI'])}.txt", MIN_TEXT_BYTES)
        if pdf:
            uploads.append((pdf, f"{R2_PREFIX}/{paper_id}.pdf", PDF_CONTENT_TYPE))
        if text:
            uploads.append((text, f"{R2_PREFIX}/{paper_id}.txt", TEXT_CONTENT_TYPE))
        rows.append(
            {
                "id": int(paper_id),
                "doi": record["DOI"],
                "title": record["Title"],
                "year": record["Year"],
                "journal": record["Journal"],
                "sort_order": shuffled_position(record["DOI"]),
                "has_pdf": int(pdf is not None),
                "ai_json": json.dumps({column: record[column] for column in AI_COLUMNS}, ensure_ascii=False),
            }
        )
    return rows, uploads


def build_abstract_rows() -> list[dict]:
    """Only bibliographic fields: no AI or earlier human labels leave the repo, so the re-screen stays blind."""
    sample = pd.read_csv(VALIDATION_SAMPLE_CSV, dtype=str).fillna("")
    return [
        {
            "id": int(paper_id),
            "doi": record["DOI"],
            "title": record["Title"],
            "abstract": record["Abstract"],
            "authors": record["Authors"],
            "year": record["Year"],
            "journal": record["Journal"],
        }
        for paper_id, record in sample.iterrows()
    ]


def main() -> None:
    DATA_DIR.mkdir(exist_ok=True)
    fulltext_rows, uploads = build_fulltext_rows()
    abstract_rows = build_abstract_rows()

    statements = ["DELETE FROM fulltext_papers;", "DELETE FROM abstract_papers;"]
    statements += [insert_statement("fulltext_papers", row) for row in fulltext_rows]
    statements += [insert_statement("abstract_papers", row) for row in abstract_rows]
    SEED_SQL.write_text("\n".join(statements) + "\n", encoding="utf-8")

    UPLOAD_MANIFEST.write_text(
        "".join(f"{path}\t{key}\t{content_type}\n" for path, key, content_type in uploads), encoding="utf-8"
    )

    pdf_count = sum(row["has_pdf"] for row in fulltext_rows)
    upload_megabytes = sum(path.stat().st_size for path, _, _ in uploads) / 1e6
    print(f"full-text papers: {len(fulltext_rows)} ({pdf_count} with a PDF, the rest extracted text only)")
    print(f"abstracts to re-screen: {len(abstract_rows)}")
    print(f"files to upload: {len(uploads)} ({upload_megabytes:.0f} MB)")
    print(f"wrote {SEED_SQL}\nwrote {UPLOAD_MANIFEST}")


if __name__ == "__main__":
    main()
