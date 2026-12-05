import Link from "next/link";
import { ArrowUpRight, Plus, ShieldCheck } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { formatMoney } from "@/lib/utils";

export default async function Overview() {
  const { supabase, user } = await requireUser();
  const [projectsResult, paymentsResult] = await Promise.all([
    supabase
      .from("projects")
      .select("id,title,price,currency,status,created_at")
      .eq("owner_id", user.id)
      .order("created_at", { ascending: false })
      .limit(6),
    supabase
      .from("payment_submissions")
      .select("id,status,submitted_at,payment_requests!inner(amount,currency,projects!inner(title,owner_id))")
      .eq("payment_requests.projects.owner_id", user.id)
      .eq("status", "pending"),
  ]);

  if (projectsResult.error) {
    console.error("[dashboard] Failed to load projects:", projectsResult.error.message);
  }
  if (paymentsResult.error) {
    console.error("[dashboard] Failed to load payment submissions:", paymentsResult.error.message);
  }

  const items = projectsResult.data || [];
  const payments = paymentsResult.data;

  return (
    <main className="content">
      <div className="pagehead">
        <div>
          <h1>Overview</h1>
          <p>A clear view of the work you’ve shared and payments to verify.</p>
        </div>
        <Link href="/dashboard/deliveries/new" className="btn btn-primary btn-sm">
          <Plus size={15} /> New delivery
        </Link>
      </div>
      {projectsResult.error && (
        <div className="alert" role="alert" style={{ marginBottom: 18 }}>
          Your deliveries could not be loaded. Refresh the page, and contact support if this continues.
        </div>
      )}
      {paymentsResult.error && (
        <div className="alert" role="alert" style={{ marginBottom: 18 }}>
          Payment submissions could not be checked. Open Payments or refresh the page to try again.
          {" "}<Link href="/dashboard/transactions" className="inline-link">Open Payments</Link>
        </div>
      )}
      <div className="stat-grid">
        <div className="metric">
          <div className="metric-label">Active deliveries <ArrowUpRight size={14} /></div>
          <div className="metric-value">{items.filter((project) => project.status === "active").length}</div>
          <div className="metric-note">Links open to clients</div>
        </div>
        <div className="metric">
          <div className="metric-label">
            Needs verification <span className="pill" style={{ background: "#f59e0b19", color: "#fbbf24" }}>Review</span>
          </div>
          <div className="metric-value">{paymentsResult.error ? "—" : payments?.length || 0}</div>
          <div className="metric-note">Client payment submissions</div>
        </div>
        <div className="metric">
          <div className="metric-label">Total deliveries</div>
          <div className="metric-value">{items.length}</div>
          <div className="metric-note">Across your workspace</div>
        </div>
        <div className="metric">
          <div className="metric-label">Secure by default <ShieldCheck size={14} /></div>
          <div className="metric-value" style={{ fontSize: 18 }}>Private</div>
          <div className="metric-note">Originals behind payment</div>
        </div>
      </div>
      <section className="panel">
        <div className="toolbar" style={{ marginTop: 0 }}>
          <div>
            <h2>Recent deliveries</h2>
            <div className="panel-sub">Your latest client handoffs</div>
          </div>
          <Link href="/dashboard/deliveries" className="inline-link" style={{ fontSize: 12 }}>
            View all <ArrowUpRight size={13} />
          </Link>
        </div>
        {items.length === 0 ? (
          <div className="empty">
            No deliveries yet. Create your first project to get started.
            <br /><br />
            <Link href="/dashboard/deliveries/new" className="btn btn-primary btn-sm">
              Create a delivery <Plus size={14} />
            </Link>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>PROJECT</th><th>PRICE</th><th>STATUS</th><th>CREATED</th></tr></thead>
              <tbody>
                {items.map((project) => (
                  <tr key={project.id}>
                    <td><Link href={`/dashboard/deliveries/${project.id}`} className="inline-link">{project.title}</Link></td>
                    <td>{formatMoney(Number(project.price), project.currency)}</td>
                    <td><span className="pill" style={project.status !== "active" ? { background: "#ffffff10", color: "#b4bac4" } : {}}>{project.status}</span></td>
                    <td>{new Date(project.created_at).toLocaleDateString("en-IN")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {(payments?.length || 0) > 0 && (
        <section className="panel" style={{ marginTop: 18 }}>
          <div className="toolbar" style={{ marginTop: 0 }}>
            <div>
              <h2>Payment submissions to review</h2>
              <div className="panel-sub">Compare references against your bank app before approving.</div>
            </div>
            <Link className="btn btn-sm" href="/dashboard/transactions">Review payments</Link>
          </div>
        </section>
      )}
    </main>
  );
}
