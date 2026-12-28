"""Shared locations and lookups for the portal's data scripts."""

from __future__ import annotations

import os
import sys
from pathlib import Path

PORTAL = Path(__file__).resolve().parent.parent
# The portal lives in the repo at review-portal/; override when it is run from a copy elsewhere.
REPO = Path(os.getenv("LITERATURE_SEARCH_REPO", PORTAL.parent))
sys.path.insert(0, str(REPO))

from steps.io import normalize_doi  # noqa: E402

DATA_DIR = PORTAL / "data"
# PDFs fetched by fetch_missing_pdfs.py or uploaded by reviewers and pulled down by sync_uploads.py.
PORTAL_PDF_DIR = DATA_DIR / "pdfs"

ADULTS_DIR = REPO / "search-results-from-database" / "adults"
FULLTEXT_ANALYSIS_CSV = ADULTS_DIR / "adults_fulltext_analysis_primary.csv"
VALIDATION_SAMPLE_CSV = ADULTS_DIR / "validation_sample.csv"

PDF_DIRS = [REPO / "manual_fulltext", REPO / "living-review" / "fulltext_store", PORTAL_PDF_DIR]
# Same lookup order as resolve() in scripts/adults/analyze_adults_fulltext.py, so the
# reviewer sees the text the AI actually read.
TEXT_DIRS = [REPO / "full_text_snowball", REPO / "full_text"]
MIN_TEXT_BYTES = 1000

D1_DATABASE = "audhd-review-portal"
R2_BUCKET = "audhd-review-papers"
R2_PREFIX = "fulltext"
PDF_MAGIC = b"%PDF-"


def file_key(doi: str) -> str:
    return (normalize_doi(doi) or "").replace("/", "_").replace(":", "_")


def find_file(directories: list[Path], name: str, min_bytes: int = 1) -> Path | None:
    for directory in directories:
        candidate = directory / name
        if candidate.exists() and candidate.stat().st_size >= min_bytes:
            return candidate
    return None


def find_pdf(doi: str) -> Path | None:
    return find_file(PDF_DIRS, f"{file_key(doi)}.pdf")
