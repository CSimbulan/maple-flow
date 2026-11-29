import { AppShell } from "@/client/components/AppShell";
import { ProjectPage } from "@/client/components/OrgPages";
import { requireUser } from "@/server/auth/session";

export default async function Project({
  params,
}: {
  params: Promise<{ orgId: string; projectId: string }>;
}) {
  const { orgId, projectId } = await params;
  const user = await requireUser(`/w/${orgId}/p/${projectId}`);
  return (
    <AppShell user={user} orgId={orgId}>
      <ProjectPage projectId={projectId} />
    </AppShell>
  );
}
