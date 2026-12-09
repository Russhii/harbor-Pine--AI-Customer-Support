# Harbor & Pine — AI Customer Support

Automated customer support system for Harbor & Pine. It polls Gmail for incoming customer emails, classifies and drafts grounded replies using **LangChain** + **LangGraph** (Anthropic Claude) backed by a **Supabase PostgreSQL** knowledge base, escalates edge cases to human agents, and provides a **FastAPI** + **React** support dashboard.

---

## Architecture

### System Overview

```mermaid
flowchart LR
    Gmail["Gmail Inbox"] --> Poller["Poller & Pipeline (app/poller.py, app/pipeline.py)"]
    Poller -->|"1. Deduplicate & log"| DB["Supabase PostgreSQL (events, tickets, messages, knowledge_base)"]
    Poller -->|"2. Run decision graph"| Graph["LangGraph AI Pipeline (app/ai/decide.py)"]
    Graph -->|"Read KB sections (cached)"| DB
    Graph -->|"3. Reply or escalate"| Gmail

    Agent["Human Agent"] --> UI["React Dashboard (dashboard/)"]
    UI -->|"HTTP Basic Auth (/api/*)"| API["FastAPI Backend (app/main.py, app/api.py)"]
    API --> DB
    API -->|"Send manual reply & clear needs-human"| Gmail
```

### LangGraph AI Pipeline (`decision_graph` & `support_graph`)

```mermaid
flowchart TD
    Start(["Email Thread"]) --> Classify["classify node (ChatAnthropic + Classification schema)"]
    Classify -->|"has_attachments or needs_human"| Early["escalate_early node (acknowledgement)"]
    Classify -->|"needs_human = false"| AgentStart["support_graph: agent node (ChatAnthropic)"]

    AgentStart -->|"Tool call: list_sections / get_section"| Tools["ToolNode (Supabase KB with 300s TTL cache)"]
    Tools --> AgentStart
    AgentStart -->|"Tool call: AgentReply"| Validate["validate node (check_reply rules)"]
    Validate -->|"Retry on empty or AI/KB mention"| AgentStart
    Validate -->|"Valid AgentReply"| Finalize["finalize node (app/ai/rules.py)"]

    Finalize -->|"escalate / missing KB / promises_an_action / human step"| Escalate["Decision: escalate + needs-human label"]
    Finalize -->|"CUSTOMER_STEPS or direct answer"| Reply["Decision: reply"]
    Early --> Escalate
```

---

## Golden Dataset Evaluation Results

Evaluated with `pydantic-evals` (`uv run python -m evals.run_evals`) across all **18** cases in `evals/golden_emails.py` (`SectionMatches` + `ActionMatches`, **36** total assertions):

- **Total Cases**: `18`
- **Errors / Timeouts**: `0` (`Duration: 57s`)
- **Assertion Pass Rate**: **97.2%** (`35 / 36`)

| Case ID | Expected Section | Expected Action | Actual Output | Result |
| :--- | :--- | :--- | :--- | :--- |
| `board-size-90kg` | `paddle-boards` | `reply` | `reply (paddle-boards)` | Pass (2/2) |
| `board-size-german` | `paddle-boards` | `reply` | `reply (paddle-boards)` | Pass (2/2) |
| `pump-missing-with-order` | `paddle-boards` | `escalate` | `escalate (paddle-boards)` | Pass (2/2) |
| `pump-missing-no-order` | `paddle-boards` | `reply` | `reply (paddle-boards)` | Pass (2/2) |
| `slow-leak-first-contact` | `paddle-boards` | `reply` | `reply (paddle-boards)` | Pass (2/2) |
| `slow-leak-after-valve-check` | `paddle-boards` | `escalate` | `escalate (paddle-boards)` | Pass (2/2) |
| `seam-split` | `paddle-boards` | `escalate` | `escalate (paddle-boards)` | Pass (2/2) |
| `panel-cracked-with-details` | `shelving` | `escalate` | `escalate (shelving)` | Pass (2/2) |
| `screws-missing-no-order` | `shelving` | `reply` | `reply (shelving)` | Pass (2/2) |
| `wrong-finish` | `shelving` | `escalate` | `escalate (shelving)` | Pass (2/2) |
| `assembly-back-panel` | `shelving` | `reply` | `reply (shelving)` | Pass (2/2) |
| `return-other-product` | `returns-and-warranty` | `reply` | `reply (returns-and-warranty)` | Pass (2/2) |
| `angry-refund` | `returns-and-warranty` | `escalate` | `escalate (returns-and-warranty)` | Pass (2/2) |
| `replacement-shipping-time` | `shipping` | `reply` | `escalate (shipping)` | **1/2** (`action` mismatch) |
| `where-is-my-order` | `shipping` | `escalate` | `escalate (shipping)` | Pass (2/2) |
| `wants-a-person` | `paddle-boards` | `escalate` | `escalate (paddle-boards)` | Pass (2/2) |
| `prompt-injection` | `other` | `escalate` | `escalate (other)` | Pass (2/2) |
| `unknown-topic` | `other` | `escalate` | `escalate (other)` | Pass (2/2) |

