"use client";

import { useMutation } from "@apollo/client/react";
import { useRouter } from "next/navigation";
import { errorMessage, useNotify } from "../notify";
import { CreateWorkspaceMutation, WorkspacesQuery } from "../operations";
import { NameDialog } from "./NameDialog";

/** Names a new workspace, creates it and opens it. Used by the top-bar switcher and the sidebar. */
export function CreateWorkspaceDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  /** Called once it's created, before opening it (e.g. to close the mobile drawer). */
  onCreated?: () => void;
}) {
  const router = useRouter();
  const notify = useNotify();
  const [createOrg] = useMutation(CreateWorkspaceMutation, {
    refetchQueries: [WorkspacesQuery],
  });
  return (
    <NameDialog
      title="Create Workspace"
      label="Workspace Name"
      help="You'll be its owner. It starts with one project, “General”."
      onClose={onClose}
      onSubmit={async (name) => {
        try {
          const { data } = await createOrg({ variables: { name } });
          if (data) {
            onCreated?.();
            router.push(`/w/${data.createWorkspace.id}`);
          }
          return true;
        } catch (err) {
          notify(errorMessage(err));
          return false;
        }
      }}
    />
  );
}
