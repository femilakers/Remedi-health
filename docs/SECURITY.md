# Security and data protection

## Model

The browser is untrusted. Every rule that matters is enforced in PostgreSQL. UI permission checks only hide controls.

| Control | Implementation |
|---|---|
| Authentication | Supabase Auth (email + password, confirmation, recovery). Passwords need at least 10 characters with letters and numbers (raise the policy further in the Supabase dashboard). |
| Default deny | All table privileges and function `EXECUTE` are revoked from `anon` and `authenticated` (including Supabase's default `TRUNCATE`, which bypasses RLS), and default privileges for future objects are revoked too. Access is then granted explicitly. |
| Row Level Security | Enabled on every table. A facility's inventory, transactions, forecasts, alerts, reviews and reports are visible only to **active** members of that facility. Listings are visible to verified facilities while open. Notifications are visible only to their recipient. |
| Column grants | Users can update only their profile name and registration number, never `role` or `facility_id`. Batch quantities and statuses cannot be updated directly. Facility verification status is platform-admin only (also guarded by a trigger). |
| Server-side operations | Stock movements, listings, requests, approvals, transfers, report statuses and memberships go through `SECURITY DEFINER` functions with `search_path` pinned. These functions re-check identity, role, ownership and eligibility. |
| Role assignment | New users always start as `facility_staff` with no facility. Client metadata is never trusted for roles. Roles change only through membership approval by a facility admin (no self-approval) or by a platform admin. |
| Audit trail | Triggers write `audit_logs` for facilities, memberships, medicines, batches, listings, requests, transfers, references, reviews and reports. There is no insert, update or delete grant, so the log cannot be edited from the app. |
| Secrets | Only the public anon key is used in the browser. The app refuses to start with a service-role or secret key. `.env*` files are git-ignored. The forecasting service needs no credentials. |
| Input validation | Forms validate input client-side. Postgres `CHECK` constraints and function checks validate it server-side. The CSV export neutralises spreadsheet formula injection. Source URLs must be `https://`. |
| HTTP headers | `vercel.json` sets `X-Frame-Options: DENY`, `nosniff`, a referrer policy and a permissions policy. |

## Privacy and patient data

The platform is designed **not** to store patient-identifiable data:

- Medication review requests record medicines, pregnancy stage and a free-text concern. There are no name, date of
  birth or hospital number fields.
- ADR reports record an age group, not a date of birth.
- Submit forms require the reporter to confirm that no identifiers are included.

Free-text fields could still receive identifiers by mistake. Train users and consider periodic review. If the system
is extended to hold personal data, assess compliance with the Nigeria Data Protection Act (2023).

## Verified tests

`npm run test:db` checks, against real PostgreSQL, that:

- anonymous users are denied
- facilities are isolated from each other
- direct quantity edits and transaction inserts are denied
- `TRUNCATE` is denied
- role self-escalation is denied
- internal helper functions are not callable
- report status changes are reviewer-only
- verification is platform-admin only

## Known limitations

- Demonstration mode has no security boundary: all data lives in the user's own browser. It is intended for demos only.
- Transfer and request audit rows are attributed to the supplying facility. The receiving facility sees its own batch
  and transaction records.
- Rate limiting relies on Supabase's built-in Auth and API limits.
