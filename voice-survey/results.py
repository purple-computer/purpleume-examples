"""The results as CSV: one row per response, one column per question.

    python results.py > results.csv
"""

from __future__ import annotations

import csv
import io
import os
from typing import Any, Dict, List

from survey import Store, Survey


def cell(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "yes" if value else "no"
    text = str(value)
    # A spreadsheet runs a cell that starts with one of these as a formula.
    return "'" + text if text[:1] in ("=", "+", "-", "@", "\t", "\r") and not _is_number(text) else text


def _is_number(text: str) -> bool:
    try:
        float(text)
        return True
    except ValueError:
        return False


def to_csv(survey: Survey, rows: List[Dict[str, Any]]) -> str:
    out = io.StringIO()
    w = csv.writer(out, lineterminator="\r\n")
    w.writerow(["response", "status"] + [q.id for q in survey.questions])
    for row in rows:
        w.writerow([row["response"], row["status"]] + [cell(row.get(q.id)) for q in survey.questions])
    return out.getvalue()


def main() -> None:
    survey = Survey.load(os.environ.get("SURVEY_FILE") or "survey.json")
    store = Store(os.environ.get("SURVEY_DB") or "answers.sqlite3")
    print(to_csv(survey, store.rows(survey)), end="")


if __name__ == "__main__":
    main()
