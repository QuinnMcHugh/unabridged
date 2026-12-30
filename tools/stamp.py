#!/usr/bin/env python3
"""Stamp site/sw.js with a hash of the app's files. Run after any change under site/.

    python3 tools/stamp.py          write the stamp
    python3 tools/stamp.py --check  fail if it is out of date
"""
import hashlib, pathlib, re, sys

site = pathlib.Path(__file__).resolve().parent.parent / 'site'
sw = site / 'sw.js'
text = sw.read_text()
digest = hashlib.sha256(re.sub(r"VERSION = '.*?'", '', text).encode())
for path in sorted(p for p in site.rglob('*') if p.is_file() and p != sw and p.parent.parent != site / 'data'):
    digest.update(path.relative_to(site).as_posix().encode() + path.read_bytes())
stamped = re.sub(r"VERSION = '.*?'", f"VERSION = '{digest.hexdigest()[:12]}'", text)
if '--check' in sys.argv:
    sys.exit(0 if stamped == text else 'site/sw.js is out of date: run python3 tools/stamp.py')
sw.write_text(stamped)
