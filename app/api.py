import secrets
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.security import HTTPBasic, HTTPBasicCredentials
from pydantic import BaseModel, Field

from app import db
from app.config import settings
from app.gmail import ESCALATED_LABEL, Gmail
from app.pipeline import handle_message

security = HTTPBasic()


def require_dashboard_auth(credentials: HTTPBasicCredentials = Depends(security)) -> str:
    """Validate HTTP Basic credentials against configured dashboard settings."""
    if not settings.dashboard_password:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Dashboard password is not configured.",
        )
    valid_user = secrets.compare_digest(credentials.username, settings.dashboard_username)
    valid_pass = secrets.compare_digest(credentials.password, settings.dashboard_password)
    if not (valid_user and valid_pass):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid credentials",
            headers={"WWW-Authenticate": "Basic"},
        )
    return credentials.username


router = APIRouter(prefix="/api", dependencies=[Depends(require_dashboard_auth)])


class ReplyRequest(BaseModel):
    body: str = Field(min_length=1)


class KBEntryCreate(BaseModel):
    section: str = Field(min_length=1)
    title: str = Field(min_length=1)
    content: str = Field(min_length=1)


class KBEntryUpdate(BaseModel):
    section: str | None = Field(default=None, min_length=1)
    title: str | None = Field(default=None, min_length=1)
    content: str | None = Field(default=None, min_length=1)


@router.get("/auth/me")
def get_current_user(username: str = Depends(require_dashboard_auth)) -> dict:
    return {"username": username}


@router.get("/tickets")
def list_tickets(
    ticket_status: Literal["open", "answered", "escalated"] | None = Query(
        default=None, alias="status"
    ),
    limit: int = Query(default=100, ge=1, le=500),
) -> list[dict]:
    return db.list_tickets(status=ticket_status, limit=limit)


@router.get("/tickets/{ticket_id}")
def get_ticket(ticket_id: int) -> dict:
    ticket = db.get_ticket_with_messages(ticket_id)
    if ticket is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ticket not found")
    return ticket


@router.post("/tickets/{ticket_id}/reply")
def reply_to_ticket(ticket_id: int, payload: ReplyRequest) -> dict:
    ticket = db.get_ticket_with_messages(ticket_id)
    if ticket is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Ticket not found")

    body_text = payload.body.strip()
    if not body_text:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Reply body cannot be empty"
        )

    gmail = Gmail()
    inbound = [m for m in ticket["messages"] if m["direction"] == "in"]
    if inbound:
        target_msg = gmail.get_message(inbound[-1]["gmail_message_id"])
    else:
        thread = gmail.get_thread(ticket["gmail_thread_id"])
        target_msg = thread["messages"][-1]

    sent = gmail.send_reply(target_msg, body_text)
    db.save_message(ticket_id, sent["id"], "out", gmail.address, body_text)
    gmail.remove_label_from_thread(ticket["gmail_thread_id"], ESCALATED_LABEL)
    db.update_ticket(ticket_id, "answered", proposed_action=None)
    return db.get_ticket_with_messages(ticket_id)


@router.get("/events")
def list_events(
    event_status: Literal["processing", "processed", "skipped", "failed"] | None = Query(
        default=None, alias="status"
    ),
    limit: int = Query(default=100, ge=1, le=500),
) -> list[dict]:
    return db.list_events(status=event_status, limit=limit)


@router.post("/events/{event_id}/retry")
def retry_event(event_id: int) -> dict:
    event = db.get_event(event_id)
    if event is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Event not found")
    db.reset_event_for_retry(event_id)
    handle_message(Gmail(), event["gmail_message_id"])
    return db.get_event(event_id)


@router.get("/kb")
def list_kb(section: str | None = None) -> list[dict]:
    return db.list_kb_entries(section=section)


@router.post("/kb", status_code=status.HTTP_201_CREATED)
def create_kb(payload: KBEntryCreate) -> dict:
    return db.create_kb_entry(payload.section.strip(), payload.title.strip(), payload.content.strip())


@router.put("/kb/{entry_id}")
def update_kb(entry_id: int, payload: KBEntryUpdate) -> dict:
    updated = db.update_kb_entry(
        entry_id,
        section=payload.section.strip() if payload.section is not None else None,
        title=payload.title.strip() if payload.title is not None else None,
        content=payload.content.strip() if payload.content is not None else None,
    )
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="KB entry not found")
    return updated


@router.delete("/kb/{entry_id}")
def delete_kb(entry_id: int) -> dict:
    if not db.delete_kb_entry(entry_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="KB entry not found")
    return {"deleted": True, "id": entry_id}
