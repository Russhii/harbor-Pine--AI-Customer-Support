import threading
import time

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from app.config import settings

_KB_CACHE_TTL_SECONDS = 300
_kb_cache_lock = threading.Lock()
_sections_cache: tuple[float, list[str]] | None = None
_section_entries_cache: dict[str, tuple[float, list[dict]]] = {}


def connect() -> psycopg.Connection:
    return psycopg.connect(
        settings.database_url,
        autocommit=True,
        row_factory=dict_row,
        connect_timeout=10,
    )


def start_event(gmail_message_id: str) -> dict | None:
    """Claim a message. Returns None when it is already handled or in progress."""
    with connect() as conn:
        return conn.execute(
            """
            insert into events (gmail_message_id) values (%s)
            on conflict (gmail_message_id) do update
              set attempts = events.attempts + 1, status = 'processing', error = null
              where events.status = 'failed'
            returning id, attempts
            """,
            (gmail_message_id,),
        ).fetchone()


def finish_event(event_id: int, status: str, result: dict) -> None:
    with connect() as conn:
        conn.execute(
            "update events set status = %s, result = %s, processed_at = now() where id = %s",
            (status, Jsonb(result), event_id),
        )


def fail_event(event_id: int, error: str) -> None:
    with connect() as conn:
        conn.execute(
            "update events set status = 'failed', error = %s where id = %s",
            (error, event_id),
        )


def upsert_ticket(gmail_thread_id: str, customer_email: str, subject: str) -> int:
    with connect() as conn:
        row = conn.execute(
            """
            insert into tickets (gmail_thread_id, customer_email, subject)
            values (%s, %s, %s)
            on conflict (gmail_thread_id) do update set updated_at = now()
            returning id
            """,
            (gmail_thread_id, customer_email, subject),
        ).fetchone()
        return row["id"]


def update_ticket(
    ticket_id: int, status: str, category: str | None = None, proposed_action: str | None = None
) -> None:
    with connect() as conn:
        conn.execute(
            """
            update tickets
            set status = %s, category = coalesce(%s, category),
                proposed_action = %s, updated_at = now()
            where id = %s
            """,
            (status, category, proposed_action, ticket_id),
        )


def save_message(
    ticket_id: int, gmail_message_id: str, direction: str, from_address: str, body: str
) -> None:
    with connect() as conn:
        conn.execute(
            """
            insert into messages (ticket_id, gmail_message_id, direction, from_address, body)
            values (%s, %s, %s, %s, %s)
            on conflict (gmail_message_id) do nothing
            """,
            (ticket_id, gmail_message_id, direction, from_address, body),
        )

        
def list_sections() -> list[str]:
    global _sections_cache
    now = time.monotonic()
    with _kb_cache_lock:
        if _sections_cache is not None and now - _sections_cache[0] < _KB_CACHE_TTL_SECONDS:
            return list(_sections_cache[1])
    with connect() as conn:
        rows = conn.execute("select distinct section from knowledge_base order by section").fetchall()
        sections = [row["section"] for row in rows]
    with _kb_cache_lock:
        _sections_cache = (time.monotonic(), sections)
    return list(sections)


def get_section(section: str) -> list[dict]:
    now = time.monotonic()
    with _kb_cache_lock:
        cached = _section_entries_cache.get(section)
        if cached is not None and now - cached[0] < _KB_CACHE_TTL_SECONDS:
            return list(cached[1])
    with connect() as conn:
        entries = conn.execute(
            "select title, content from knowledge_base where section = %s order by id",
            (section,),
        ).fetchall()
    with _kb_cache_lock:
        _section_entries_cache[section] = (time.monotonic(), entries)
    return list(entries)


def _invalidate_kb_cache(section: str | None = None) -> None:
    global _sections_cache
    with _kb_cache_lock:
        _sections_cache = None
        if section is None:
            _section_entries_cache.clear()
        else:
            _section_entries_cache.pop(section, None)


