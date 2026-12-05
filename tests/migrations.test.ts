import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const migrationsDir = path.join(process.cwd(), "supabase", "migrations");
const migrationFiles = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();

test("migration files are timestamp-ordered and include reconciliation migration", () => {
  assert.deepEqual(migrationFiles, [
    "202612040001_initial_schema.sql",
    "202612050001_subscription_billing.sql",
    "202612050002_cloudflare_r2_storage.sql",
    "202612050003_storage_upload_content_length.sql",
    "202612050004_plan_entitlements.sql",
    "202612050005_razorpay_subscriptions.sql",
    "202612050006_razorpay_webhook_ordering.sql",
    "202612050007_reconcile_schema_and_storage_quota.sql",
  ]);
});

test("razorpay_webhook_events columns are reconciled across 0004, 0005, 0006, and 0007", () => {
  const m4 = readFileSync(path.join(migrationsDir, "202612050004_plan_entitlements.sql"), "utf8");
  const m5 = readFileSync(path.join(migrationsDir, "202612050005_razorpay_subscriptions.sql"), "utf8");
  const m6 = readFileSync(path.join(migrationsDir, "202612050006_razorpay_webhook_ordering.sql"), "utf8");
  const m7 = readFileSync(path.join(migrationsDir, "202612050007_reconcile_schema_and_storage_quota.sql"), "utf8");

  assert.match(m4, /create table if not exists public\.razorpay_webhook_events/i);
  for (const sql of [m5, m6, m7]) {
    assert.match(sql, /add column if not exists event_created_at/i);
    assert.match(sql, /add column if not exists received_at/i);
    assert.match(sql, /add column if not exists created_at/i);
  }
  assert.match(m6, /create index if not exists razorpay_webhook_events_processed/i);
});

test("storage quota functions preserve pay2unlock_storage_object_size() and do not regress in 0004 or 0007", () => {
  const m4 = readFileSync(path.join(migrationsDir, "202612050004_plan_entitlements.sql"), "utf8");
  const m7 = readFileSync(path.join(migrationsDir, "202612050007_reconcile_schema_and_storage_quota.sql"), "utf8");

  for (const sql of [m4, m7]) {
    assert.match(sql, /public\.pay2unlock_storage_object_size\(metadata\)/i);
    assert.match(sql, /public\.pay2unlock_storage_object_size\(new\.metadata\)/i);
    assert.match(sql, /public\.pay2unlock_storage_object_size\(old\.metadata\)/i);
    assert.doesNotMatch(sql, /nullif\(new\.metadata->>'size',''\)::bigint/);
  }
});

test("migrations preserve production data and never weaken authenticated RLS revocations", () => {
  const m4 = readFileSync(path.join(migrationsDir, "202612050004_plan_entitlements.sql"), "utf8");
  for (const file of migrationFiles) {
    const sql = readFileSync(path.join(migrationsDir, file), "utf8");
    assert.doesNotMatch(sql, /\bdrop\s+table\b/i);
    assert.doesNotMatch(sql, /\btruncate\b/i);
  }
  for (const table of ["projects", "files", "previews", "delivery_links", "payment_requests", "api_keys", "payment_reminders"]) {
    assert.match(m4, new RegExp(`revoke insert,update,delete on public\\.${table} from (?:anon,)?authenticated`, "i"));
  }
  assert.match(m4, /PAY2UNLOCK_DOWNLOAD_LIMIT/);
  assert.match(m4, /PAY2UNLOCK_PAYMENT_NOT_APPROVED/);
});
