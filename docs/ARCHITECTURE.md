# Architecture

```
React + TypeScript (Vite, Tailwind, Recharts)
        │  pages (src/features) → services (src/services) → DataStore (src/data)
        │
        ├── SupabaseStore ──► Supabase: Auth · PostgREST · PostgreSQL (RLS + SECURITY DEFINER functions)
        │
        ├── LocalStore (demo mode) ──► in-browser engine emulating the same RLS, grants, triggers and functions
        │
        └── forecasting: in-browser engine (src/domain/forecasting.ts)  or  FastAPI service (forecast-service/)
```

## Layers

- **`src/domain`** holds pure functions: expiry bands, FEFO, eligibility, projected-unused stock, forecasting,
  permissions and analytics. They have no I/O and are fully unit-tested.
- **`src/data`** defines one `DataStore` interface (`select / get / insert / update / remove / rpc`) and two adapters:
  - `SupabaseStore` connects to a real Supabase project. Postgres enforces security.
  - `LocalStore` + `Engine` run demonstration mode. `engine.ts` mirrors the RLS policies and column grants,
    and `rpc.ts` ports each SQL function. The mode is selected automatically from the environment variables.
- **`src/services`** wraps feature-level queries and RPCs.
- **`src/features`** contains the pages, one folder per module, all built from the shared UI kit in `src/components`.

## Data model (PostgreSQL)

| Area | Tables |
|---|---|
| Identity | `profiles` (1:1 with `auth.users`), `facilities`, `facility_memberships` |
| Inventory | `medicines` (per facility), `medicine_batches` (unique per medicine + batch number), `inventory_transactions` (append-only), `expiry_alerts`, `forecast_records` |
| Network | `surplus_listings` (snapshot of product data so other facilities never read your inventory), `redistribution_requests`, `transfer_records` |
| Safety | `maternal_safety_references`, `medication_interaction_flags`, `medication_reviews`, `quality_reports`, `adr_reports`, `report_followups` |
| Platform | `notifications`, `audit_logs` |

Text columns use `CHECK` constraints rather than enums so new values can be added with a simple migration.
Every quantity change writes a row to `inventory_transactions` with `quantity_after`, so batch balances can be
reconciled (the seed and the tests verify `sum(changes) = quantity` for every batch).

## Server-side operations (RPCs)

All state transitions run inside `SECURITY DEFINER` functions that re-check identity, role, facility ownership and
eligibility:

`register_facility`, `request_membership`, `decide_membership`, `set_facility_verification`, `add_medicine_batch`,
`record_stock_movement` (FEFO enforcement, committed-stock protection), `set_batch_status` (withdraws listings and
cancels requests when a batch becomes ineligible), `create_surplus_listing`, `withdraw_surplus_listing`,
`request_redistribution`, `review_redistribution_request` (requires regulatory confirmation),
`cancel_redistribution_request`, `dispatch_transfer`, `receive_transfer` (re-creates the batch with the same batch
number at the receiver), `refresh_alerts`, `update_report_status`, `add_report_followup`,
`review_medication_record`, `platform_stats`.

## Redistribution lifecycle

```
batch (eligible) ─► listing [open] ─► request [pending] ─► approved (+regulatory confirmation; qty reserved)
                                                      └─► rejected / cancelled
approved ─► dispatch: source batch −qty (transfer_out) ─► transfer [in_transit]
         ─► receive: destination batch +qty (transfer_in, same batch no.) ─► transfer [received], request [fulfilled]
```

## Forecasting

See the header of `src/domain/forecasting.ts`. Python (`forecast-service/app/forecasting.py`) implements the same
algorithm, and a test checks that both engines agree. Forecasts are computed on demand. "Save forecast snapshot"
persists 7/30/90-day records to `forecast_records`, and a 30-day projected shortfall triggers a shortage notification.

## Notifications

Event notifications are created inside the relevant functions and triggers. Expiry and low-stock checks run through
`refresh_alerts()`, which is called after sign-in (throttled), by **Run checks now**, and optionally daily by pg_cron
(`supabase/optional/cron.sql`). A `(user_id, dedupe_key)` unique constraint prevents duplicates.
