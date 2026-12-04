"""Local web service. Listens on 127.0.0.1 only (see src/scripts/dev.sh)."""

import hashlib
import re
import tempfile
from pathlib import Path
from threading import Lock
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app.jobs import Jobs
from app.pipeline import fetch, lrclib
from app.pipeline.analyze import analyze
from app.pipeline.ingest import AUDIO_SUFFIXES, AudioError, guess_names, probe
from app.pipeline.line_edit import LineEditError, delete_line, edit_line
from app.pipeline.lyrics import build_lyrics
from app.pipeline.lyrics_text import clean_lines, letters
from app.schema import (ANALYSIS_VERSION, EDITS_VERSION, LYRICS_VERSION, AnalyzeRequest, Candidate, CandidatesRequest,
                        ChordEdits, DownloadRequest, DownloadStatus, LineDeleteRequest, LineEditRequest, Lyrics, LyricsRequest, OffsetRequest, SongAnalysis, SongMeta, SongStatus, SongSummary)

ROOT = Path(__file__).resolve().parents[3]
LOCAL_HOSTS = ["127.0.0.1", "localhost"]
MAX_UPLOAD_BYTES = 300 * 1024 * 1024


def save(path: Path, model) -> None:
    """Replace the file in one step. Each write has its own partial file, as requests run in parallel."""
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, suffix=".part", delete=False) as out:
        partial = Path(out.name)
    try:
        partial.write_text(model.model_dump_json(by_alias=True), encoding="utf-8")
        partial.replace(path)
    finally:
        partial.unlink(missing_ok=True)


def load(path: Path, kind, version: int):
    if not path.exists():
        return None
    value = kind.model_validate_json(path.read_text())
    return value if value.version == version else None