def list_tickets(status: str | None = None, limit: int = 100) -> list[dict]:
    with connect() as conn:
        if status is not None:
            return conn.execute(
                """
                select id, gmail_thread_id, customer_email, subject, category, status,
                       proposed_action, created_at, updated_at
                from tickets
                where status = %s
                order by updated_at desc
                limit %s
                """,
                (status, limit),
            ).fetchall()
        return conn.execute(
            """
            select id, gmail_thread_id, customer_email, subject, category, status,
                   proposed_action, created_at, updated_at
            from tickets
            order by updated_at desc
            limit %s
            """,
            (limit,),
        ).fetchall()


def get_ticket_with_messages(ticket_id: int) -> dict | None:
    with connect() as conn:
        ticket = conn.execute(
            """
            select id, gmail_thread_id, customer_email, subject, category, status,
                   proposed_action, created_at, updated_at
            from tickets
            where id = %s
            """,
            (ticket_id,),
        ).fetchone()
        if ticket is None:
            return None
        messages = conn.execute(
            """
            select id, ticket_id, gmail_message_id, direction, from_address, body, created_at
            from messages
            where ticket_id = %s
            order by created_at asc, id asc
            """,
            (ticket_id,),
        ).fetchall()
        ticket["messages"] = messages
        return ticket


def list_events(status: str | None = None, limit: int = 100) -> list[dict]:
    with connect() as conn:
        if status is not None:
            return conn.execute(
                """
                select id, gmail_message_id, status, attempts, error, result, created_at, processed_at
                from events
                where status = %s
                order by created_at desc, id desc
                limit %s
                """,
                (status, limit),
            ).fetchall()
        return conn.execute(
            """
            select id, gmail_message_id, status, attempts, error, result, created_at, processed_at
            from events
            order by created_at desc, id desc
            limit %s
            """,
            (limit,),
        ).fetchall()


def get_event(event_id: int) -> dict | None:
    with connect() as conn:
        return conn.execute(
            """
            select id, gmail_message_id, status, attempts, error, result, created_at, processed_at
            from events
            where id = %s
            """,
            (event_id,),
        ).fetchone()


def reset_event_for_retry(event_id: int) -> dict | None:
    with connect() as conn:
        return conn.execute(
            """
            update events
            set status = 'failed', error = null, attempts = 0
            where id = %s
            returning id, gmail_message_id, status, attempts, error, result, created_at, processed_at
            """,
            (event_id,),
        ).fetchone()


def list_kb_entries(section: str | None = None) -> list[dict]:
    with connect() as conn:
        if section is not None:
            return conn.execute(
                """
                select id, section, title, content, updated_at
                from knowledge_base
                where section = %s
                order by id
                """,
                (section,),
            ).fetchall()
        return conn.execute(
            """
            select id, section, title, content, updated_at
            from knowledge_base
            order by section, id
            """
        ).fetchall()


def get_kb_entry(entry_id: int) -> dict | None:
    with connect() as conn:
        return conn.execute(
            "select id, section, title, content, updated_at from knowledge_base where id = %s",
            (entry_id,),
        ).fetchone()


def create_kb_entry(section: str, title: str, content: str) -> dict:
    with connect() as conn:
        row = conn.execute(
            """
            insert into knowledge_base (section, title, content)
            values (%s, %s, %s)
            returning id, section, title, content, updated_at
            """,
            (section, title, content),
        ).fetchone()
    _invalidate_kb_cache(section)
    return row


def update_kb_entry(
    entry_id: int,
    section: str | None = None,
    title: str | None = None,
    content: str | None = None,
) -> dict | None:
    existing = get_kb_entry(entry_id)
    if existing is None:
        return None
    new_section = section if section is not None else existing["section"]
    new_title = title if title is not None else existing["title"]
    new_content = content if content is not None else existing["content"]
    with connect() as conn:
        row = conn.execute(
            """
            update knowledge_base
            set section = %s, title = %s, content = %s, updated_at = now()
            where id = %s
            returning id, section, title, content, updated_at
            """,
            (new_section, new_title, new_content, entry_id),
        ).fetchone()
    _invalidate_kb_cache(existing["section"])
    if new_section != existing["section"]:
        _invalidate_kb_cache(new_section)
    return row


def delete_kb_entry(entry_id: int) -> bool:
    existing = get_kb_entry(entry_id)
    if existing is None:
        return False
    with connect() as conn:
        conn.execute("delete from knowledge_base where id = %s", (entry_id,))
    _invalidate_kb_cache(existing["section"])
    return True