import { randomUUID } from "node:crypto";

export type Row = Record<string, unknown>;

type Filter =
  | { type: "eq" | "neq" | "lt" | "gt" | "gte"; col: string; val: unknown }
  | { type: "in"; col: string; vals: unknown[] }
  | { type: "is"; col: string; val: unknown }
  | { type: "not"; col: string; op: string; val: unknown };

export type MockDatabase = {
  freelancer_profiles: Row[];
  subscription_plans: Row[];
  freelancer_subscriptions: Row[];
  razorpay_webhook_events: Row[];
  subscription_payment_events: Row[];
  projects: Row[];
  files: Row[];
  delivery_links: Row[];
  payment_requests: Row[];
  payment_submissions: Row[];
  payment_verifications: Row[];
  downloads: Row[];
  payment_reminders: Row[];
  client_activity_events: Row[];
  r2_storage_upload_reservations: Row[];
  r2_storage_objects: Row[];
  api_keys: Row[];
  [key: string]: Row[];
};

export function createInitialDatabase(): MockDatabase {
  const now = new Date().toISOString();
  return {
    freelancer_profiles: [],
    subscription_plans: [
      {
        plan_key: "free",
        name: "Free",
        monthly_price_inr: 0,
        storage_limit_bytes: 2_000_000_000,
        max_file_size_bytes: 500_000_000,
        monthly_delivery_limit: 5,
        active_delivery_limit: 3,
        max_link_expiry_days: 7,
        preview_tier: "basic",
        payment_reminders: false,
        download_tracking: false,
        analytics_tier: "basic",
        remove_branding: false,
        custom_branding: false,
        download_controls: false,
        client_activity: false,
        priority_support: false,
        team_accounts: false,
        team_seat_limit: 0,
        api_access: false,
        is_active: true,
        is_custom: false,
        razorpay_plan_id: null,
      },
      {
        plan_key: "starter",
        name: "Starter",
        monthly_price_inr: 199,
        storage_limit_bytes: 50_000_000_000,
        max_file_size_bytes: 2_000_000_000,
        monthly_delivery_limit: 50,
        active_delivery_limit: 25,
        max_link_expiry_days: 30,
        preview_tier: "basic",
        payment_reminders: true,
        download_tracking: true,
        analytics_tier: "basic",
        remove_branding: true,
        custom_branding: false,
        download_controls: false,
        client_activity: false,
        priority_support: false,
        team_accounts: false,
        team_seat_limit: 0,
        api_access: false,
        is_active: true,
        is_custom: false,
        razorpay_plan_id: null,
      },
      {
        plan_key: "pro",
        name: "Pro",
        monthly_price_inr: 599,
        storage_limit_bytes: 200_000_000_000,
        max_file_size_bytes: 5_000_000_000,
        monthly_delivery_limit: 200,
        active_delivery_limit: null,
        max_link_expiry_days: null,
        preview_tier: "advanced",
        payment_reminders: true,
        download_tracking: true,
        analytics_tier: "detailed",
        remove_branding: true,
        custom_branding: true,
        download_controls: true,
        client_activity: true,
        priority_support: true,
        team_accounts: false,
        team_seat_limit: 0,
        api_access: false,
        is_active: true,
        is_custom: false,
        razorpay_plan_id: null,
      },
      {
        plan_key: "business",
        name: "Business",
        monthly_price_inr: null,
        storage_limit_bytes: null,
        max_file_size_bytes: 5_000_000_000,
        monthly_delivery_limit: null,
        active_delivery_limit: null,
        max_link_expiry_days: null,
        preview_tier: "advanced",
        payment_reminders: true,
        download_tracking: true,
        analytics_tier: "advanced",
        remove_branding: true,
        custom_branding: true,
        download_controls: true,
        client_activity: true,
        priority_support: true,
        team_accounts: true,
        team_seat_limit: 5,
        api_access: true,
        is_active: true,
        is_custom: true,
        razorpay_plan_id: null,
        updated_at: now,
      },
    ],
    freelancer_subscriptions: [],
    razorpay_webhook_events: [],
    subscription_payment_events: [],
    projects: [],
    files: [],
    delivery_links: [],
    payment_requests: [],
    payment_submissions: [],
    payment_verifications: [],
    downloads: [],
    payment_reminders: [],
    client_activity_events: [],
    r2_storage_upload_reservations: [],
    r2_storage_objects: [],
    api_keys: [],
  };
}

