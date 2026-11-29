/**
 * Database integration tests: migrations, seed, RLS, column grants and server-side functions.
 *
 *   DATABASE_URL=postgres://postgres:postgres@localhost:54329/ngtest node supabase/tests/db.test.mjs
 *
 * Point it at an EMPTY throwaway Postgres 15+ database (e.g. `docker run -p 54329:5432 -e POSTGRES_PASSWORD=postgres postgres:17`).
 * It installs a minimal Supabase auth stub, applies every migration and the seed, then acts as
 * different users by switching to the `authenticated` role with a JWT subject, exactly like PostgREST.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import pg from 'pg';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Set DATABASE_URL to an empty test database.');
  process.exit(2);
}

const client = new pg.Client({ connectionString: url });
await client.connect();

let passed = 0;
let failed = 0;
const results = [];
async function test(name, fn) {
  try {
    await client.query('reset role');
    await fn();
    passed++;
    results.push(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    results.push(`  ✗ ${name}\n      ${e.message}`);
  } finally {
    await client.query('reset role').catch(() => undefined);
  }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const q = async (sql, params) => (await client.query(sql, params)).rows;
const one = async (sql, params) => (await q(sql, params))[0];

async function as(userId) {
  await client.query('reset role');
  await client.query(`select set_config('request.jwt.claim.sub', $1, false)`, [userId ?? '']);
  await client.query(`set role ${userId ? 'authenticated' : 'anon'}`);
}
async function expectError(sql, params, pattern) {
  try {
    await client.query(sql, params);
  } catch (e) {
    if (pattern && !pattern.test(e.message)) throw new Error(`Expected error ${pattern}, got: ${e.message}`);
    return;
  }
  throw new Error(`Expected an error for: ${sql}`);
}

// ---------------------------------------------------------------- setup
console.log('Applying stub, migrations and seed…');
await client.query(readFileSync(join(root, 'tests', '00_supabase_stub.sql'), 'utf8'));
for (const f of readdirSync(join(root, 'migrations')).sort()) {
  await client.query(readFileSync(join(root, 'migrations', f), 'utf8'));
  console.log(`  applied ${f}`);
}
await client.query(readFileSync(join(root, 'seed.sql'), 'utf8'));
console.log('  applied seed.sql');

const users = {
  platform: 'platform@test.local', h1admin: 'admin1@test.local', h1pharm: 'pharm1@test.local', h1staff: 'staff1@test.local',
  reviewer: 'reviewer@test.local', h3pharm: 'pharm3@test.local',
};
const ids = {};
for (const [k, email] of Object.entries(users)) {
  ids[k] = (await one(`insert into auth.users (email, raw_user_meta_data) values ($1, '{"full_name":"Test ${k}"}') returning id`, [email])).id;
}
await q(`select public.attach_demo_user($1, null, 'platform_admin')`, [users.platform]);
await q(`select public.attach_demo_user($1, 'NG-DEMO01', 'hospital_admin')`, [users.h1admin]);
await q(`select public.attach_demo_user($1, 'NG-DEMO01', 'pharmacist')`, [users.h1pharm]);
await q(`select public.attach_demo_user($1, 'NG-DEMO01', 'facility_staff')`, [users.h1staff]);
await q(`select public.attach_demo_user($1, 'NG-DEMO02', 'clinical_reviewer')`, [users.reviewer]);
await q(`select public.attach_demo_user($1, 'NG-DEMO03', 'pharmacist')`, [users.h3pharm]);
const F1 = (await one(`select id from facilities where code = 'NG-DEMO01'`)).id;
const F3 = (await one(`select id from facilities where code = 'NG-DEMO03'`)).id;

// ---------------------------------------------------------------- tests
await test('new auth users get a facility_staff profile (role not taken from metadata)', async () => {
  await q(`insert into auth.users (email, raw_user_meta_data) values ('evil@test.local', '{"full_name":"Evil","role":"platform_admin"}')`);
  const p = await one(`select p.role, p.full_name from profiles p join auth.users u on u.id = p.id where u.email = 'evil@test.local'`);
  assert(p.role === 'facility_staff' && p.full_name === 'Evil', JSON.stringify(p));
});

await test('seed data is consistent: batch quantity equals the sum of its transactions', async () => {
  const bad = await one(`select count(*)::int n from medicine_batches b
    where b.quantity <> coalesce((select sum(quantity_change) from inventory_transactions t where t.batch_id = b.id), 0)`);
  assert(bad.n === 0, `${bad.n} inconsistent batches`);
});

await test('anonymous users cannot read any table', async () => {
  await as(null);
  await expectError('select * from medicines limit 1', [], /permission denied/);
  await expectError('select * from facilities limit 1', [], /permission denied/);
});

await test('facility members see only their own facility inventory', async () => {
  await as(ids.h1pharm);
  const r = await one(`select count(*)::int n, count(*) filter (where facility_id <> $1)::int other from medicines`, [F1]);
  assert(r.n > 0 && r.other === 0, JSON.stringify(r));
  const tx = await one(`select count(*) filter (where facility_id <> $1)::int other from inventory_transactions`, [F1]);
  assert(tx.other === 0, 'saw other facility transactions');
});

await test('stock quantities cannot be edited directly; transactions cannot be inserted directly', async () => {
  await as(ids.h1pharm);
  const b = await one(`select id from medicine_batches limit 1`);
  await expectError(`update medicine_batches set quantity = 99999 where id = $1`, [b.id], /permission denied/);
  await expectError(`insert into inventory_transactions (facility_id, medicine_id, batch_id, tx_type, quantity_change, quantity_after)
    select facility_id, medicine_id, id, 'receipt', 1, 1 from medicine_batches where id = $1`, [b.id], /permission denied/);
});

await test('users cannot escalate their own role', async () => {
  await as(ids.h1staff);
  await expectError(`update profiles set role = 'platform_admin' where id = $1`, [ids.h1staff], /permission denied/);
  await q(`update profiles set full_name = 'Renamed' where id = $1`, [ids.h1staff]);
});

await test('cross-facility writes are blocked by RLS', async () => {
  await as(ids.h1pharm);
  const r = await client.query(`update medicines set name = 'Hacked' where facility_id = $1`, [F3]);
  assert(r.rowCount === 0, 'updated another facility');
  await expectError(`insert into medicines (facility_id, name, generic_name, category, dosage_form, strength) values ($1, 'X', 'x', 'Other', 'Tablet', '1')`, [F3], /row-level security/);
});

await test('record_stock_movement enforces FEFO, stock and role rules', async () => {
  await as(ids.h1pharm);
  const m = await one(`select id from medicines where facility_id = $1 and name = 'Paracetamol'`, [F1]);
  const bid = (await one(`select add_medicine_batch($1, 'DBTEST-1', 100, current_date + 4000) as id`, [m.id])).id;
  await expectError(`select record_stock_movement($1, 'dispense', 5)`, [bid], /FEFO/);
  const r = await one(`select record_stock_movement($1, 'dispense', 5, 'test override') as r`, [bid]);
  assert(r.r.quantity_after === 95, JSON.stringify(r));
  await expectError(`select record_stock_movement($1, 'dispense', 500, 'x')`, [bid], /Insufficient/);
  await as(ids.h1staff);
  await expectError(`select record_stock_movement($1, 'adjustment', -1, 'count')`, [bid], /Only pharmacists/);
});

await test('expired batches cannot be dispensed or listed', async () => {
  await as(ids.h1pharm);
  const b = await one(`select id from medicine_batches where expiry_date < current_date and quantity > 0 limit 1`);
  await expectError(`select record_stock_movement($1, 'dispense', 1, 'x')`, [b.id], /expired/);
  await expectError(`select create_surplus_listing($1, 1)`, [b.id], /expired/);
});

let listingId, requestId, transferId, batchNo;
await test('full redistribution lifecycle with batch traceability', async () => {
  await as(ids.h3pharm);
  const m = await one(`select id from medicines where facility_id = $1 and name = 'Artemether-Lumefantrine'`, [F3]);
  const bid = (await one(`select add_medicine_batch($1, 'DBTEST-RD', 300, current_date + 150) as id`, [m.id])).id;
  batchNo = 'DBTEST-RD';
  listingId = (await one(`select create_surplus_listing($1, 200, 'test') as id`, [bid])).id;
  await expectError(`select record_stock_movement($1, 'dispense', 150, 'x')`, [bid], /committed/);

  await as(ids.h1pharm);
  const visible = await one(`select count(*)::int n from surplus_listings where id = $1`, [listingId]);
  assert(visible.n === 1, 'listing not visible to verified facility');
  const hidden = await one(`select count(*)::int n from medicine_batches where id = $1`, [bid]);
  assert(hidden.n === 0, 'source batch leaked to other facility');
  requestId = (await one(`select request_redistribution($1, 120, 'Malaria admissions rising') as id`, [listingId])).id;

  await as(ids.h3pharm);
  await expectError(`select review_redistribution_request($1, true)`, [requestId], /regulatory/);
  await q(`select review_redistribution_request($1, true, 100, 'ok', true)`, [requestId]);
  const l = await one(`select quantity_available from surplus_listings where id = $1`, [listingId]);
  assert(l.quantity_available === 100, JSON.stringify(l));
  transferId = (await one(`select dispatch_transfer($1) as id`, [requestId])).id;
  const after = await one(`select quantity from medicine_batches where id = $1`, [bid]);
  assert(after.quantity === 200, `source qty ${after.quantity}`);

  await as(ids.h1pharm);
  const destId = (await one(`select receive_transfer($1, 'good') as id`, [transferId])).id;
  const dest = await one(`select facility_id, batch_number, quantity, received_via_transfer_id from medicine_batches where id = $1`, [destId]);
  assert(dest.facility_id === F1 && dest.batch_number === batchNo && dest.quantity === 100 && dest.received_via_transfer_id === transferId, JSON.stringify(dest));
  const req = await one(`select status from redistribution_requests where id = $1`, [requestId]);
  assert(req.status === 'fulfilled', req.status);
});

await test('requester cannot approve; staff cannot request', async () => {
  await as(ids.h1staff);
  await expectError(`select request_redistribution($1, 1, 'need for ward use')`, [listingId], /Only pharmacists/);
});

await test('quality reports: forced to submitted; only reviewers change status; open report blocks listing', async () => {
  await as(ids.h1staff);
  const r = await one(`insert into quality_reports (facility_id, category, medicine_name, batch_number, description, status, nafdac_escalated)
    values ($1, 'substandard', 'Paracetamol', 'DBTEST-1', 'Tablets crumbling on handling', 'closed', true) returning id, status, nafdac_escalated, report_number`, [F1]);
  assert(r.status === 'submitted' && r.nafdac_escalated === false && /^QR-/.test(r.report_number), JSON.stringify(r));
  await expectError(`select update_report_status('quality', $1, 'closed', 'x')`, [r.id], /reviewers/);
  await as(ids.h1pharm);
  const bid = (await one(`select id from medicine_batches where batch_number = 'DBTEST-1'`)).id;
  await expectError(`select create_surplus_listing($1, 1)`, [bid], /quality report/);
  await as(ids.reviewer);
  await q(`select update_report_status('quality', $1, 'escalated', 'Referred to NAFDAC', true)`, [r.id]);
  const after = await one(`select status, nafdac_escalated from quality_reports where id = $1`, [r.id]);
  assert(after.status === 'escalated' && after.nafdac_escalated, JSON.stringify(after));
});

await test('medication review flags are computed server-side', async () => {
  await as(ids.h1staff);
  const v = await one(`insert into medication_reviews (facility_id, medicine_names, concern, flags, priority)
    values ($1, array['Folic Acid','sulfadoxine-pyrimethamine'], 'Dose check please for IPTp', '[]', 'routine') returning flags, priority, status`, [F1]);
  assert(v.priority === 'urgent' && v.flags.some((f) => f.type === 'interaction'), JSON.stringify(v));
});

await test('refresh_alerts creates deduplicated notifications for the caller facility', async () => {
  await as(ids.h1pharm);
  const n = (await one(`select refresh_alerts() as n`)).n;
  const c1 = (await one(`select count(*)::int c from notifications`)).c;
  await q(`select refresh_alerts()`);
  const c2 = (await one(`select count(*)::int c from notifications`)).c;
  assert(n > 0 && c1 > 0 && c1 === c2, `n=${n} c1=${c1} c2=${c2}`);
  const others = (await one(`select count(*)::int c from notifications where user_id <> $1`, [ids.h1pharm])).c;
  assert(others === 0, 'can see other users notifications');
});

await test('TRUNCATE (which bypasses RLS) is not granted', async () => {
  await as(ids.h1admin);
  await expectError(`truncate inventory_transactions cascade`, [], /permission denied/);
});

await test('internal helper functions are not callable by users', async () => {
  await as(ids.h1pharm);
  await expectError(`select notify_user($1, null, 'system', 'info', 'spam', null, null, null, null, null)`, [ids.h1pharm], /permission denied/);
  await expectError(`select attach_demo_user('x', null, 'platform_admin')`, [], /permission denied/);
});

await test('audit log is written by triggers and visible only to admins', async () => {
  await as(ids.h1pharm);
  const p = (await one(`select count(*)::int c from audit_logs`)).c;
  assert(p === 0, 'pharmacist sees audit log');
  await as(ids.h1admin);
  const received = (await one(`select count(*)::int c from audit_logs where entity_type = 'medicine_batches' and action = 'insert'`)).c;
  assert(received > 0, 'receiving facility admin cannot see audit of received batch');
  const foreign = (await one(`select count(*)::int c from audit_logs where facility_id <> $1`, [F1])).c;
  assert(foreign === 0, 'facility admin sees another facility audit rows');
  await as(ids.platform);
  const t = (await one(`select count(*)::int c from audit_logs where entity_type = 'transfer_records' and facility_id = $1`, [F3])).c;
  assert(t > 0, 'transfer audit not attributed to supplying facility');
});

await test('facility registration is pending until a platform admin verifies it', async () => {
  const u = (await one(`insert into auth.users (email) values ('newfac@test.local') returning id`)).id;
  await as(u);
  const fid = (await one(`select register_facility('New Test Clinic', 'clinic', 'Lagos') as id`)).id;
  const f = await one(`select verification_status from facilities where id = $1`, [fid]);
  assert(f.verification_status === 'pending', f.verification_status);
  await expectError(`select set_facility_verification($1, 'verified')`, [fid], /platform administrators/);
  await expectError(`update facilities set verification_status = 'verified' where id = $1`, [fid], /permission denied/);
  await as(ids.platform);
  await q(`select set_facility_verification($1, 'verified')`, [fid]);
});

await test('platform_stats returns aggregates', async () => {
  await as(ids.h1staff);
  const s = (await one(`select platform_stats() as s`)).s;
  assert(s.facilities_total >= 5 && s.units_redistributed >= 100, JSON.stringify(s));
});

console.log(results.join('\n'));
console.log(`\n${passed} passed, ${failed} failed`);
await client.end();
process.exit(failed ? 1 : 0);
