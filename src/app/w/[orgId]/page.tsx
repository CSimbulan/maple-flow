import { AppShell } from "@/client/components/AppShell";
import { OrgOverview } from "@/client/components/OrgPages";
import { requireUser } from "@/server/auth/session";

export default async function OrgPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const user = await requireUser(`/w/${orgId}`);
  return (
    <AppShell user={user} orgId={orgId}>
      <OrgOverview orgId={orgId} />
    </AppShell>
  );
}
