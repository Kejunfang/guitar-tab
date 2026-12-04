# 扒谱应用：项目说明

放进一首歌（本地文件或 YouTube / B站链接），得到歌词上标和弦的吉他谱、右侧按法图和 capo 建议。本机网页应用，模型本地运行。用中文和用户交流。

完整方案见 [plan.md](plan.md)，模型试跑结果见 [spike-report.md](spike-report.md)，没做完的事见 [todo.md](todo.md)。

## 目录约定

- 代码全部放在 `src/`（`backend/`、`frontend/`、`scripts/`）
- 说明类文档全部放在 `docs/`；根目录的 `CLAUDE.md` 引用本文件，另有一行指向 `todo.md` 的备注（用户加的，保留）
- `samples/`：用户提供的试跑歌曲，命名为 `歌手 - 歌名.扩展名`（不进版本库）
- `data/`：分析结果和测试音频（不进版本库）

## 进度

- 第 0 步（模型试跑）：完成，见 spike-report.md。
- 第 1 步（拖入文件、和弦谱、capo、按法图、同步播放）：完成。
- 第 2 步（歌词、和弦标在歌词上方、转调时分段换 capo）：完成，见 lyrics-report.md。
- 第 4 步：手动改和弦、歌词逐行修改、歌曲列表、变速和 A-B 循环、重新识别和弦，均已完成。
- 第 3 步（视频链接）：完成（YouTube 实测通过，B站没有实测）。
- 自动滚动（播放时跟随当前行，可关）：完成。

## 启动

```bash
src/scripts/dev.sh              # 打开 http://127.0.0.1:8000
PORT=8010 src/scripts/dev.sh    # 换端口
```

改前端时可以用热更新：后端照常运行，另开终端 `cd src/frontend && npm run dev`。

## 测试

```bash
cd src/backend && uv run pytest
cd src/frontend && npm test && npm run build   # build 同时做类型检查
```

浏览器验证用本机 Chrome（Playwright，`channel="chrome"`）。Claude in Chrome 连接的是另一台电脑，访问不到本机服务。

## 代码结构

- 后端只产出事实，写到 `data/songs/<id>/`：`analysis.json`（节拍、实际音高的和弦、调音偏移）和 `lyrics.json`（逐字时间）。`<id>` 是文件内容哈希。结构变了就提高 `app/schema.py` 里对应的版本号。
- `edits.json` 是手动改过的完整和弦序列（实际音高）。它优先于 `analysis.json`，重新分析不会覆盖；删掉即恢复识别结果。
- `vocals16.wav` 和 `heard-<语言>.json` 是缓存，换歌词时直接复用。
- 编辑逻辑在 `music/edit.ts`，自动保存的顺序保证在 `saver.ts`。编辑时每个和弦对应一个段（不简化、不合并），段序号就是和弦序号。
- 移调、capo、按法、排版（含和弦落在哪个字上）都在前端 `src/frontend/src/music/`。
- 按法优先级见 `voicing.ts`：手写常用开放和弦 → E/A 型横按 → `chords-db` → 搜索。`chords-db` 数据取自其主分支（MIT，许可证在同目录）。
- **不要使用歌词库的时间轴**（原因见 lyrics-report.md）。定位方法在 `app/pipeline/align.py`。改定位或听写策略时，可以把时间轴当评测参照：只用和录音一致的歌（试过《Perfect》《满ちてゆく》《再会》），先扣掉整体偏移。
- 录音偏离标准音 10 音分以上时，先校音高再识别和弦（`analyze.py`），时间换算回原曲。不校的话偏低的歌基本识别不对：合成音频偏低 34 音分时只对 9%。
- 查歌词库前用 `tidy_title` 去掉歌名里的“Official Video”之类，否则常常一条都查不到。
- 自动滚动在 `hooks/useFollow.ts`。变速和循环在 `hooks/useLoop.ts`、`music/loop.ts`。
- 视频链接：`pipeline/fetch.py` 只放行 YouTube / B站域名，下载在 `app.state.downloads`（独立于模型任务的队列）里做，下载完和上传走同一个 `register`。
- 重新识别用 `reanalysis:<id>` 任务；新结果带 `created` 时间，前端据此重新载入。手动改过的和弦保留。
- 逐行改歌词：`pipeline/line_edit.py`。改字后新字在这一行原有的时间里均分；改时间整行平移。
- 所有模型任务在同一个后台线程里串行执行；MLX 模型必须在加载它的线程上运行。

## 试跑脚本（第 0 步用，可不跑）

在 `src/backend` 下执行：

```bash
uv run python ../scripts/make_test_audio.py ../../data/testaudio
uv run --group spike python ../scripts/spike.py ../../samples/*
```
