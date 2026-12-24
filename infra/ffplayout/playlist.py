"""Private, disposable ffplayout 2.11 schedule and encoding profile."""
import json
import sqlite3
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

root = Path(sys.argv[1])
with sqlite3.connect(root / "local.db") as db:
    db.execute("""UPDATE channels SET storage='/media', public='/work/public',
                  playlists='/work/lists', timezone='UTC' WHERE id=1""")
    db.execute("UPDATE config_processing SET add_logo=0")
    db.execute("UPDATE config_playlist SET infinit=1, day_start='00:00:00'")
    db.execute("""UPDATE config_output SET width=640,height=360,fps=24,
                  hls_segment_duration=2,hls_list_size=15""")

program = [
    {"source": "/media/film.webm", "in": 0, "out": 6, "duration": 90},
    {"source": "/media/spot.webm", "in": 0, "out": 6, "duration": 10},
    {"source": "/media/film.webm", "in": 6, "out": 12, "duration": 90},
]
today = datetime.now(timezone.utc).date()
for delta in (-1, 0, 1):
    day = today + timedelta(days=delta)
    path = root / "lists" / day.strftime("%Y/%m/%Y-%m-%d.json")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"channel": "Channel 1", "date": str(day), "program": program}))
