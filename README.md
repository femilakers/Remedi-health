# ReMedi Health

**Pharmaceutical sustainability and maternal medication safety platform** for hospitals, pharmacies and
primary health centres, designed for Nigeria and adaptable elsewhere. Aligned with UN **SDG 12**
(Responsible Consumption and Production) and **SDG 3** (Good Health and Well-being).

| Module | What it does |
|---|---|
| Inventory | Batch-level stock (batches are never merged), receipts, dispensing, adjustments and disposals; every quantity change is an append-only transaction |
| Expiry monitoring | Days-to-expiry bands (expired, ≤7, ≤30, ≤60, ≤90 days, safe), FEFO ordering and enforcement, projected-unused estimates, expiry report |
| Demand forecasting | Moving average, exponential smoothing and Holt's damped trend chosen by holdout error, optional weekly seasonality, 7/30/90-day forecasts with approximate intervals, shortage and overstock priorities |
| Redistribution network | Eligibility-checked surplus listings, discovery with filters, requests, approval with a professional and regulatory confirmation, dispatch, receipt, end-to-end batch traceability |
| Maternal medication safety | Source-cited references with review status, interaction flags computed on the server, and review requests routed to clinical reviewers. No diagnosis or prescribing. |
| Quality & ADR | Reports of suspected substandard or falsified medicines, batch concerns, damage and adverse drug reactions, a review workflow, follow-up history and NAFDAC escalation |
| Notifications | Expiry, low-stock, shortage, redistribution, transfer, report and review alerts, deduplicated |
| Reports & analytics | Seven reports with date ranges and CSV export, plus sustainability metrics that label recorded figures separately from estimates |
| Administration | Facility registration and verification, membership approval, audit log, profile |

## Quick start: demonstration mode (no setup)

```bash
npm install
npm run dev        # http://localhost:5173
```

Without Supabase credentials the app runs in **Demonstration mode**. It uses a browser-local database
seeded with clearly labelled fictional data: every facility and person carries "(Demo)". The demo
database runs the same business rules as the real Postgres functions. Pick any demo account
(platform admin, hospital admin, pharmacist, staff, clinical reviewer) on the sign-in page. Use
**Reset demo data** in the banner to start over. Nothing leaves the browser.

## Connect Supabase (real authentication and database)