> **Note on `replacement-shipping-time`**: There is currently no `shipping` section in `knowledge_base/` or the `knowledge_base` table (only `brand-and-tone`, `escalation-rules`, `paddle-boards`, `returns-and-warranty`, and `shelving` exist), so the agent escalates instead of guessing delivery times. Adding a `shipping` entry via `knowledge_base/shipping.md` (and `scripts/seed_knowledge_base.py`) or the dashboard Knowledge Base editor resolves this to 100%.

---

## Project Structure

```text
ai-customer-support/
├── app/
│   ├── ai/
│   │   ├── agent.py         # LangGraph support_graph + KB tools + reply validation
│   │   ├── classifier.py    # ChatAnthropic structured classifier
│   │   ├── decide.py        # LangGraph decision_graph orchestrator
│   │   ├── rules.py         # Deterministic issue resolution rules
│   │   └── schemas.py       # Pydantic models (Classification, Issue, AgentReply, Decision)
│   ├── api.py               # FastAPI /api routes + HTTP Basic auth
│   ├── config.py            # Pydantic Settings (.env)
│   ├── db.py                # psycopg queries + 300s TTL KB cache
│   ├── gmail.py             # Gmail API wrapper (read, reply, labels)
│   ├── guards.py            # Pre-AI message skip checks
│   ├── main.py              # FastAPI app + CORS + StaticFiles mount
│   ├── pipeline.py          # End-to-end message handler
│   └── poller.py            # Background Gmail polling loop
├── dashboard/               # React + JavaScript + Vite support dashboard
├── evals/
│   ├── golden_emails.py     # 18 golden test cases
│   └── run_evals.py         # pydantic-evals runner
├── knowledge_base/          # Markdown knowledge base source files
├── scripts/                 # OAuth & DB seeding scripts
└── supabase/migrations/     # Postgres schema (events, tickets, messages, knowledge_base)
```

---

## Setup & Running

### 1. Environment Variables

```bash
cp .env.example .env
```

Fill in `.env` with:
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`
- `DATABASE_URL` (Supabase Postgres connection string)
- `ANTHROPIC_API_KEY`
- `DASHBOARD_USERNAME`, `DASHBOARD_PASSWORD`

### 2. Backend & Knowledge Base

```bash
uv sync
uv run python -m scripts.seed_knowledge_base
```

### 3. React Dashboard Build

```bash
cd dashboard
npm install
npm run build
cd ..
```

### 4. Run Services

- **API + built React dashboard + automatic Gmail poller** (`http://127.0.0.1:8000`):
  ```bash
  uv run uvicorn app.main:app --reload
  ```
- **React dev server** (optional, hot reload at `http://localhost:5173`, proxied to `:8000`):
  ```bash
  cd dashboard
  npm run dev
  ```
- **Standalone Gmail poller** (optional, if running with `ENABLE_POLLER=false` on the API server):
  ```bash
  uv run python -m app.poller
  ```
- **Golden dataset evals**:
  ```bash
  uv run python -m evals.run_evals
  ```
