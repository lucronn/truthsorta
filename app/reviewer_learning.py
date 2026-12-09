"""Read the fixed, evidence-backed checks activated by saved second analyses."""
import sqlite3
from contextlib import closing

from .second_analysis_rules import LESSON_CATALOG
from .settings import get_settings


def with_reviewer_checks(prompt: str) -> str:
    if "\n\nChecks from documented prior review findings." in prompt:
        return prompt
    path = get_settings().cache_path
    if not path.is_file():
        return prompt
    # Read-only so a reviewer can also run on an older, unmigrated archive.
    try:
        with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=1)) as db:
            if not db.execute("SELECT 1 FROM sqlite_schema WHERE name='second_analysis_lessons'").fetchone():
                return prompt
            active = {row[0] for row in db.execute("SELECT check_id FROM second_analysis_lessons")}
    except sqlite3.OperationalError:
        # A busy or offline optional ledger must not prevent primary research.
        return prompt
    checks = [instruction for key, instruction in LESSON_CATALOG.items() if key in active]
    if not checks:
        return prompt
    return prompt + "\n\nChecks from documented prior review findings. Apply when relevant to this item:\n" + "\n".join(
        "- " + instruction for instruction in checks)
