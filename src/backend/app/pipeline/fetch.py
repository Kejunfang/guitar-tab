"""Download a song's audio from a YouTube or Bilibili link."""

import re
import shutil
from pathlib import Path
from typing import Callable
from urllib.parse import urlsplit

from app.pipeline import ingest
from app.pipeline.ingest import AUDIO_SUFFIXES, MAX_SECONDS, AudioError

# Only these sites are fetched, so the service cannot be used to make requests to other places.
SITES = ("youtube.com", "youtu.be", "bilibili.com", "b23.tv")
MAX_BYTES = 300 * 1024 * 1024
ANSI = re.compile(r"\x1b\[[0-9;]*m")


def check_url(url: str) -> str:
    """The link, tidied, if it points at a supported site."""
    url = url.strip()
    parts = urlsplit(url)
    host = (parts.hostname or "").lower()
    if parts.scheme not in ("http", "https") or not any(host == s or host.endswith("." + s) for s in SITES):
        raise AudioError("只支持 YouTube 和 B站（bilibili）的视频链接。")
    return url


def explain(error: Exception) -> str:
    """The reason a download failed, in the words yt-dlp used, without its colour codes."""
    text = ANSI.sub("", str(error)).strip().splitlines()[-1] if str(error).strip() else "未知原因"
    text = text.removeprefix("ERROR: ").strip()
    hints = [
        ("Sign in", "这个视频需要登录才能看"), ("login", "这个视频需要登录才能看"), ("private", "这是私享视频"),
        ("not available", "这个视频在你所在的地区或当前不可用"), ("Unsupported URL", "这个链接不是一个视频"),
        ("HTTP Error 412", "B站拒绝了这次请求，稍后再试"), ("HTTP Error 429", "请求太频繁，稍后再试"),
    ]
    for needle, hint in hints:
        if needle.lower() in text.lower():
            return f"下载失败：{hint}（{text[:160]}）"
    return f"下载失败：{text[:200]}"


def guess_from_title(title: str, info: dict) -> tuple[str, str]:
    """(title, artist) for a video, preferring the music metadata sites sometimes carry."""
    if info.get("track") and (info.get("artist") or info.get("creator")):
        artist = info.get("artist") or info.get("creator")
        return info["track"].strip(), str(artist).split(",")[0].strip()
    return ingest.guess_from_stem(title.strip(), {})


def pick_download(info: dict | None, folder: Path) -> Path | None:
    """The file yt-dlp reports having written, else the largest finished download.* in the folder."""
    for item in (info or {}).get("requested_downloads") or []:
        path = Path(item.get("filepath") or "")
        if path.is_file() and path.parent == folder:
            return path
    files = [p for p in folder.glob("download.*") if p.is_file() and not p.name.endswith((".part", ".ytdl"))]
    return max(files, key=lambda p: p.stat().st_size, default=None)


def download(url: str, folder: Path, progress: Callable[[str], None]) -> tuple[Path, str, str]:
    """Fetch the audio into the folder. Returns (file, title, artist)."""
    import yt_dlp

    progress("连接视频网站")

    def report(status: dict) -> None:
        if status.get("status") == "downloading":
            total = status.get("total_bytes") or status.get("total_bytes_estimate")
            done = status.get("downloaded_bytes") or 0
            progress(f"下载音频 {int(100 * done / total)}%" if total else "下载音频")

    options = {
        "format": "bestaudio/best", "outtmpl": str(folder / "download.%(ext)s"), "noplaylist": True,
        "quiet": True, "no_warnings": True, "socket_timeout": 30, "retries": 2, "max_filesize": MAX_BYTES,
        "match_filter": yt_dlp.utils.match_filter_func(f"duration <= {MAX_SECONDS} & !is_live"),
        "progress_hooks": [report],
        # YouTube hides its stream addresses behind a script that needs a JavaScript runtime.
        "js_runtimes": {"node": {}},
    }
    if not shutil.which("node"):
        options.pop("js_runtimes")
    try:
        with yt_dlp.YoutubeDL(options) as ydl:
            info = ydl.extract_info(url, download=True)
    except yt_dlp.utils.YoutubeDLError as error:
        raise AudioError(explain(error)) from error
    except OSError as error:
        raise AudioError(f"下载失败：{error}") from error
    source = pick_download(info, folder)
    if not info or source is None:
        raise AudioError(f"这个视频不能用：超过 {MAX_SECONDS // 60} 分钟、是直播，或太大（上限 300MB）。")
    if source.suffix.lower() not in AUDIO_SUFFIXES:
        progress("转换格式")
        converted = source.with_suffix(".m4a")
        ingest.encode_playback(source, converted)
        source.unlink()
        source = converted
    title, artist = guess_from_title(info.get("title") or "", info)
    return source, title, artist
