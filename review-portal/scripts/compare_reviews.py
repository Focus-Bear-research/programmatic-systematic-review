"""Pull the reviewers' answers from the portal's D1 database and compare them.

Full-text check: in-scope agreement and per-field agreement (with Cohen's kappa) between the
                  reviewer and the AI. Detail fields are compared only where the reviewer kept the paper in scope.
Abstract screen:  screen-level include/exclude agreement between the reviewer, the first
                  human screen (Validate_* in validation_sample.csv) and the AI consensus.
                  Per-field kappa is not reported: both human screens stop at the first
                  excluding answer, so later fields are missing not-at-random.

Writes results/fulltext_reviews.csv and results/abstract_reviews.csv next to this script's parent.

Usage (from the literature-search repo root):
  poetry run python review-portal/scripts/compare_reviews.py <reviewer id>
Set PORTAL_D1_LOCAL=1 to read the local `wrangler dev` database instead of the live one.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from collections import Counter

import pandas as pd
from portal_data import D1_DATABASE, FULLTEXT_ANALYSIS_CSV, PORTAL, VALIDATION_SAMPLE_CSV

RESULTS_DIR = PORTAL / "results"
D1_TARGET_FLAG = "--local" if os.getenv("PORTAL_D1_LOCAL") else "--remote"

# Step 1 of the full-text check. The reviewer stops at the first excluding answer.
FULLTEXT_ELIGIBILITY_FIELDS = ["adults_direct_subjects", "population_neurotype", "is_digital_intervention"]
FULLTEXT_DETAIL_FIELDS = [
    "peer_researcher",
    "co_design",
    "involvement_type",
    "autism_support_level",
    "intent",
    "neuroaffirming_framing",
]
FULLTEXT_FIELDS = FULLTEXT_ELIGIBILITY_FIELDS + FULLTEXT_DETAIL_FIELDS
# Answers that put a paper out of scope. The AI's "other_unclear" neurotype cannot be split, so it
# counts as out of scope; the reviewer's "unclear" keeps the paper in, as it does in the portal.
AI_EXCLUDING_VALUES = {
    "adults_direct_subjects": {"no"},
    "population_neurotype": {"other_unclear"},
    "is_digital_intervention": {"no"},
}
HUMAN_EXCLUDING_VALUES = {**AI_EXCLUDING_VALUES, "population_neurotype": {"not_autism_or_adhd"}}
# The portal splits the AI's single "other_unclear" neurotype into two options; fold them
# back so the reviewer's answer compares with the AI's.
HUMAN_TO_AI_VALUE = {
    "population_neurotype": {"not_autism_or_adhd": "other_unclear", "unclear": "other_unclear"}
}
# The AI did not answer this at full text: every paper in the corpus passed the abstract-stage
# screen as a digital intervention, so that is the AI's standing answer.
AI_CONSTANT_VALUES = {"is_digital_intervention": "yes"}
ABSTRACT_FIELDS = ["has_adults", "study_type", "intervention_type", "neurotypes"]

# Values that rule a paper out at the abstract screen: the same decisive-exclude set
# as the blind-validation mode of adjudicate_ui.py and src/fields.js in this portal.
ABSTRACT_EXCLUDING_VALUES = {
    "has_adults": {"no"},
    "study_type": {"case_study", "review", "protocol", "proposal", "commentary"},
    "intervention_type": {"non_software_based", "data_collection_only", "no_intervention"},
    "neurotypes": {"neither_adhd_nor_autistic"},
}


def query_d1(sql: str) -> list[dict]:
    completed = subprocess.run(
        ["npx", "wrangler", "d1", "execute", D1_DATABASE, D1_TARGET_FLAG, "--json", "--command", sql],
        cwd=PORTAL,
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(completed.stdout)[0]["results"]


def cohen_kappa(pairs: list[tuple[str, str]]) -> tuple[float, float]:
    """Returns (proportion agreement, kappa)."""
    total = len(pairs)
    if total == 0:
        return float("nan"), float("nan")
    observed = sum(first == second for first, second in pairs) / total
    first_counts = Counter(first for first, _ in pairs)
    second_counts = Counter(second for _, second in pairs)
    expected = sum(first_counts[label] * second_counts[label] for label in first_counts) / total**2
    kappa = 1.0 if expected == 1 else (observed - expected) / (1 - expected)
    return observed, kappa


def print_agreement(label: str, pairs: list[tuple[str, str]]) -> None:
    observed, kappa = cohen_kappa(pairs)
    print(f"  {label:<28} n={len(pairs):<4} agree={observed * 100:5.1f}%  kappa={kappa:.3f}")


def is_in_scope(answers: dict[str, str], excluding_values: dict[str, set[str]]) -> bool:
    return not any(answers.get(field, "") in excluding for field, excluding in excluding_values.items())


def compare_fulltext(reviewer: str) -> None:
    reviews = query_d1(
        f"SELECT paper_id, answers_json, notes, cannot_assess, updated_at FROM fulltext_reviews WHERE reviewer = '{reviewer}'"
    )
    analysis = pd.read_csv(FULLTEXT_ANALYSIS_CSV, dtype=str).fillna("")
    rows = []
    for review in reviews:
        ai = analysis.loc[review["paper_id"]]
        human = json.loads(review["answers_json"])
        row = {"paper_id": review["paper_id"], "DOI": ai["DOI"], "Title": ai["Title"]}
        for field in FULLTEXT_FIELDS:
            answer = human.get(field, "")
            row[f"ai_{field}"] = AI_CONSTANT_VALUES.get(field) or ai[field]
            row[f"human_{field}"] = HUMAN_TO_AI_VALUE.get(field, {}).get(answer, answer)
        row["ai_in_scope"] = is_in_scope(
            {field: row[f"ai_{field}"] for field in FULLTEXT_FIELDS}, AI_EXCLUDING_VALUES
        )
        row["human_in_scope"] = is_in_scope(human, HUMAN_EXCLUDING_VALUES)
        row.update(
            cannot_assess=review["cannot_assess"], notes=review["notes"], updated_at=review["updated_at"]
        )
        rows.append(row)
    table = pd.DataFrame(rows)
    table.to_csv(RESULTS_DIR / "fulltext_reviews.csv", index=False)

    assessed = table[table["cannot_assess"] == 0] if len(table) else table
    print(
        f"\n=== Full-text check: {reviewer} vs AI ({len(assessed)} papers assessed, {len(table) - len(assessed)} could not be assessed) ==="
    )
    if len(assessed) == 0:
        return
    print_agreement(
        "in scope (step 1 overall)",
        list(zip(assessed["human_in_scope"].map(str), assessed["ai_in_scope"].map(str))),
    )
    # Fields after an excluding answer are skipped, so each n counts only papers where the reviewer answered.
    for field in FULLTEXT_FIELDS:
        pairs = [
            (row[f"human_{field}"], row[f"ai_{field}"])
            for _, row in assessed.iterrows()
            if row[f"human_{field}"]
        ]
        print_agreement(field, pairs)


def is_screened_in(answers: dict[str, str]) -> bool:
    return not any(
        answers.get(field, "") in excluding for field, excluding in ABSTRACT_EXCLUDING_VALUES.items()
    )


def compare_abstracts(reviewer: str) -> None:
    reviews = query_d1(
        f"SELECT paper_id, answers_json, notes, updated_at FROM abstract_reviews WHERE reviewer = '{reviewer}'"
    )
    sample = pd.read_csv(VALIDATION_SAMPLE_CSV, dtype=str).fillna("")
    rows = []
    for review in reviews:
        record = sample.loc[review["paper_id"]]
        second_human = json.loads(review["answers_json"])
        first_human = {field: record[f"Validate_{field}"] for field in ABSTRACT_FIELDS}
        ai = {field: record[f"Consensus_{field}"] or record[f"RaterB_{field}"] for field in ABSTRACT_FIELDS}
        row = {
            "paper_id": review["paper_id"],
            "DOI": record["DOI"],
            "Title": record["Title"],
            "stratum": record["Validate_stratum"],
        }
        for field in ABSTRACT_FIELDS:
            row[f"{reviewer}_{field}"] = second_human.get(field, "")
            row[f"first_human_{field}"] = first_human[field]
            row[f"ai_{field}"] = ai[field]
        row[f"{reviewer}_include"] = is_screened_in(second_human)
        row["first_human_include"] = is_screened_in(first_human)
        row["ai_include"] = is_screened_in(ai)
        row.update(notes=review["notes"], updated_at=review["updated_at"])
        rows.append(row)
    table = pd.DataFrame(rows)
    table.to_csv(RESULTS_DIR / "abstract_reviews.csv", index=False)

    print(
        f"\n=== Abstract screen, include/exclude decision ({len(table)} abstracts screened by {reviewer}) ==="
    )
    if len(table) == 0:
        return
    decisions = {name: table[f"{name}_include"].map(str).tolist() for name in (reviewer, "first_human", "ai")}
    print_agreement(f"{reviewer} vs first human", list(zip(decisions[reviewer], decisions["first_human"])))
    print_agreement(f"{reviewer} vs AI", list(zip(decisions[reviewer], decisions["ai"])))
    print_agreement("first human vs AI", list(zip(decisions["first_human"], decisions["ai"])))
    disagreements = table[table[f"{reviewer}_include"] != table["first_human_include"]]
    print(f"  human-human disagreements to discuss: {len(disagreements)} (rows in abstract_reviews.csv)")


def main() -> None:
    if len(sys.argv) != 2 or not sys.argv[1].isalnum():
        sys.exit("Usage: compare_reviews.py <reviewer id>   (the name the reviewer signs in with)")
    reviewer = sys.argv[1]
    RESULTS_DIR.mkdir(exist_ok=True)
    compare_fulltext(reviewer)
    compare_abstracts(reviewer)
    print(f"\nWrote {RESULTS_DIR}/fulltext_reviews.csv and abstract_reviews.csv")


if __name__ == "__main__":
    main()