1. Create a free project at [supabase.com](https://supabase.com).
2. **SQL editor**: run, in order:
   - `supabase/migrations/20261128000100_schema.sql`
   - `supabase/migrations/20261128000200_functions.sql`
   - `supabase/migrations/20261128000300_rls.sql`
   - *(optional demo data)* `supabase/seed.sql`, or, if it is too large for the editor, the files in
     `supabase/seed-parts/` one at a time in order (`part-1-of-4.sql` … `part-4-of-4.sql`)
   - *(optional)* `supabase/optional/cron.sql` for daily alert checks (requires the pg_cron extension)

   Or with the Supabase CLI: `supabase link` then `supabase db push`.
3. **Authentication → URL configuration**: set the Site URL to your app URL, and add `<your-url>/reset-password`
   and `<your-url>/login` as redirect URLs.
4. Copy `.env.example` to `.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`
   (**Project settings → API**, the public *anon/publishable* key only).
5. `npm run dev`. Register, then create a facility from the onboarding screen.
6. Make yourself platform administrator (SQL editor, once):
   ```sql
   update public.profiles set role = 'platform_admin' where email = 'you@example.com';
   ```
   Platform admins verify facilities on the **Facility verification** page.

**Using the seeded demo facilities with real accounts.** Create users under Authentication → Users,
then attach each one to a demo facility:
```sql
select public.attach_demo_user('pharmacist@example.com', 'NG-DEMO01', 'pharmacist');
select public.attach_demo_user('reviewer@example.com',  'NG-DEMO02', 'clinical_reviewer');
select public.attach_demo_user('admin@example.com',     null,        'platform_admin');
```
Demo codes: `NG-DEMO01` Harbourview General Hospital, `NG-DEMO02` Savannah Teaching Hospital,
`NG-DEMO03` Riverside Community Pharmacy, `NG-DEMO04` Unity PHC, `NG-DEMO05` Crestline Clinic (pending).
Regenerate the seed (dates are relative to load time) with `npm run seed:sql`.

## Forecasting service (optional)

The browser computes forecasts with the same algorithm, so the service is optional. Use it to move
computation server-side or to extend the models in Python.

```bash
cd forecast-service
python -m venv .venv && .venv/Scripts/activate        # macOS/Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
uvicorn app.main:app --reload --port 8000
```
Set `VITE_FORECAST_API_URL=http://localhost:8000` and `ALLOWED_ORIGINS=http://localhost:5173` (service).
The service receives only an anonymous array of daily numbers, with no facility, medicine or patient data,
and needs no database credentials. If it is unreachable, the app falls back to the browser engine.
The Forecasting page shows which engine produced each result.

## Testing

| Command | What it covers |
|---|---|
| `npm run typecheck` | TypeScript across app, tests and scripts |
| `npm test` | 52 Vitest tests: expiry bands, FEFO, eligibility, forecasting, permissions, analytics, CSV safety, and integration tests of the demo engine (RLS isolation, stock rules, full redistribution lifecycle, reports, reviews, alerts, onboarding) |
| `npm run test:db` | 19 tests against **real PostgreSQL** (see below): migrations and seed apply, anonymous access denied, cross-facility isolation, column grants, no TRUNCATE, role-escalation blocked, FEFO, redistribution lifecycle, report workflow, server-side review flags, deduplicated alerts, audit visibility, facility verification |
| `cd forecast-service && pytest` | 6 tests, including a check that the Python and TypeScript engines produce the same forecast |

`npm run test:db` needs an **empty** Postgres 15+ database in `DATABASE_URL`, for example:
```bash
docker run -d --name ng-pg -p 54329:5432 -e POSTGRES_PASSWORD=postgres postgres:17
DATABASE_URL=postgres://postgres:postgres@localhost:54329/postgres npm run test:db
```
It installs a minimal stand-in for Supabase's `auth` schema (`supabase/tests/00_supabase_stub.sql`), so
never run it against a real Supabase project.

## Deploy

**Frontend (Vercel, free tier)**: import the GitHub repository, framework preset *Vite*, build command
`npm run build`, output `dist`. Add `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and optionally
`VITE_FORECAST_API_URL` as environment variables. `vercel.json` handles SPA routing and security headers.

**Forecasting service**: any container host with a free tier (for example Render, Fly.io or Koyeb) using
`forecast-service/Dockerfile`. Set `ALLOWED_ORIGINS=https://<your-vercel-domain>`. Free hosts may sleep
when idle; the app falls back to the browser engine meanwhile.

**Secrets**: only the public anon key belongs in the frontend. The app refuses to start if a service-role
key is placed in `VITE_SUPABASE_ANON_KEY`. `.env*` files are git-ignored. Never commit real credentials.

## Project structure

```
src/
  domain/        pure business rules (expiry, FEFO, eligibility, forecasting, permissions, analytics)
  data/          DataStore interface + Supabase adapter + demo engine (RLS/trigger/RPC emulation) + demo generator
  services/      feature-level data access used by pages
  auth/          auth context, route guards
  components/    UI kit, charts, layout
  features/      pages per module
supabase/        migrations, generated seed, optional cron, database tests
forecast-service/ FastAPI forecasting service + tests
scripts/         seed generator, forecast CLI
docs/            architecture, security, sustainability method, clinical safety
tests/           Vitest suites
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/SECURITY.md](docs/SECURITY.md),
[docs/SUSTAINABILITY.md](docs/SUSTAINABILITY.md) and [docs/CLINICAL_SAFETY.md](docs/CLINICAL_SAFETY.md).

## Important limitations

- Forecasts are statistical and depend on dispensing being recorded. Annual seasonality (for example rainy-season
  malaria) needs at least a year of history and is not modelled yet. Stock-outs suppress recorded demand.
- "Estimated waste prevented" is an estimate with a documented method. No financial or carbon figures are produced.
- Maternal safety entries in the demo cite public sources but are demonstration content. A qualified reviewer must
  verify every reference before real use.
- Redistribution eligibility checks do not establish legal transferability. Each approval requires the approver to
  confirm that professional and regulatory approval was obtained (for example PCN/NAFDAC and institutional policy).
- Email delivery (signup confirmation, password recovery) uses Supabase Auth's built-in mailer. For production,
  configure custom SMTP in Supabase.
