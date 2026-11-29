# Aira Database & Alembic Migrations Guide

This document describes Aira's database engine configuration, Alembic migration workflow, PostgreSQL 16+ vs. SQLite compatibility guarantees, and the Stage 1B policy for legacy unauthenticated records.

---

## 1. Supported Database Engines (`backend/app/db/session.py`)

- **Local Development / CI SQLite (`sqlite:///...`):**
  - Automatically creates parent directories for file-backed SQLite URLs (and uses `StaticPool` for `:memory:`).
  - Attaches a SQLAlchemy `"connect"` hook running `PRAGMA foreign_keys=ON`, `PRAGMA journal_mode=WAL`, and `PRAGMA busy_timeout=5000` (when file-backed) so `ON DELETE CASCADE` / `ON DELETE SET NULL` and write concurrency behave consistently.
- **Production / CI PostgreSQL 16+ (`postgresql+psycopg://...`):**
  - Configured with `pool_pre_ping=True`, `pool_recycle=1800`, `pool_size=10`, and `max_overflow=20`.
  - Uses explicit `is True` (`confirmed_completed IS TRUE`) and dialect-native partial indexes for PostgreSQL strict Boolean and constraint semantics.
  - Automatically normalizes Render/libpq `postgres://` and `postgresql://` connection URIs to `postgresql+psycopg://` via `normalize_database_url()` so both Alembic (`backend/alembic/env.py`) and runtime engines (`backend/app/db/session.py`) use the installed `psycopg` v3 driver consistently.

---

## 2. Production Schema Management & Render Migration Rules

- **No runtime DDL or SQLite fallback in production:** `backend/app/main.py` skips `init_db()` (`Base.metadata.create_all()`) whenever `AIRA_ENV="production"`, and both `Settings` and `create_app()` unconditionally enforce `settings.is_postgresql` (rejecting all SQLite URLs, malformed URIs, and unsupported database schemes).
- **Safe Startup Migration Gating (`render.yaml` & `backend/alembic/env.py`):** Render Free Web Services do not support `preDeployCommand`. Instead, `render.yaml` executes `cd backend && alembic upgrade head && uvicorn app.main:app ... --workers 1` before serving traffic. Repeated or overlapping deployment migrations against PostgreSQL (direct or Neon `-pooler`) are serialized atomically via a transaction-scoped `SELECT pg_advisory_xact_lock(748392014512345)` inside `alembic/env.py`. Any failed migration aborts container startup cleanly rather than serving with an incompatible schema.
- **Single-worker guarantee on Free tier:** Uvicorn runs with `--workers 1`, never spawning concurrent runtime workers that race on DDL.
- **Safe rollback & recovery:** Do **not** rely on blind `alembic downgrade` in production after destructive data/column changes. Always verify forward/backward transitions (`alembic upgrade head`, `alembic downgrade base`) in CI against PostgreSQL 16 first, take a Neon branch / snapshot / Point-in-Time Recovery (PITR) checkpoint before destructive releases, and recover from failed or destructive schema deployments by redeploying the matching code revision or restoring the PostgreSQL snapshot/PITR point.
- **Expand-and-contract discipline:** Schema changes that remove or tighten constraints/columns should be split across releases so rolling workers never read dropped columns.

---

## 3. Revision History (`backend/alembic/versions/`)

| Revision ID | Down Revision | Scope |
|---|---|---|
| `20260507_0001` | `None` | Baseline Phase 5 + Phase 7 tables (`household_profiles`, `household_members`, `indoor_observations`, `impact_events`) with `ck_impact_events_confirmed_only` fixed to `confirmed_completed IS TRUE` for PostgreSQL compatibility. |
| `20261128_0002` | `20260507_0001` | Stage 1B tables (`users`, `auth_sessions`, `auth_verification_tokens`), `owner_user_id` columns + `ON DELETE CASCADE` foreign keys + indexes on `household_profiles` and `impact_events`, and replacement of global `uq_impact_events_idempotency_key` with per-owner partial unique index `uq_impact_events_owner_idempotency` (`WHERE owner_user_id IS NOT NULL AND idempotency_key IS NOT NULL`). |

---

## 4. Legacy Unowned Data Policy (`backend/app/db/migrations_policy.py`)

Pre-Stage-1B `household_profiles` and `impact_events` rows had no owner user ID.

- `LEGACY_UNOWNED_DATA_POLICY` mandates that Stage 1B migrations **never silently assign unowned rows** to an arbitrary registered account (for example, "first registered user").
- Existing rows remain **quarantined with `owner_user_id = NULL`**, making them unreachable from every authenticated `/api/v1/household/*` and `/api/v1/impact/*` query, until an explicit operator script audits, archives, deletes, or reassigns them.
- Operators can inspect pre-migration or quarantined counts read-only via `inspect_legacy_unowned_data(engine)`.

---

## 5. Common Alembic Commands

Run inside `backend/` (where `backend/alembic.ini` resides) with `AIRA_DATABASE_URL` exported:

```bash
cd backend
source .venv/bin/activate

# Apply all migrations up to HEAD
alembic upgrade head

# Inspect current revision and history
alembic current
alembic history --verbose

# Test rollback cleanly in staging/CI
alembic downgrade base && alembic upgrade head
```

For fresh PostgreSQL deployments managed with `docker-compose.yml`, the CI job `backend-postgres` in `.github/workflows/ci.yml` verifies double-apply idempotency (`upgrade head`, `upgrade head`), clean rollback (`downgrade base`), re-upgrade (`upgrade head`), and live SQL constraints on PostgreSQL 16.
