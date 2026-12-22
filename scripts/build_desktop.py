#!/usr/bin/env python3
"""Assemble the packaged Electron desktop bundle into build/desktop/ on demand.

Replaces the old committed application/ duplicate mirror.
Run after building the frontend (`npm run build` inside gcs/frontend/):
    python scripts/build_desktop.py
    python scripts/build_desktop.py --build-frontend
"""
from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
GCS_DIR = REPO_ROOT / "gcs"
CFG_DIR = REPO_ROOT / "catkin_ws" / "src" / "nidar" / "nidar_config" / "config"
OUT_DIR = REPO_ROOT / "build" / "desktop"

IGNORE_PATTERNS = shutil.ignore_patterns(
    "__pycache__", "*.pyc", "*.pyo", "node_modules", ".pytest_cache", "cache", "uploads"
)


def copy_tree(src: Path, dst: Path) -> None:
    if not src.exists():
        raise FileNotFoundError(f"Missing required source path: {src}")
    if dst.exists():
        shutil.rmtree(dst)
    shutil.copytree(src, dst, ignore=IGNORE_PATTERNS)


def copy_file(src: Path, dst: Path) -> None:
    if not src.is_file():
        raise FileNotFoundError(f"Missing required source file: {src}")
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dst)


def build_frontend() -> None:
    npm = "npm.cmd" if sys.platform == "win32" else "npm"
    subprocess.check_call([npm, "run", "build"], cwd=GCS_DIR / "frontend")


def main() -> int:
    parser = argparse.ArgumentParser(description="Assemble OffGrid GCS desktop bundle.")
    parser.add_argument("--build-frontend", action="store_true", help="Run npm run build first.")
    parser.add_argument("--out", type=Path, default=OUT_DIR, help="Output directory (default: build/desktop).")
    args = parser.parse_args()

    out = args.out.resolve()
    if args.build_frontend:
        build_frontend()

    dist_dir = GCS_DIR / "frontend" / "dist"
    if not (dist_dir / "index.html").is_file():
        print(f"[build_desktop] Missing {dist_dir / 'index.html'}. Run with --build-frontend or build gcs/frontend first.", file=sys.stderr)
        return 1

    out.mkdir(parents=True, exist_ok=True)
    copy_tree(GCS_DIR / "backend" / "app", out / "backend" / "app")
    for name in ("requirements.txt", "requirements-runtime.txt", "run.py"):
        src = GCS_DIR / "backend" / name
        if src.is_file():
            copy_file(src, out / "backend" / name)
    copy_file(GCS_DIR / "bridge" / "gcs_ros_bridge.py", out / "scripts" / "gcs_ros_bridge.py")
    copy_file(GCS_DIR / "bridge" / "bridge_diag.py", out / "scripts" / "bridge_diag.py")
    copy_tree(dist_dir, out / "frontend" / "dist")
    copy_tree(GCS_DIR / "desktop", out / "desktop")
    copy_tree(CFG_DIR, out / "nidar_config" / "config")

    print(f"[build_desktop] Assembled desktop bundle at: {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