function getNested(row: Row, path: string): unknown {
  const parts = path.split(".");
  let current: unknown = row;
  for (const part of parts) {
    if (current == null || typeof current !== "object") return undefined;
    current = (current as Row)[part];
  }
  return current;
}

function enrichRow(db: MockDatabase, table: string, row: Row): Row {
  const copy: Row = { ...row };
  if (table === "delivery_links") {
    const project = db.projects.find((p) => p.id === row.project_id);
    if (project) {
      copy.projects = enrichRow(db, "projects", project);
    }
  } else if (table === "projects") {
    copy.files = db.files.filter((f) => f.project_id === row.id).map((f) => ({ ...f }));
    copy.payment_requests = db.payment_requests
      .filter((r) => r.project_id === row.id)
      .map((r) => enrichRow(db, "payment_requests", r));
  } else if (table === "payment_requests") {
    copy.payment_submissions = db.payment_submissions
      .filter((s) => s.payment_request_id === row.id)
      .map((s) => ({ ...s }));
  } else if (table === "downloads") {
    const file = db.files.find((f) => f.id === row.file_id);
    const link = db.delivery_links.find((l) => l.id === row.delivery_link_id);
    if (file) copy.files = { ...file };
    if (link) copy.delivery_links = enrichRow(db, "delivery_links", link);
  }
  return copy;
}

function matchesFilters(row: Row, filters: Filter[]) {
  return filters.every((f) => {
    const value = getNested(row, f.col);
    if (f.type === "eq") return value === f.val;
    if (f.type === "neq") return value !== f.val;
    if (f.type === "in") return f.vals.includes(value);
    if (f.type === "is") return f.val === null ? value == null : value === f.val;
    if (f.type === "not") {
      if (f.op === "is" && f.val === null) return value != null;
      return value !== f.val;
    }
    if (f.type === "lt") return String(value ?? "") < String(f.val ?? "");
    if (f.type === "gt") return String(value ?? "") > String(f.val ?? "");
    if (f.type === "gte") return String(value ?? "") >= String(f.val ?? "");
    return true;
  });
}

class MockQueryBuilder {
  private filters: Filter[] = [];
  private op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
  private payload: unknown = null;
  private upsertConflict: string | undefined;
  private selectOptions: { count?: string; head?: boolean } = {};
  private orderCol: string | null = null;
  private orderAsc = true;
  private limitCount: number | null = null;
  private expectSingle: "single" | "maybe" | null = null;
  private db: MockDatabase;
  private table: string;

  constructor(db: MockDatabase, table: string) {
    this.db = db;
    this.table = table;
  }

