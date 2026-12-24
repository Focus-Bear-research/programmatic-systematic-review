"""Download the PDFs reviewers uploaded through the portal into data/pdfs/<doi key>.pdf,
so later pipeline runs and build_data.py can use them.

Usage (from the literature-search repo root):  poetry run python review-portal/scripts/sync_uploads.py
"""

from __future__ import annotations

import json
import subprocess

import pandas as pd
from portal_data import (
    D1_DATABASE,
    FULLTEXT_ANALYSIS_CSV,
    PORTAL,
    PORTAL_PDF_DIR,
    R2_BUCKET,
    R2_PREFIX,
    file_key,
)


def run_wrangler(*arguments: str) -> str:
    completed = subprocess.run(
        ["npx", "wrangler", *arguments], cwd=PORTAL, capture_output=True, text=True, check=True
    )
    return completed.stdout


def main() -> None:
    PORTAL_PDF_DIR.mkdir(parents=True, exist_ok=True)
    listing = run_wrangler(
        "d1",
        "execute",
        D1_DATABASE,
        "--remote",
        "--json",
        "--command",
        "SELECT paper_id, reviewer FROM paper_uploads",
    )
    uploads = json.loads(listing)[0]["results"]
    analysis = pd.read_csv(FULLTEXT_ANALYSIS_CSV, dtype=str).fillna("")
    downloaded = 0
    for upload in uploads:
        destination = PORTAL_PDF_DIR / f"{file_key(analysis.at[upload['paper_id'], 'DOI'])}.pdf"
        if destination.exists():
            continue
        run_wrangler(
            "r2",
            "object",
            "get",
            f"{R2_BUCKET}/{R2_PREFIX}/{upload['paper_id']}.pdf",
            "--file",
            str(destination),
            "--remote",
        )
        downloaded += 1
    print(f"{len(uploads)} reviewer uploads, {downloaded} newly downloaded to {PORTAL_PDF_DIR}")


if __name__ == "__main__":
    main()
