#!/usr/bin/env python3
"""Build this project's final cut with the shared Machina Studio montage engine.
Usage: python3 edit/build_montage.py [stage ...] [--plan] [--fresh] [--events]   (same as `os studio montage`)"""
import os, runpy, sys
from pathlib import Path

ENGINE = "1"  # the engine this project was cut with; a newer engine refuses instead of cutting it differently
PROJECT = Path(__file__).resolve().parents[1]
home = os.environ.get("STUDIO_MONTAGE_ENGINE") or next((p / "src/lib/studio/montage" for p in PROJECT.parents if (p / "src/lib/studio/montage/montage.py").exists()), None)
if not home:
    sys.exit("montage engine not found: set STUDIO_MONTAGE_ENGINE to the repo's src/lib/studio/montage")
sys.argv = [str(Path(home) / "montage.py"), "--project", str(PROJECT), "--engine", ENGINE, *sys.argv[1:]]
runpy.run_path(sys.argv[0], run_name="__main__")
