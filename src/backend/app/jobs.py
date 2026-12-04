"""One background worker: the models run one task at a time to keep memory in check."""

import logging
from concurrent.futures import ThreadPoolExecutor
from threading import Lock
from typing import Callable

from app.pipeline.ingest import AudioError
from app.schema import TaskState

log = logging.getLogger(__name__)
Task = Callable[[Callable[[str], None]], None]


class Jobs:
    """Tracks tasks by key. A finished task is forgotten; its result is whatever it saved."""

    def __init__(self):
        # A single thread also matters because MLX models must run on the thread that loaded them.
        self._pool = ThreadPoolExecutor(max_workers=1)
        self._states: dict[str, TaskState] = {}
        self._lock = Lock()
        self._pending = []

    def get(self, key: str) -> TaskState | None:
        with self._lock:
            return self._states.get(key)

    def busy(self, key: str) -> bool:
        state = self.get(key)
        return bool(state and state.status in ("queued", "running"))

    def submit(self, key: str, task: Task) -> bool:
        """Queue a task unless one with the same key is already waiting or running."""
        with self._lock:
            current = self._states.get(key)
            if current and current.status in ("queued", "running"):
                return False
            self._states[key] = TaskState(status="queued")
            self._pending = [f for f in self._pending if not f.done()]
            self._pending.append(self._pool.submit(self._run, key, task))
        return True

    def _set(self, key: str, state: TaskState | None) -> None:
        with self._lock:
            if state:
                self._states[key] = state
            else:
                self._states.pop(key, None)

    def _run(self, key: str, task: Task) -> None:
        try:
            self._set(key, TaskState(status="running"))
            task(lambda stage: self._set(key, TaskState(status="running", stage=stage)))
            self._set(key, None)
        except AudioError as error:
            self._set(key, TaskState(status="error", error=str(error)))
        except Exception as error:
            log.exception("task %s failed", key)
            self._set(key, TaskState(status="error", error=f"分析出错：{error}"))

    def wait(self) -> None:
        """Block until every queued task, including ones queued by other tasks, has finished."""
        while True:
            with self._lock:
                waiting = [f for f in self._pending if not f.done()]
            if not waiting:
                return
            waiting[0].result()
