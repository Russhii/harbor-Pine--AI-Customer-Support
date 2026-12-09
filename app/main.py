from contextlib import asynccontextmanager
import logging
from pathlib import Path
import threading

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.api import router as api_router
from app.config import settings
from app.poller import poll_once

logger = logging.getLogger("poller")


def _run_poller(stop_event: threading.Event) -> None:
    logger.info("Background poller started (every %s seconds)", settings.poll_interval_seconds)
    while not stop_event.is_set():
        try:
            count = poll_once()
            if count:
                logger.info("Handled %s new messages", count)
        except Exception:
            logger.exception("Poll failed")
        stop_event.wait(settings.poll_interval_seconds)
    logger.info("Background poller stopped")


@asynccontextmanager
async def lifespan(_: FastAPI):
    stop_event = threading.Event()
    thread: threading.Thread | None = None
    if settings.enable_poller:
        thread = threading.Thread(target=_run_poller, args=(stop_event,), daemon=True)
        thread.start()
    try:
        yield
    finally:
        stop_event.set()
        if thread is not None:
            thread.join(timeout=5)


app = FastAPI(title="AI customer support", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(api_router)


@app.get("/health")
def health() -> dict:
    return {"status": "ok"}


_DIST_DIR = Path(__file__).resolve().parent.parent / "dashboard" / "dist"
if _DIST_DIR.is_dir():
    app.mount("/", StaticFiles(directory=str(_DIST_DIR), html=True), name="dashboard")
