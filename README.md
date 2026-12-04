# guitar-tab

Drop in a song (a local file, or a YouTube / Bilibili link) and get a guitar chord sheet: chords placed above the lyrics, fingering diagrams on the side, and a capo suggestion. It is a local web app. All models run on your machine and your audio is never uploaded.

Built for Chinese, English and Japanese songs, with Japanese the most common case.

## What it does

- **Chords from the recording.** Chord recognition snaps chord changes to detected beats. If the recording is tuned off standard pitch, it is corrected first and times are mapped back to the original.
- **Lyrics with timing.** It looks up the lyrics on LRCLIB (sending only the title and artist). It does not use the library's timestamps. It transcribes the vocals, matches the transcript to the real lyrics line by line, and force-aligns each line to get per-character timing. If nothing is found, it falls back to Whisper transcription.
- **Capo and fingerings.** Tries capo 0 to 7 and scores each by how long the chords are held and how hard the shapes are. Fingering diagrams come from hand-written open chords, barre shapes, then `chords-db`. If the song changes key, the capo can change per section.
- **Play along.** Synced playback highlights the current chord and lyric line and scrolls with it. Speed control and A-B looping are built in.
- **Fix mistakes.** Edit any chord by hand, edit lyrics line by line, re-run recognition without losing your edits, or switch to a different lyrics search result.
- **Song list.** Analysed songs are cached by file hash, so reopening one is instant.

Automatic recognition is not perfect. The chord model reports roughly 78–83% accuracy in its paper, and sung lyrics can be mis-transcribed, so fast manual editing is a core feature.

## Stack

| | |
| :--- | :--- |
| Backend | Python 3.12, FastAPI, managed with `uv` |
| Frontend | Vite, React, TypeScript |
| Chords / beats | `lv-chordia`, `beat-this` |
| Vocals / lyrics | `demucs-mlx`, `mlx-whisper`, Qwen3-ForcedAligner, LRCLIB |
| Links | `yt-dlp` (YouTube and Bilibili domains only) |
| Diagrams | `chords-db`, `svguitar` |

## Requirements

- A Mac with Apple Silicon (M1 or later). Vocal separation and lyric transcription use MLX, so Intel Macs, Windows and Linux are not supported. It was tested on an M4 with 16 GB.
- [`uv`](https://docs.astral.sh/uv/), Node.js and `ffmpeg`. With Homebrew: `brew install uv node ffmpeg`.
- An internet connection on the first run. The models (a few GB) are downloaded then and cached.

## Run it

```bash
git clone https://github.com/Kejunfang/guitar-tab.git
cd guitar-tab
src/scripts/dev.sh              # opens http://127.0.0.1:8000
PORT=8010 src/scripts/dev.sh    # use another port
```

The script installs the backend and frontend dependencies, builds the web page and starts the server. The first start takes a few minutes because of the build and the model downloads. Later starts are quick.

For frontend work with hot reload, keep the backend running and use `cd src/frontend && npm run dev` in another terminal.

### 中文

需要 Apple Silicon 的 Mac，先装好 `uv`、Node 和 `ffmpeg`（`brew install uv node ffmpeg`），首次运行要联网下载几 GB 模型。

```bash
git clone https://github.com/Kejunfang/guitar-tab.git
cd guitar-tab
src/scripts/dev.sh              # 打开 http://127.0.0.1:8000
PORT=8010 src/scripts/dev.sh    # 换端口
```

脚本会自动安装前后端依赖、构建网页并启动服务。第一次启动要几分钟（构建和下载模型），之后很快。

改前端时可以用热更新：后端照常运行，另开终端 `cd src/frontend && npm run dev`。

## Test

```bash
cd src/backend && uv run pytest
cd src/frontend && npm test && npm run build   # build also type-checks
```

## Layout

```
src/backend    FastAPI service and the analysis pipeline
src/frontend   React app: transposition, capo, fingerings and sheet layout live in src/music/
src/scripts    dev server, model spike scripts, chord scoring
docs           design notes (in Chinese): plan, model trial report, lyrics alignment report, todo
```

Analysis results are written to `data/songs/<id>/` as plain JSON. Manual chord edits go in `edits.json` and take priority over the recognised chords.

## Disclaimer

For personal study and practice. The repository contains no audio, lyrics or chord sheets from any song. Songs you analyse stay on your own machine in `data/`, which is git-ignored. Lyrics are fetched on demand from LRCLIB and are not redistributed here. Downloading from video sites may violate their terms of service. You are responsible for following those terms and the copyright law where you live.

## Status and limits

- Bilibili links have not been tested end to end. YouTube has.
- Rap passages are not transcribed well.
- Lyrics and recording line up between about 48% and 98% depending on the song.
- Capo planning handles one key change per song.

The design notes in `docs/` are written in Chinese.
