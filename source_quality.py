"""Shared, per-line playback estimates. Only hourly totals go to disk."""
import re
import sqlite3
import threading
import time
from collections import OrderedDict
from contextlib import closing
from pathlib import Path


NUMBERED = {"233dm", "pkavi", "xingchen"}
SOURCES = NUMBERED | {"kanju", "cupfox", "yhdmoe"}
HOURS = 7 * 24


def valid_sample(data):
    if not isinstance(data, dict) or type(data.get("revision")) is not int:
        return False
    source, line = data.get("source"), data.get("line")
    if not isinstance(source, str) or source not in SOURCES or not isinstance(line, str):
        return False
    # Never accept free text, opaque video IDs, or arbitrary metric names.
    if source in NUMBERED:
        if not re.fullmatch(r"[1-9][0-9]{0,2}", line):
            return False
    elif line:
        return False
    keys = {"revision", "source", "line", "kind"}
    height = data.get("height")
    if data.get("kind") in ("ready", "minute"):
        if type(height) is not int or (height != 0 and not 120 <= height <= 4320):
            return False
    if data.get("kind") == "ready":
        return (data.keys() == keys | {"height", "wait"}
                and type(data["wait"]) is int and 0 <= data["wait"] <= 60)
    if data.get("kind") == "minute":
        return (data.keys() == keys | {"stalls", "height"} and type(data["stalls"]) is int
                and 0 <= data["stalls"] <= 20)
    return data.get("kind") == "failed" and data.keys() == keys


class Admission:
    """Bound repeated votes across reconnects. No persistent device identifiers."""
    def __init__(self):
        self.recent = OrderedDict()

    def admit(self, client, data, now):
        # Caller holds the room lock. Limit a device to one opening per line
        # every three minutes, plus at most one failure after an opening.
        while self.recent and next(iter(self.recent.values()))["last"] < now - 600:
            self.recent.popitem(last=False)
        key = (hash(client), data["source"], data["line"])
        state = self.recent.get(key)
        kind = data["kind"]
        if kind == "minute":
            if not state or state["failed"] or now - state["last"] < 55:
                return None
        elif state and now - state["opened"] < 180:
            if kind != "failed" or state["failed"]:
                return None
            kind = "dropped"
            state["failed"] = True
        else:
            state = {"opened": now, "failed": kind == "failed"}
        state["last"] = now
        self.recent[key] = state
        self.recent.move_to_end(key)
        if len(self.recent) > 8192:
            self.recent.popitem(last=False)
        return kind


SCHEMA = """CREATE TABLE IF NOT EXISTS quality_hour (
    hour INTEGER, source TEXT, line TEXT, ready INTEGER, failed INTEGER, dropped INTEGER,
    pixels INTEGER, heights INTEGER, delay INTEGER, waits INTEGER, minutes INTEGER, stalls INTEGER,
    PRIMARY KEY(hour, source, line))"""


def record(db, hour, data, kind):
    height, wait = data.get("height", 0), data.get("wait", 0)
    db.execute("""INSERT INTO quality_hour VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(hour,source,line) DO UPDATE SET
        ready=ready+excluded.ready, failed=failed+excluded.failed, dropped=dropped+excluded.dropped,
        pixels=pixels+excluded.pixels, heights=heights+excluded.heights,
        delay=delay+excluded.delay, waits=waits+excluded.waits,
        minutes=minutes+excluded.minutes, stalls=stalls+excluded.stalls""",
        (hour, data["source"], data["line"], kind == "ready", kind == "failed",
         kind == "dropped", height, bool(height), wait, bool(wait), kind == "minute", data.get("stalls", 0)))


def scores(db, hour):
    rows = db.execute("""SELECT source,line,SUM(ready),SUM(failed),SUM(dropped),
        SUM(pixels),SUM(heights),SUM(delay),SUM(waits),SUM(minutes),SUM(stalls),
        SUM(CASE WHEN hour>=? THEN failed+dropped ELSE 0 END),
        SUM(CASE WHEN hour>=? THEN ready ELSE 0 END)
        FROM quality_hour WHERE hour BETWEEN ? AND ? GROUP BY source,line""",
        (hour-1, hour-1, hour-HOURS+1, hour))
    result = []
    for source,line,ok,bad,drops,pixels,heights,delay,waits,minutes,stalls,recent_bad,recent_ok in rows:
        attempts = ok + bad
        if attempts < 3:
            continue
        # Same scale as the local profile. Treat unknown resolution as unknown,
        # not HD. Smooth short viewing samples; a current outage wins over history.
        score = pixels / heights if heights else 240
        score -= min(1, (bad + drops) / attempts) * 3000
        score -= min(1200, 300 * 20 * stalls / (minutes + 5))
        score -= min(480, max(0, delay / max(1, waits) - 2) * 24)
        if recent_bad >= 3 and recent_bad >= recent_ok:
            score = -3000
        result.append({"source": source, "line": line, "score": max(-3000, round(score))})
    return result


class Store:
    """Use the existing persistent data volume, separate from account records."""
    def __init__(self):
        self.lock = threading.Lock()
        self.cache = None

    def access(self, accounts_path, data=None, kind=None):
        path = Path(accounts_path).with_name("source-quality.sqlite3")
        with self.lock:
            hour = int(time.time() // 3600)
            if data is None and self.cache and self.cache[:2] == (path, hour):
                return self.cache[2]
            path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with closing(sqlite3.connect(path, timeout=0.2)) as db, db:
                db.execute(SCHEMA)
                db.execute("DELETE FROM quality_hour WHERE hour<=?", (hour-HOURS,))
                if data is not None:
                    record(db, hour, data, kind)
                    self.cache = None
                else:
                    self.cache = (path, hour, scores(db, hour))
                    return self.cache[2]
