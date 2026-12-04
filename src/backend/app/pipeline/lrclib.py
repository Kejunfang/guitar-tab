"""Look up lyrics on lrclib.net. Only the song title and artist are ever sent."""

import http.client
import json
import urllib.parse
import urllib.request

from app.pipeline.lyrics_text import tidy_title

BASE = "https://lrclib.net/api"
TIMEOUT = 30


class LyricsServiceError(RuntimeError):
    pass


def _fetch(path: str):
    request = urllib.request.Request(BASE + path, headers={"User-Agent": "lyrics-client/0.1"})
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
            return json.load(response)
    # OSError covers refused, reset and TLS failures; ValueError covers a garbled reply.
    except (OSError, http.client.HTTPException, ValueError) as error:
        raise LyricsServiceError(f"连不上歌词库 lrclib.net（{error}）") from error


def _record(hit: dict) -> dict | None:
    text = hit.get("plainLyrics") or hit.get("syncedLyrics")
    if not text:
        return None
    return {"id": hit["id"], "title": hit.get("trackName") or "", "artist": hit.get("artistName") or "",
            "album": hit.get("albumName") or "", "duration": hit.get("duration") or 0, "text": text}


def search(title: str, artist: str, duration: float) -> list[dict]:
    """Candidates from the narrowest query to the broadest, closest in length first within each."""
    title = tidy_title(title, artist)
    queries = [{"q": f"{artist} {title}".strip()}, {"track_name": title}]
    if artist:
        queries.insert(0, {"track_name": title, "artist_name": artist})
    found: dict[int, dict] = {}
    failure: LyricsServiceError | None = None
    for params in queries:
        try:
            raw = _fetch(f"/search?{urllib.parse.urlencode(params)}")
        except LyricsServiceError as error:
            # A broader query may still work; fail only when every query failed.
            failure = error
            continue
        if not isinstance(raw, list):
            failure = LyricsServiceError("歌词库返回了无法识别的内容")
            continue
        hits = [r for r in map(_record, raw) if isinstance(r, dict) and r]
        for hit in sorted(hits, key=lambda h: abs(h["duration"] - duration)):
            found.setdefault(hit["id"], hit)
        # The title-only query matches unrelated songs, so use it only when nothing else turned up.
        if len(found) >= 5:
            break
    if not found and failure:
        raise failure
    return list(found.values())


def get(record_id: int) -> dict:
    record = _record(_fetch(f"/get/{int(record_id)}"))
    if not record:
        raise LyricsServiceError("这条记录里没有歌词")
    return record
