import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { formatMoney } from "@/lib/utils";
import { asArray } from "@/lib/utils";

type Submission = { status: string };
type RequestItem = { payment_submissions: Submission[] | null };

export default async function Analytics() {
  const { supabase, user } = await requireUser();
  const [{ data: profile }, { data: projects, error: projectsError }] = await Promise.all([
    supabase.from("freelancer_profiles").select("plan").eq("user_id", user.id).maybeSingle(),
    supabase.from("projects").select("id,title,price,currency,created_at,payment_requests(payment_submissions(status))").eq("owner_id", user.id).order("created_at", { ascending: false }),
  ]);
  const planKey = profile?.plan || "free";
  const { data: plan } = await supabase.from("subscription_plans").select("analytics_tier,client_activity").eq("plan_key", planKey).maybeSingle();
  if (planKey === "free" || !plan || plan.analytics_tier === "basic" && planKey === "free") {
    return <main className="content"><div className="pagehead"><div><h1>Analytics</h1><p>Upgrade to Starter to see real earnings, client views, payment submissions, and download activity.</p></div></div><section className="panel"><h2>Analytics are included from Starter</h2><p className="panel-sub">Your event data is stored; the analytics dashboard unlocks with a plan that includes earnings analytics.</p><Link className="btn btn-primary" href="/dashboard/billing">View plans</Link></section></main>;
  }
  const projectRows = projects || [];
  const ids = projectRows.map((project) => project.id);
  const [linksResult, downloadsResult, activityResult] = ids.length ? await Promise.all([
    supabase.from("delivery_links").select("id,project_id,view_count,created_at").in("project_id", ids),
    supabase.from("downloads").select("id,project_id,file_id,status,completed_at").in("project_id", ids),
    plan.client_activity || plan.analytics_tier === "advanced" || plan.analytics_tier === "detailed"
      ? supabase.from("client_activity_events").select("id,project_id,event_type,created_at").in("project_id", ids).order("created_at", { ascending: false }).limit(100)
      : Promise.resolve({ data: [], error: null }),
  ]) : [{ data: [], error: null }, { data: [], error: null }, { data: [], error: null }];

  const links = linksResult.data || [];
  const downloads = downloadsResult.data || [];
  const completedDownloads = downloads.filter((download) => download.status === "completed");
  const submissions = projectRows.flatMap((project) => asArray(project.payment_requests as RequestItem | RequestItem[] | null).flatMap((item) => item.payment_submissions || []));
  const earnings = projectRows.filter((project) => asArray(project.payment_requests as RequestItem | RequestItem[] | null).some((request) => (request.payment_submissions || []).some((submission) => submission.status === "approved"))).reduce((sum, project) => sum + Number(project.price || 0), 0);
  const views = links.reduce((sum, link) => sum + Number(link.view_count || 0), 0);
  const projectStats = projectRows.map((project) => ({
    ...project,
    views: links.filter((link) => link.project_id === project.id).reduce((sum, link) => sum + Number(link.view_count || 0), 0),
    downloads: completedDownloads.filter((download) => download.project_id === project.id).length,
    paid: asArray(project.payment_requests as RequestItem | RequestItem[] | null).some((request) => (request.payment_submissions || []).some((submission) => submission.status === "approved")),
  }));
  const activity = activityResult.data || [];

  return <main className="content">
    <div className="pagehead"><div><h1>Analytics</h1><p>{plan.analytics_tier === "advanced" ? "Advanced" : plan.analytics_tier === "detailed" ? "Detailed" : "Basic"} earnings and delivery activity, calculated from recorded events.</p></div></div>
    {projectsError || linksResult.error || downloadsResult.error || activityResult.error ? <div className="alert" role="alert">Some analytics could not be loaded. Refresh the page; if the issue continues, contact support.</div> : null}
    <div className="stat-grid">
      <div className="metric"><div className="metric-label">Confirmed earnings</div><div className="metric-value">{formatMoney(earnings, "INR")}</div><div className="metric-note">Projects with a payment approved by you</div></div>
      <div className="metric"><div className="metric-label">Link views</div><div className="metric-value">{views}</div><div className="metric-note">Valid delivery page opens</div></div>
      <div className="metric"><div className="metric-label">Payment submissions</div><div className="metric-value">{submissions.length}</div><div className="metric-note">UPI references sent by clients</div></div>
      <div className="metric"><div className="metric-label">Completed downloads</div><div className="metric-value">{completedDownloads.length}</div><div className="metric-note">File transfer streams completed</div></div>
    </div>
    {(plan.analytics_tier === "detailed" || plan.analytics_tier === "advanced") && <section className="panel"><h2>Delivery performance</h2>{projectStats.length===0?<div className="empty">Create a delivery to begin collecting analytics.</div>:<div className="table-wrap"><table className="table"><thead><tr><th>DELIVERY</th><th>PRICE</th><th>VIEWS</th><th>DOWNLOADS</th><th>PAYMENT</th></tr></thead><tbody>{projectStats.map(item=><tr key={item.id}><td>{item.title}</td><td>{formatMoney(Number(item.price),item.currency)}</td><td>{item.views}</td><td>{item.downloads}</td><td>{item.paid?"Approved":"Awaiting payment"}</td></tr>)}</tbody></table></div>}</section>}
    {plan.client_activity && <section className="panel"><h2>Recent client activity</h2>{activity.length===0?<div className="empty">No client activity recorded yet.</div>:<div className="table-wrap"><table className="table"><thead><tr><th>EVENT</th><th>DELIVERY</th><th>TIME</th></tr></thead><tbody>{activity.map((event)=>{const project=projectRows.find((row)=>row.id===event.project_id);return <tr key={event.id}><td>{event.event_type.replaceAll("_"," ")}</td><td>{project?.title||"Delivery"}</td><td>{new Date(event.created_at).toLocaleString("en-IN")}</td></tr>})}</tbody></table></div>}</section>}
    <section className="panel"><h2>How downloads are counted</h2><p className="client-muted">A download counts only after Pay2Unlock has streamed the entire private file to the client. Interrupted transfers and authorized links are shown separately in the event history.</p></section>
  </main>;
}