def create_app(data_dir: Path = ROOT / "data" / "songs", analyzer=analyze, lyricist=build_lyrics,
               web_dir: Path = ROOT / "src" / "frontend" / "dist", downloader=fetch.download) -> FastAPI:
    app = FastAPI(title="guitar-tab")
    jobs = Jobs()
    app.state.jobs = jobs
    # Downloads wait on the network, not on a model, so they must not hold up the model tasks.
    downloads = Jobs()
    app.state.downloads = downloads
    fetched: dict[str, str] = {}  # download key -> song id, once finished
    # Held while lyrics.json is written, so a shift cannot write back lyrics that were just replaced.
    lyrics_lock = Lock()
    data_dir.mkdir(parents=True, exist_ok=True)

    @app.middleware("http")
    async def same_origin_only(request: Request, call_next):
        # Other web pages open in the same browser must not be able to post to this service.
        origin = request.headers.get("origin")
        if request.method not in ("GET", "HEAD") and origin and urlsplit(origin).hostname not in LOCAL_HOSTS:
            return JSONResponse({"detail": "forbidden origin"}, status_code=403)
        return await call_next(request)

    app.add_middleware(TrustedHostMiddleware, allowed_hosts=LOCAL_HOSTS)

    def song_dir(song_id: str) -> Path:
        if not re.fullmatch(r"[0-9a-f]{16}", song_id):
            raise HTTPException(404, "没有这首歌")
        return data_dir / song_id

    def existing(song_id: str) -> tuple[Path, SongMeta]:
        directory = song_dir(song_id)
        if not (directory / "meta.json").exists():
            raise HTTPException(404, "没有这首歌")
        return directory, SongMeta.model_validate_json((directory / "meta.json").read_text())

    def source_of(directory: Path) -> Path:
        return next(p for p in directory.glob("source.*") if p.suffix in AUDIO_SUFFIXES)

    def status_of(song_id: str) -> SongStatus:
        directory, meta = existing(song_id)
        # Each task is read before its result: a task that just finished has already saved it. The
        # lyrics task is read after the analysis, which is saved only once the lyrics are queued.
        analysing = jobs.get(f"analysis:{song_id}")
        analysis = load(directory / "analysis.json", SongAnalysis, ANALYSIS_VERSION)
        writing = jobs.get(f"lyrics:{song_id}")
        task = None if analysis else analysing
        edits = load(directory / "edits.json", ChordEdits, EDITS_VERSION)
        return SongStatus(
            id=song_id, meta=meta, analysis=analysis,
            status="done" if analysis else task.status if task else "new",
            stage=task.stage if task else "", error=task.error if task else "",
            edited_chords=edits.chords if edits else None,
            lyrics=load(directory / "lyrics.json", Lyrics, LYRICS_VERSION), lyrics_task=writing,
            reanalysis_task=jobs.get(f"reanalysis:{song_id}"),
        )

    def start_lyrics(song_id: str, request: LyricsRequest) -> None:
        directory, meta = existing(song_id)

        def task(progress):
            result = lyricist(request, source_of(directory), directory, meta, progress)
            with lyrics_lock:
                save(directory / "lyrics.json", result)

        jobs.submit(f"lyrics:{song_id}", task)

    def rename(directory: Path, meta: SongMeta, title: str, artist: str) -> None:
        if title.strip():
            save(directory / "meta.json",
                 meta.model_copy(update={"title": title.strip(), "artist": artist.strip()}))

    def register(incoming: Path, name: str, song_id: str, guess: tuple[str, str] | None = None) -> str:
        """File a new audio file under its content hash. A song seen before keeps its earlier results."""
        try:
            tags = probe(incoming)
        except AudioError as error:
            raise HTTPException(422, str(error)) from error
        directory = song_dir(song_id)
        directory.mkdir(exist_ok=True)
        if not list(directory.glob("source.*")):
            incoming.replace(directory / f"source{incoming.suffix.lower()}")
        if not (directory / "meta.json").exists():
            title, artist = guess_names(name, tags)
            if guess and not (tags.get("title") or tags.get("artist")):
                title, artist = guess
            save(directory / "meta.json", SongMeta(id=song_id, title=title, artist=artist, file_name=name))
        return song_id

    @app.post("/api/songs", response_model=SongStatus)
    def upload(file: UploadFile):
        name = Path(file.filename or "").name
        suffix = Path(name).suffix.lower()
        if suffix not in AUDIO_SUFFIXES:
            raise HTTPException(415, f"只支持这些格式：{' '.join(sorted(AUDIO_SUFFIXES))}")
        with tempfile.TemporaryDirectory(dir=data_dir) as tmp:
            incoming = Path(tmp) / f"source{suffix}"
            digest, size = hashlib.sha256(), 0
            with incoming.open("wb") as out:
                while chunk := file.file.read(1 << 20):
                    size += len(chunk)
                    if size > MAX_UPLOAD_BYTES:
                        raise HTTPException(413, "文件太大（上限 300MB）")
                    digest.update(chunk)
                    out.write(chunk)
            song_id = register(incoming, name, digest.hexdigest()[:16])
        return status_of(song_id)

    def download_status(key: str) -> DownloadStatus:
        task = downloads.get(f"download:{key}")
        if task:
            return DownloadStatus(key=key, status=task.status, stage=task.stage, error=task.error)
        if key in fetched:
            return DownloadStatus(key=key, status="done", song_id=fetched[key])
        raise HTTPException(404, "没有这个下载")

    @app.post("/api/downloads", response_model=DownloadStatus)
    def start_download(request: DownloadRequest):
        try:
            url = fetch.check_url(request.url)
        except AudioError as error:
            raise HTTPException(422, str(error)) from error
        key = hashlib.sha256(url.encode()).hexdigest()[:16]

        def task(progress):
            with tempfile.TemporaryDirectory(dir=data_dir) as tmp:
                file, title, artist = downloader(url, Path(tmp), progress)
                digest = hashlib.sha256()
                with file.open("rb") as stream:
                    while chunk := stream.read(1 << 20):
                        digest.update(chunk)
                progress("检查音频")
                try:
                    fetched[key] = register(file, f"{title}{file.suffix}", digest.hexdigest()[:16], (title, artist))
                except HTTPException as error:
                    raise AudioError(str(error.detail)) from error

        # A link already being fetched is not started twice; its progress is reported instead.
        fetched.pop(key, None)
        downloads.submit(f"download:{key}", task)
        return download_status(key)

    @app.get("/api/downloads/{key}", response_model=DownloadStatus)
    def get_download(key: str):
        return download_status(key)

    @app.get("/api/songs", response_model=list[SongSummary])
    def song_list():
        found = []
        for meta_path in data_dir.glob("*/meta.json"):
            directory = meta_path.parent
            try:
                meta = SongMeta.model_validate_json(meta_path.read_text())
                analysis = load(directory / "analysis.json", SongAnalysis, ANALYSIS_VERSION)
                changed = max(p.stat().st_mtime for p in directory.iterdir() if p.is_file())
            except (OSError, ValueError):
                continue  # a folder being written or damaged is left out rather than failing the list
            found.append(SongSummary(
                id=meta.id, title=meta.title, artist=meta.artist, duration=analysis.duration if analysis else None,
                analysed=analysis is not None, edited=(directory / "edits.json").exists(),
                has_lyrics=load(directory / "lyrics.json", Lyrics, LYRICS_VERSION) is not None, modified=changed))
        return sorted(found, key=lambda s: s.modified, reverse=True)

    @app.get("/api/songs/{song_id}", response_model=SongStatus)
    def status(song_id: str):
        return status_of(song_id)

    @app.post("/api/songs/{song_id}/analyze", response_model=SongStatus)
    def start(song_id: str, request: AnalyzeRequest):
        directory, meta = existing(song_id)
        rename(directory, meta, request.title, request.artist)
        _, meta = existing(song_id)
        wanted = None if request.lyrics == "none" else LyricsRequest(source=request.lyrics, language=request.language)

        def task(progress):
            result = analyzer(source_of(directory), directory, meta, progress)
            # Queued first, so the page never sees a finished analysis with no lyrics on the way.
            if wanted:
                start_lyrics(song_id, wanted)
            save(directory / "analysis.json", result)

        if not load(directory / "analysis.json", SongAnalysis, ANALYSIS_VERSION):
            jobs.submit(f"analysis:{song_id}", task)
        elif wanted:
            start_lyrics(song_id, wanted)
        return status_of(song_id)

    @app.post("/api/songs/{song_id}/reanalyze", response_model=SongStatus)
    def reanalyze(song_id: str):
        """Recognise the chords and beats again. Hand-made chord edits stay until the user restores them."""
        directory, meta = existing(song_id)
        if not load(directory / "analysis.json", SongAnalysis, ANALYSIS_VERSION):
            raise HTTPException(409, "这首歌还没有分析过")

        def task(progress):
            save(directory / "analysis.json", analyzer(source_of(directory), directory, meta, progress))

        jobs.submit(f"reanalysis:{song_id}", task)
        return status_of(song_id)

    @app.post("/api/songs/{song_id}/lyrics", response_model=SongStatus)
    def lyrics(song_id: str, request: LyricsRequest):
        directory, meta = existing(song_id)
        if jobs.busy(f"lyrics:{song_id}"):
            raise HTTPException(409, "歌词正在处理中")
        if request.source != "lrclib":  # picking a library record must not rename the song
            rename(directory, meta, request.title, request.artist)
        start_lyrics(song_id, request)
        return status_of(song_id)

    @app.post("/api/songs/{song_id}/lyrics/candidates", response_model=list[Candidate])
    def candidates(song_id: str, request: CandidatesRequest):
        directory, _ = existing(song_id)
        analysis = load(directory / "analysis.json", SongAnalysis, ANALYSIS_VERSION)
        duration = analysis.duration if analysis else probe(source_of(directory))["duration"]
        try:
            found = lrclib.search(request.title, request.artist, duration)
        except lrclib.LyricsServiceError as error:
            raise HTTPException(502, str(error)) from error
        # The database holds many copies of the same words; list each version of the lyrics once.
        versions: dict[str, Candidate] = {}
        for hit in found:
            if lines := clean_lines(hit["text"]):
                versions.setdefault("".join(letters("".join(lines))), Candidate(
                    **{k: v for k, v in hit.items() if k != "text"}, preview=" / ".join(lines[:2])))
        return list(versions.values())[:20]

    @app.put("/api/songs/{song_id}/lyrics/offset", response_model=SongStatus)
    def offset(song_id: str, request: OffsetRequest):
        directory, _ = existing(song_id)
        with lyrics_lock:
            current = load(directory / "lyrics.json", Lyrics, LYRICS_VERSION)
            if not current:
                raise HTTPException(404, "还没有歌词")
            save(directory / "lyrics.json", current.model_copy(update={"offset": request.offset}))
        return status_of(song_id)

    def check_line(song_id: str, current: Lyrics, index: int, text: str | None, start: float | None) -> None:
        """Refuse a change made from a stale page: the line at this index must be the one the client saw."""
        if jobs.busy(f"lyrics:{song_id}"):
            raise HTTPException(409, "歌词正在处理中")
        if 0 <= index < len(current.lines):
            line = current.lines[index]
            if (text is not None and text != line.text) or (start is not None and abs(start - line.start) > 0.001):
                raise HTTPException(409, "歌词已经变了，请刷新页面后再改")

    @app.put("/api/songs/{song_id}/lyrics/lines/{index}", response_model=SongStatus)
    def edit_lyric_line(song_id: str, index: int, request: LineEditRequest):
        directory, _ = existing(song_id)
        if request.text is None and request.start is None:
            raise HTTPException(422, "没有要改的内容")
        analysis = load(directory / "analysis.json", SongAnalysis, ANALYSIS_VERSION)
        duration = analysis.duration if analysis else probe(source_of(directory))["duration"]
        with lyrics_lock:
            current = load(directory / "lyrics.json", Lyrics, LYRICS_VERSION)
            if not current:
                raise HTTPException(404, "还没有歌词")
            check_line(song_id, current, index, request.expect_text, request.expect_start)
            try:
                changed = edit_line(current, index, request.text, request.start, duration)
            except LineEditError as error:
                raise HTTPException(422, str(error)) from error
            save(directory / "lyrics.json", changed)
        return status_of(song_id)

    @app.delete("/api/songs/{song_id}/lyrics/lines/{index}", response_model=SongStatus)
    def delete_lyric_line(song_id: str, index: int, request: LineDeleteRequest):
        directory, _ = existing(song_id)
        with lyrics_lock:
            current = load(directory / "lyrics.json", Lyrics, LYRICS_VERSION)
            if not current:
                raise HTTPException(404, "还没有歌词")
            check_line(song_id, current, index, request.expect_text, request.expect_start)
            try:
                changed = delete_line(current, index)
            except LineEditError as error:
                raise HTTPException(422, str(error)) from error
            save(directory / "lyrics.json", changed)
        return status_of(song_id)

    @app.put("/api/songs/{song_id}/chords", response_model=SongStatus)
    def edit_chords(song_id: str, edits: ChordEdits):
        directory, _ = existing(song_id)
        analysis = load(directory / "analysis.json", SongAnalysis, ANALYSIS_VERSION)
        if not analysis:
            raise HTTPException(404, "这首歌还没有分析结果")
        if edits.chords[-1].end > analysis.duration + 1:
            raise HTTPException(422, "和弦时间超出了歌曲长度")
        save(directory / "edits.json", edits)
        return status_of(song_id)

    @app.delete("/api/songs/{song_id}/chords", response_model=SongStatus)
    def restore_chords(song_id: str):
        directory, _ = existing(song_id)
        (directory / "edits.json").unlink(missing_ok=True)
        return status_of(song_id)

    @app.get("/api/songs/{song_id}/audio")
    def audio(song_id: str):
        path = song_dir(song_id) / "playback.m4a"
        if not path.exists():
            raise HTTPException(404, "音频还没准备好")
        return FileResponse(path, media_type="audio/mp4")

    if web_dir.is_dir():
        app.mount("/", StaticFiles(directory=web_dir, html=True), name="web")
    return app
