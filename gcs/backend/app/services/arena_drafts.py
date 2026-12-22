"""Arena drafts saved from the GPS-denied Plan view.

They go to their own folder (~/OffGrid/custom_arenas, or OFFGRID_ARENAS_DIR) and nowhere else:
mission_config.yaml and the drone are never touched from here.
"""
from __future__ import annotations

import os
import re
import tempfile
from pathlib import Path
from typing import Any, Dict, List

import yaml

NAME_RE = re.compile(r"[a-z][a-z0-9_]{0,47}")
WINDOWS_RESERVED = re.compile(r"con|prn|aux|nul|com[0-9]|lpt[0-9]")
MAX_BYTES = 64 * 1024


class DraftError(Exception):
    def __init__(self, status: int, detail: str) -> None:
        super().__init__(detail)
        self.status, self.detail = status, detail


def drafts_dir() -> Path:
    return Path(os.environ.get("OFFGRID_ARENAS_DIR") or Path.home() / "OffGrid" / "custom_arenas")


def _path(name: str) -> Path:
    if not isinstance(name, str) or not NAME_RE.fullmatch(name) or WINDOWS_RESERVED.fullmatch(name):
        raise DraftError(400, "name must start with a letter and use only a-z, 0-9 and _ (48 at most)")
    return drafts_dir() / (name + ".yaml")


def list_drafts() -> List[Dict[str, Any]]:
    d = drafts_dir()
    if not d.is_dir():
        return []
    out = []
    for p in sorted(d.glob("*.yaml")):
        if NAME_RE.fullmatch(p.stem) and p.is_file():
            st = p.stat()
            out.append({"name": p.stem, "bytes": st.st_size, "modified": st.st_mtime})
    return out


def read_draft(name: str) -> str:
    p = _path(name)
    if not p.is_file():
        raise DraftError(404, "no draft named %s" % name)
    if p.stat().st_size > MAX_BYTES:
        raise DraftError(413, "draft is larger than %d kB" % (MAX_BYTES // 1024))
    return p.read_text(encoding="utf-8")


def save_draft(name: str, text: str, overwrite: bool = False) -> Path:
    p = _path(name)
    raw = text.encode("utf-8")
    if len(raw) > MAX_BYTES:
        raise DraftError(413, "draft is larger than %d kB" % (MAX_BYTES // 1024))
    try:
        ok = isinstance(yaml.safe_load(text), dict)
    except (yaml.YAMLError, RecursionError, ValueError):
        ok = False
    if not ok:
        raise DraftError(422, "the draft is not a YAML mapping")
    p.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=p.parent, prefix=".draft-")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(raw)
        if overwrite:
            os.replace(tmp, p)
        else:
            try:
                with open(p, "xb") as f:        # refuses an existing file, whoever made it
                    f.write(raw)
            except FileExistsError:
                raise DraftError(409, "a draft named %s already exists" % name)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)
    return p
