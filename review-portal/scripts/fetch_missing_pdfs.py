"""Download open-access PDFs for full-text papers that have no PDF on disk yet.

Sources, all free and without a login: OpenAlex open-access locations and Europe PMC.
Paywalled papers are left for a reviewer to upload through the portal.
Saves to data/pdfs/<doi key>.pdf and writes data/pdf_fetch_report.csv.

Usage (from the literature-search repo root):  poetry run python review-portal/scripts/fetch_missing_pdfs.py
"""

from __future__ import annotations

import csv
from concurrent.futures import ThreadPoolExecutor

import pandas as pd
import requests
from portal_data import DATA_DIR, FULLTEXT_ANALYSIS_CSV, PDF_MAGIC, PORTAL_PDF_DIR, file_key, find_pdf

OPENALEX_WORK = "https://api.openalex.org/works/doi:{doi}"
EUROPEPMC_SEARCH = "https://www.ebi.ac.uk/europepmc/webservices/rest/search"
EUROPEPMC_PDF = "https://europepmc.org/articles/{pmcid}?pdf=render"
REPORT_CSV = DATA_DIR / "pdf_fetch_report.csv"
REQUEST_TIMEOUT_SECONDS = 60
PARALLEL_DOWNLOADS = 6
STATUS_SAVED = "saved"
STATUS_NO_OPEN_ACCESS_PDF = "no_open_access_pdf"
STATUS_DOWNLOAD_BLOCKED = "open_access_listed_but_download_failed"
# Publishers serve PDFs to browsers but often refuse a script's default user agent.
BROWSER_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    ),
    "Accept": "application/pdf,*/*;q=0.8",
}


def get_json(url: str, params: dict | None = None) -> dict:
    try:
        response = requests.get(url, params=params, timeout=REQUEST_TIMEOUT_SECONDS)
        return response.json() if response.ok else {}
    except (requests.RequestException, ValueError):
        return {}


def openalex_pdf_urls(doi: str) -> list[str]:
    work = get_json(OPENALEX_WORK.format(doi=doi))
    locations = [work.get("best_oa_location") or {}, *(work.get("locations") or [])]
    urls = [location.get("pdf_url") for location in locations if location.get("pdf_url")]
    pmcid = (work.get("ids") or {}).get("pmcid", "").rsplit("/", 1)[-1]
    if pmcid:
        urls.append(EUROPEPMC_PDF.format(pmcid=pmcid))
    return urls


def europepmc_pdf_urls(doi: str) -> list[str]:
    result = get_json(EUROPEPMC_SEARCH, {"query": f'DOI:"{doi}"', "format": "json", "resultType": "lite"})
    records = (result.get("resultList") or {}).get("result") or []
    return [EUROPEPMC_PDF.format(pmcid=record["pmcid"]) for record in records if record.get("pmcid")]


def download_pdf(url: str) -> bytes | None:
    try:
        response = requests.get(url, headers=BROWSER_HEADERS, timeout=REQUEST_TIMEOUT_SECONDS)
    except requests.RequestException:
        return None
    return response.content if response.ok and response.content.startswith(PDF_MAGIC) else None


def fetch_one(doi: str) -> dict:
    urls = list(dict.fromkeys(openalex_pdf_urls(doi) + europepmc_pdf_urls(doi)))
    for url in urls:
        content = download_pdf(url)
        if content:
            (PORTAL_PDF_DIR / f"{file_key(doi)}.pdf").write_bytes(content)
            return {"DOI": doi, "status": STATUS_SAVED, "source": url}
    status = STATUS_DOWNLOAD_BLOCKED if urls else STATUS_NO_OPEN_ACCESS_PDF
    return {"DOI": doi, "status": status, "source": urls[0] if urls else ""}


def main() -> None:
    PORTAL_PDF_DIR.mkdir(parents=True, exist_ok=True)
    analysis = pd.read_csv(FULLTEXT_ANALYSIS_CSV, dtype=str).fillna("")
    missing = [doi for doi in analysis["DOI"] if doi and not find_pdf(doi)]
    print(f"papers without a PDF: {len(missing)}", flush=True)
    with ThreadPoolExecutor(max_workers=PARALLEL_DOWNLOADS) as pool:
        results = list(pool.map(fetch_one, missing))
    with open(REPORT_CSV, "w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=["DOI", "status", "source"])
        writer.writeheader()
        writer.writerows(results)
    counts = pd.Series([result["status"] for result in results]).value_counts().to_dict()
    print(f"{counts}\nwrote {REPORT_CSV}")


if __name__ == "__main__":
    main()
