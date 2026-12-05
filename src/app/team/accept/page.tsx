import TeamAccept from "./team-accept";

export default async function AcceptTeamInvite({ searchParams }: { searchParams?: Promise<{ token?: string }> }) {
  const params = await searchParams;
  const token = params?.token || "";
  return <main className="public-wrap"><section className="panel" style={{ maxWidth: 560, margin: "80px auto" }}><TeamAccept token={token} /></section></main>;
}
