"""Download open-access PDFs for full-text papers that have no PDF on disk yet.

Sources, all without a login: OpenAlex open-access locations, Europe PMC, and the Elsevier
article API when ELSEVIER_API_KEY is set.
Paywalled papers are left for a reviewer to upload through the portal.
Saves to data/pdfs/<doi key>.pdf and writes data/pdf_fetch_report.csv.

Usage (from the literature-search repo root):  poetry run python review-portal/scripts/fetch_missing_pdfs.py
"""

from __future__ import annotations

import csv
import io
import os
from concurrent.futures import ThreadPoolExecutor

import pandas as pd
import requests
from dotenv import load_dotenv
from portal_data import DATA_DIR, FULLTEXT_ANALYSIS_CSV, PDF_MAGIC, PORTAL_PDF_DIR, file_key, find_pdf
from pypdf import PdfReader
from pypdf.errors import PdfReadError

OPENALEX_WORK = "https://api.openalex.org/works/doi:{doi}"
EUROPEPMC_SEARCH = "https://www.ebi.ac.uk/europepmc/webservices/rest/search"
EUROPEPMC_PDF = "https://europepmc.org/api/getPdf?pmcid={pmcid}"
ELSEVIER_ARTICLE = "https://api.elsevier.com/content/article/doi/{doi}"
ELSEVIER_DOI_PREFIX = "10.1016/"
ELSEVIER_API_KEY_ENV = "ELSEVIER_API_KEY"
# Without an entitlement the Elsevier API returns a one-page preview, not the article.
MIN_ARTICLE_PAGES = 3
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


def is_whole_article(content: bytes) -> bool:
    if not content.startswith(PDF_MAGIC):
        return False
    try:
        return len(PdfReader(io.BytesIO(content)).pages) >= MIN_ARTICLE_PAGES
    except PdfReadError:
        return False


def download_pdf(url: str, headers: dict[str, str]) -> bytes | None:
    try:
        response = requests.get(url, headers=headers, timeout=REQUEST_TIMEOUT_SECONDS)
    except requests.RequestException:
        return None
    return response.content if response.ok and is_whole_article(response.content) else None


def elsevier_pdf(doi: str) -> bytes | None:
    api_key = os.getenv(ELSEVIER_API_KEY_ENV)
    if not api_key or not doi.startswith(ELSEVIER_DOI_PREFIX):
        return None
    return download_pdf(
        ELSEVIER_ARTICLE.format(doi=doi), {"X-ELS-APIKey": api_key, "Accept": "application/pdf"}
    )


def save_pdf(doi: str, content: bytes, source: str) -> dict:
    (PORTAL_PDF_DIR / f"{file_key(doi)}.pdf").write_bytes(content)
    return {"DOI": doi, "status": STATUS_SAVED, "source": source}


def fetch_one(doi: str) -> dict:
    urls = list(dict.fromkeys(openalex_pdf_urls(doi) + europepmc_pdf_urls(doi)))
    for url in urls:
        content = download_pdf(url, BROWSER_HEADERS)
        if content:
            return save_pdf(doi, content, url)
    content = elsevier_pdf(doi)
    if content:
        return save_pdf(doi, content, ELSEVIER_ARTICLE.format(doi=doi))
    status = STATUS_DOWNLOAD_BLOCKED if urls else STATUS_NO_OPEN_ACCESS_PDF
    return {"DOI": doi, "status": status, "source": urls[0] if urls else ""}


def main() -> None:
    load_dotenv()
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
