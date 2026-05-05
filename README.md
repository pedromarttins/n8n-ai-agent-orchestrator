# Scalable AI Agent Orchestrator with n8n & Redis

[![Stack](https://img.shields.io/badge/stack-n8n%20%7C%20Node.js%20%7C%20Redis%20%7C%20PostgreSQL%20%7C%20Docker-blue)](https://n8n.io)
[![License](https://img.shields.io/badge/license-MIT-green)](LICENSE)

> **English** | [Português](README.pt.md)

A production-grade, multi-channel AI agent orchestration system built on [n8n](https://n8n.io). It manages structured intake conversations via WhatsApp, transcribes voice messages, routes logic through an LLM agent with persistent memory, and escalates qualified leads to a human team — all backed by Redis queues and PostgreSQL persistence.

---

## Business Impact

This architecture is based on a real-world deployment that **reduced manual triage time from days to minutes**. By automating the initial intake interview, the system:

- **Qualifies leads 24/7** without human intervention
- **Buffers rapid-fire messages** through Redis queues, preventing context loss
- **Maintains conversation context** across sessions via PostgreSQL-backed memory
- **Automatically creates CRM entries** with structured data extracted from AI summaries
- **Supports multi-modal input** — text, audio (transcribed via Whisper), and interactive reactions

The result: human specialists only engage when the AI has already gathered all relevant facts, structured them, and assessed urgency.

---

## Architecture Overview

```
WhatsApp Message (Webhook)
        │
        ▼
┌──────────────────┐
│  Session Gate    │  Redis: session_active:{user} (TTL 24h)
│  (Activate/Check)│
└──────┬───────────┘
       │
       ▼
┌──────────────────┐
│  Message Router  │  Text / Audio / Video / Template
└──────┬───────────┘
       │
       ├── Text ──► Redis List (message buffer, 40s window)
       │               │
       │               ▼
       │           Dedup Check → Join → AI Agent
       │
       ├── Audio ─► Fetch Base64 → Transcribe (Whisper) → AI Agent
       │
       └── Template / Video → NoOp (ignored)
       
       ▼
┌──────────────────┐
│   AI Agent       │  GPT-4.1-mini + Think Tool + Calculator
│   (LangChain)    │  PostgreSQL Chat Memory (50-message window)
└──────┬───────────┘
       │
       ▼
┌──────────────────┐
│ Escalation Router│  [ESCALATE_HUMAN] → Notify Team + Create CRM Lead
│                  │  Otherwise → Send Response + Typing Indicator
└──────────────────┘
```

---

## Why Redis + PostgreSQL?

### Redis — Message Queuing & Session State

- **Message buffering**: When a user sends multiple messages in quick succession (common in messaging apps), Redis lists capture all of them. A 40-second wait window aggregates them before processing, so the AI sees the complete context rather than fragmented single messages.
- **Deduplication**: The system checks whether the last queued message equals the current one, preventing double-processing from webhook retries.
- **Session management**: Active sessions are stored as Redis keys with 24-hour TTLs. Session activation/deactivation is controlled via WhatsApp reactions (👍 / ❤️), giving operators simple control without a dashboard.
- **Why not a database?** Redis operations are atomic and in-memory — critical when multiple webhooks fire within milliseconds. The TTL mechanism also provides automatic session expiry with zero application logic.

### PostgreSQL — Structured Persistence

- **Chat memory**: The AI agent's LangChain memory backend stores conversation history in PostgreSQL. Each user gets an isolated memory partition via `sessionKey`, with a configurable 50-message context window. This survives n8n restarts and deployments.
- **Workflow execution state**: n8n itself uses PostgreSQL as its internal database, storing execution history, credentials, and workflow versions.
- **Why not Redis for memory?** Chat history is append-heavy, query-by-user, and must survive reboots. PostgreSQL's relational model and disk durability are a natural fit.

---

## Project Structure

```
.
├── workflows/
│   └── legal-triage-automation.json   # Sanitized n8n workflow
├── scripts/
│   ├── parse-lead-data.js             # Code Node: regex extraction logic
│   └── parse-lead-data.test.js        # Unit tests for the parser
├── docker-compose.yml                 # Full stack: n8n + PostgreSQL + Redis
├── .env.example                       # Environment variable template
├── .gitignore
├── README.md                          # This file (English)
└── README.pt.md                       # Portuguese version
```

---

## Quick Start

### Prerequisites

- Docker & Docker Compose
- An OpenAI API key
- An Evolution API instance (WhatsApp gateway)

### 1. Clone & Configure

```bash
git clone https://github.com/your-username/ai-agent-orchestrator.git
cd ai-agent-orchestrator

cp .env.example .env
# Edit .env with your API keys and configuration
```

### 2. Start the Stack

```bash
docker compose up -d
```

### 3. Import the Workflow

1. Open `http://localhost:5678` and log in
2. Navigate to **Settings → Credentials** and configure:
   - OpenAI API
   - Redis (host: `redis`, password from `.env`)
   - PostgreSQL (host: `postgres`, credentials from `.env`)
   - Evolution API
3. Go to **Workflows → Import from File** and select `workflows/legal-triage-automation.json`
4. **Re-link credentials**: The import dialog will prompt you to map existing credentials or create new ones for each service (OpenAI, Redis, PostgreSQL, Evolution API). Select the credentials you configured in step 2.
5. Activate the workflow

### 4. Run Tests

```bash
node --test scripts/parse-lead-data.test.js
```

---

## Key Workflow Nodes

| Node | Type | Purpose |
|------|------|---------|
| Webhook - Trigger Received | Webhook | Receives WhatsApp messages from Evolution API |
| Normalize Incoming Data | Set | Extracts and normalizes payload fields |
| Is Incoming Message? | Switch | Filters out self-sent (echo) messages |
| Check Active Session | Redis GET | Verifies if user has an active session |
| Gatekeeper | Switch | Routes by activation phrase or existing session |
| Message Type Router | Switch | Branches by text / audio / video / template |
| Push to Redis Queue | Redis PUSH | Buffers messages in a per-user list |
| Wait (Message Buffer) | Wait | 40s aggregation window |
| Deduplication Check | IF | Compares last queued vs current message |
| Fetch Media as Base64 | Evolution API | Retrieves audio/video as base64 |
| Transcribe Audio | OpenAI Whisper | Speech-to-text via Whisper |
| AI Agent | LangChain Agent | GPT-4.1-mini with Think + Calculator tools |
| Postgres Chat Memory | LangChain Memory | Per-user conversation persistence |
| Human Escalation Router | Switch | Detects `[ESCALATE_HUMAN]` marker |
| Send AI Response | Evolution API | Sends the AI's reply via WhatsApp |
| Send Typing Indicator | Evolution API | Sends "typing..." presence |
| Parse Lead Data | Code (JS) | Regex extraction of structured lead fields |
| Create Lead in CRM | HTTP Request | POSTs parsed lead to external CRM |
| Notify Internal Team | Evolution API | Forwards escalation to internal number |

---

## Customization

### Adapting to Your Domain

The workflow is domain-agnostic. The legal triage logic lives entirely in the AI system prompt (`AI_SYSTEM_PROMPT` in `.env`). Replace it with your own intake script and adjust:

1. **Escalation trigger**: Change `[ESCALATE_HUMAN]` to any marker your prompt uses
2. **CRM field mapping**: Modify `parse-lead-data.js` regex patterns and the CRM HTTP request body
3. **Message buffer window**: Adjust the 40s `Wait` node to match your users' typing speed
4. **Session TTL**: Change the 24h Redis key expiry to your desired session duration

### Adding Channels

The webhook-based trigger is channel-agnostic. While the current implementation uses Evolution API (WhatsApp), you can:

- Add a Telegram webhook trigger in parallel
- Route incoming messages through the same session gate and message router
- The AI agent and CRM pipeline remain unchanged

---

## Technical Highlights

- **Idempotent message processing**: Deduplication via Redis list comparison ensures webhook retries don't cause double replies
- **Graceful audio handling**: Audio messages are fetched via Evolution API, converted from base64, transcribed via Whisper, and fed into the same AI agent path as text
- **Session lifecycle via reactions**: Operators can activate (👍) or deactivate (❤️) sessions directly from WhatsApp without a separate dashboard
- **Zero-config session expiry**: Redis TTL automatically cleans up stale sessions after 24 hours

---

## Stack

| Component | Technology | Role |
|-----------|-----------|------|
| Orchestrator | [n8n](https://n8n.io) | Workflow automation & integration |
| AI Model | OpenAI GPT-4.1-mini | Conversational agent |
| Transcription | OpenAI Whisper | Speech-to-text |
| Queue / Cache | Redis 7 | Message buffering & session state |
| Memory / DB | PostgreSQL 16 | Chat memory & execution state |
| Messaging | Evolution API | WhatsApp gateway |
| Runtime | Node.js | Custom code nodes |
| Infrastructure | Docker Compose | Local dev & deployment |

---

## License

MIT — see [LICENSE](LICENSE) for details.

---

*This project is a sanitized, portfolio-ready version of a production system handling thousands of automated conversations per month.*
