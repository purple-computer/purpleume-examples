"""Runs the board's JavaScript tests (test/board.test.mjs) with Node's test
runner, so that `python -m pytest` checks both halves of the example."""

import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]


@pytest.mark.skipif(shutil.which("node") is None, reason="Node.js 22 or later runs the board's tests")
def test_board_js():
    tests = sorted(str(p.relative_to(ROOT)) for p in (ROOT / "test").glob("*.test.mjs"))
    assert tests
    result = subprocess.run(["node", "--test", *tests], cwd=ROOT, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120)
    assert result.returncode == 0, result.stdout + result.stderr
