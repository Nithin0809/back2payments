import { requireUser } from "@/lib/auth";
import { formatMoney } from "@/lib/utils";
import VerifyActions from "./verify-actions";

type Row = {
  id: string;
  payer_name: string;
  transaction_reference: string;
  payer_note: string | null;
  status: string;
  submitted_at: string;
  payment_requests: {
    amount: number;
    currency: string;
    projects: { title: string };
  };
};

export default async function Transactions() {
  const { supabase, user } = await requireUser();
  const { data, error } = await supabase
    .from("payment_submissions")
    .select(
      "id,payer_name,transaction_reference,payer_note,status,submitted_at,payment_requests!inner(amount,currency,projects!inner(title,owner_id))",
    )
    .eq("payment_requests.projects.owner_id", user.id)
    .order("submitted_at", { ascending: false });

  if (error) {
    console.error("[dashboard/payments] Failed to load submissions:", error.message);
  }

  const rows = (data || []) as unknown as Row[];

  return (
    <main className="content">
      <div className="pagehead">
        <div>
          <h1>Payments</h1>
          <p>Review the reference in your bank app before you unlock original files.</p>
        </div>
      </div>
      <div className="notice" style={{ marginBottom: 18 }}>
        Payments go directly to your UPI account. Pay2Unlock records platform fees separately; it cannot deduct fees from direct UPI transfers.
      </div>
      <section className="panel">
        <h2>Payment submissions</h2>
        <div className="panel-sub">
          Do not approve based on screenshots. Verify the amount and transaction reference in your bank app.
        </div>
        {error ? (
          <div className="alert" role="alert" style={{ marginTop: 18 }}>
            Payment submissions could not be loaded. Refresh the page, and contact support if this continues.
          </div>
        ) : rows.length === 0 ? (
          <div className="empty" style={{ marginTop: 18 }}>
            No client payment submissions yet.
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>PROJECT</th>
                  <th>AMOUNT</th>
                  <th>FROM</th>
                  <th>REFERENCE</th>
                  <th>STATUS</th>
                  <th>ACTION</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const request = row.payment_requests;
                  return (
                    <tr key={row.id}>
                      <td>{request.projects.title}</td>
                      <td>{formatMoney(Number(request.amount), request.currency)}</td>
                      <td>{row.payer_name}</td>
                      <td style={{ fontFamily: "monospace" }}>{row.transaction_reference}</td>
                      <td>
                        <span
                          className="pill"
                          style={
                            row.status === "pending"
                              ? { background: "#f59e0b1c", color: "#facc66" }
                              : row.status === "rejected"
                                ? { background: "#ef44441c", color: "#fb8585" }
                                : {}
                          }
                        >
                          {row.status}
                        </span>
                      </td>
                      <td>
                        {row.status === "pending" ? (
                          <VerifyActions id={row.id} />
                        ) : (
                          new Date(row.submitted_at).toLocaleDateString("en-IN")
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