  select(_cols?: string, opts?: { count?: string; head?: boolean }) {
    if (opts) this.selectOptions = opts;
    return this;
  }
  insert(data: Row | Row[]) {
    this.op = "insert";
    this.payload = data;
    return this;
  }
  update(data: Row) {
    this.op = "update";
    this.payload = data;
    return this;
  }
  upsert(data: Row, opts?: { onConflict?: string }) {
    this.op = "upsert";
    this.payload = data;
    this.upsertConflict = opts?.onConflict;
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }
  eq(col: string, val: unknown) {
    this.filters.push({ type: "eq", col, val });
    return this;
  }
  neq(col: string, val: unknown) {
    this.filters.push({ type: "neq", col, val });
    return this;
  }
  in(col: string, vals: unknown[]) {
    this.filters.push({ type: "in", col, vals });
    return this;
  }
  is(col: string, val: unknown) {
    this.filters.push({ type: "is", col, val });
    return this;
  }
  not(col: string, op: string, val: unknown) {
    this.filters.push({ type: "not", col, op, val });
    return this;
  }
  lt(col: string, val: unknown) {
    this.filters.push({ type: "lt", col, val });
    return this;
  }
  gt(col: string, val: unknown) {
    this.filters.push({ type: "gt", col, val });
    return this;
  }
  gte(col: string, val: unknown) {
    this.filters.push({ type: "gte", col, val });
    return this;
  }
  order(col: string, opts?: { ascending?: boolean }) {
    this.orderCol = col;
    this.orderAsc = opts?.ascending ?? true;
    return this;
  }
  limit(n: number) {
    this.limitCount = n;
    return this;
  }
  maybeSingle() {
    this.expectSingle = "maybe";
    return this.execute();
  }
  single() {
    this.expectSingle = "single";
    return this.execute();
  }
  then<TResult1 = unknown, TResult2 = never>(
    onfulfilled?: ((value: unknown) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ) {
    return this.execute().then(onfulfilled, onrejected);
  }

  private async execute(): Promise<{ data: unknown; error: { code?: string; message: string } | null; count?: number }> {
    const rows = (this.db[this.table] ||= []);

    if (this.op === "insert") {
      const items = Array.isArray(this.payload) ? this.payload : [this.payload as Row];
      const inserted: Row[] = [];
      for (const item of items) {
        if (this.table === "razorpay_webhook_events" && rows.some((r) => r.event_id === item.event_id)) {
          return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
        }
        if (
          this.table === "payment_submissions" &&
          rows.some((r) => r.payment_request_id === item.payment_request_id && r.transaction_reference === item.transaction_reference)
        ) {
          return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
        }
        const newRow: Row = {
          id: item.id ?? randomUUID(),
          created_at: item.created_at ?? new Date().toISOString(),
          ...item,
        };
        rows.push(newRow);
        inserted.push(newRow);
      }
      if (this.expectSingle) {
        return { data: inserted[0] ?? null, error: null };
      }
      return { data: inserted, error: null };
    }

    if (this.op === "upsert") {
      const item = this.payload as Row;
      const conflictKey = this.upsertConflict || "id";
      const existing = rows.find((r) => r[conflictKey] === item[conflictKey]);
      if (existing) {
        Object.assign(existing, item);
        return { data: this.expectSingle ? existing : [existing], error: null };
      }
      const newRow: Row = { id: item.id ?? randomUUID(), created_at: new Date().toISOString(), ...item };
      rows.push(newRow);
      return { data: this.expectSingle ? newRow : [newRow], error: null };
    }

    if (this.op === "update") {
      const patch = this.payload as Row;
      const matched = rows.filter((r) => matchesFilters(r, this.filters));
      for (const row of matched) Object.assign(row, patch);
      if (this.expectSingle === "maybe") return { data: matched[0] ?? null, error: null };
      if (this.expectSingle === "single") {
        return matched[0] ? { data: matched[0], error: null } : { data: null, error: { message: "Row not found" } };
      }
      return { data: matched, error: null };
    }

    if (this.op === "delete") {
      const remaining = rows.filter((r) => !matchesFilters(r, this.filters));
      this.db[this.table] = remaining;
      return { data: null, error: null };
    }

    let result = rows.map((r) => enrichRow(this.db, this.table, r)).filter((r) => matchesFilters(r, this.filters));
    if (this.orderCol) {
      const col = this.orderCol;
      const dir = this.orderAsc ? 1 : -1;
      result.sort((a, b) => (String(a[col] ?? "") < String(b[col] ?? "") ? -dir : String(a[col] ?? "") > String(b[col] ?? "") ? dir : 0));
    }
    const totalCount = result.length;
    if (this.limitCount !== null) result = result.slice(0, this.limitCount);
    if (this.selectOptions.head) return { data: null, error: null, count: totalCount };
    if (this.expectSingle === "maybe") return { data: result[0] ?? null, error: null };
    if (this.expectSingle === "single") {
      return result[0] ? { data: result[0], error: null } : { data: null, error: { message: "Row not found" } };
    }
    return { data: result, error: null, count: totalCount };
  }
}

export function installMockSupabase(db: MockDatabase, currentUser: { id: string; email?: string } | null = null) {
  function runRpc(name: string, args: Row = {}) {
    if (name === "activate_free_subscription") {
      const freePlan = db.subscription_plans.find((p) => p.plan_key === "free");
      const freeLimit = Number(freePlan?.storage_limit_bytes ?? 2_000_000_000);
      for (const s of db.freelancer_subscriptions) {
        if (s.user_id === args.p_user_id && (s.status === "active" || s.status === "past_due")) {
          s.status = "cancelled";
        }
      }
      const profile = db.freelancer_profiles.find((p) => p.user_id === args.p_user_id);
      if (profile) {
        Object.assign(profile, {
          plan: "free",
          storage_limit: freeLimit,
          subscription_status: "active",
          subscription_started_at: null,
          subscription_expiry: null,
          subscription_grace_expires_at: null,
          subscription_cancel_at_period_end: false,
          payment_status: "not_required",
        });
      }
      return { data: null, error: null };
    }

    if (name === "expire_subscription_if_due") {
      const profile = db.freelancer_profiles.find((p) => p.user_id === args.p_user_id);
      if (!profile || profile.plan === "free") return { data: false, error: null };
      const now = Date.now();
      const expired =
        (profile.subscription_status === "active" &&
          profile.subscription_expiry &&
          new Date(String(profile.subscription_expiry)).getTime() <= now) ||
        (profile.subscription_status === "pending" &&
          profile.subscription_grace_expires_at &&
          new Date(String(profile.subscription_grace_expires_at)).getTime() <= now);
      if (!expired) return { data: false, error: null };
      const freeLimit = Number(db.subscription_plans.find((p) => p.plan_key === "free")?.storage_limit_bytes ?? 2_000_000_000);
      for (const s of db.freelancer_subscriptions) {
        if (s.user_id === args.p_user_id && (s.status === "active" || s.status === "past_due")) s.status = "expired";
      }
      Object.assign(profile, {
        plan: "free",
        storage_limit: freeLimit,
        subscription_status: "expired",
        subscription_cancel_at_period_end: false,
        payment_status: "failed",
      });
      return { data: true, error: null };
    }

    if (name === "reserve_r2_storage_upload") {
      const profile = db.freelancer_profiles.find((p) => p.user_id === args.p_user_id);
      const plan = db.subscription_plans.find((p) => p.plan_key === profile?.plan && p.is_active);
      if (!profile || !plan) return { data: null, error: { message: "PAY2UNLOCK_PROFILE_OR_PLAN_REQUIRED" } };
      if (
        profile.subscription_status !== "active" ||
        (profile.subscription_expiry && new Date(String(profile.subscription_expiry)).getTime() <= Date.now())
      ) {
        return { data: null, error: { message: "PAY2UNLOCK_SUBSCRIPTION_EXPIRED" } };
      }
      const expected = Number(args.p_expected_bytes);
      const maxFile = plan.max_file_size_bytes == null ? null : Number(plan.max_file_size_bytes);
      if (args.p_purpose === "original" && (maxFile === null || expected > maxFile)) {
        return { data: null, error: { message: "PAY2UNLOCK_FILE_SIZE_LIMIT" } };
      }
      const usedObjects = db.r2_storage_objects
        .filter((o) => o.owner_id === args.p_user_id)
        .reduce((sum, o) => sum + Number(o.size_bytes), 0);
      const usedReserved = db.r2_storage_upload_reservations
        .filter((r) => r.owner_id === args.p_user_id && new Date(String(r.expires_at)).getTime() > Date.now())
        .reduce((sum, r) => sum + Number(r.expected_bytes), 0);
      if (usedObjects + usedReserved + expected > Number(profile.storage_limit)) {
        return { data: null, error: { message: "PAY2UNLOCK_QUOTA_EXCEEDED" } };
      }
      db.r2_storage_upload_reservations.push({
        storage_path: args.p_storage_path,
        staging_key: args.p_staging_key,
        owner_id: args.p_user_id,
        purpose: args.p_purpose,
        expected_bytes: expected,
        expires_at: new Date(Date.now() + 2 * 3600_000).toISOString(),
      });
      return { data: null, error: null };
    }

    if (name === "release_r2_storage_upload") {
      db.r2_storage_upload_reservations = db.r2_storage_upload_reservations.filter(
        (r) => r.storage_path !== args.p_storage_path,
      );
      return { data: null, error: null };
    }

    if (name === "start_delivery_download") {
      const dl = db.downloads.find((d) => d.id === args.p_download_id);
      if (!dl || dl.status !== "authorized" || new Date(String(dl.expires_at)).getTime() <= Date.now()) {
        return { data: null, error: { message: "PAY2UNLOCK_DOWNLOAD_TICKET_EXPIRED" } };
      }
      const project = db.projects.find((p) => p.id === dl.project_id);
      const link = db.delivery_links.find((l) => l.id === dl.delivery_link_id);
      if (!project || !link || project.status !== "active" || !link.is_active || (link.expires_at && new Date(String(link.expires_at)).getTime() <= Date.now())) {
        return { data: null, error: { message: "PAY2UNLOCK_DELIVERY_UNAVAILABLE" } };
      }
      const reqs = db.payment_requests.filter((r) => r.project_id === project.id);
      const approved = reqs.some((r) => db.payment_submissions.some((s) => s.payment_request_id === r.id && s.status === "approved"));
      if (!approved) return { data: null, error: { message: "PAY2UNLOCK_PAYMENT_NOT_APPROVED" } };
      if (project.download_limit != null) {
        const usedCount = db.downloads.filter(
          (d) => d.project_id === project.id && ["started", "completed", "interrupted", "partial"].includes(String(d.status)),
        ).length;
        if (usedCount >= Number(project.download_limit)) {
          return { data: null, error: { message: "PAY2UNLOCK_DOWNLOAD_LIMIT" } };
        }
      }
      dl.status = "started";
      dl.started_at = new Date().toISOString();
      return { data: null, error: null };
    }

    if (name === "verify_payment") {
      const sub = db.payment_submissions.find((s) => s.id === args.p_submission_id);
      const req = sub ? db.payment_requests.find((r) => r.id === sub.payment_request_id) : null;
      const proj = req ? db.projects.find((p) => p.id === req.project_id) : null;
      if (!proj || proj.owner_id !== args.p_verifier_id) return { data: null, error: { message: "forbidden" } };
      if (sub?.status !== "pending") return { data: null, error: { message: "already reviewed" } };
      sub.status = args.p_decision;
      db.payment_verifications.push({
        id: randomUUID(),
        submission_id: sub.id,
        verifier_id: args.p_verifier_id,
        decision: args.p_decision,
        note: args.p_note ?? null,
      });
      return { data: null, error: null };
    }

    return { data: null, error: { message: `Unmocked RPC ${name}` } };
  }

  const client = {
    auth: {
      getUser: async () => ({ data: { user: currentUser } }),
    },
    from: (table: string) => new MockQueryBuilder(db, table),
    rpc: async (name: string, args: Row) => runRpc(name, args),
    storage: {
      from: () => ({
        createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://mock-storage.local/${path}` }, error: null }),
        info: async () => ({ data: { size: 100, contentType: "image/jpeg" }, error: null }),
        remove: async () => ({ error: null }),
      }),
    },
  };

  globalThis.__pay2unlockSupabaseMock = {
    createAdminClient: () => client,
    createClient: async () => client,
  };
}
