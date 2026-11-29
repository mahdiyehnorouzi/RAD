"use client";

import { useAdminChrome } from "../../components/admin-shell";
import { UsersPanel } from "../../components/admin-users";

export function UsersPage() {
  const { workspace } = useAdminChrome();
  const loading =
    !workspace.loadedKeys.has("users") && !workspace.loadErrors.has("users");
  return (
    <UsersPanel
      users={workspace.users}
      loading={loading}
      loadError={workspace.loadErrors.has("users")}
      refreshing={workspace.refreshingKeys.has("users")}
      refreshError={workspace.refreshErrors.has("users")}
      onRetry={() => {
        void workspace.retryResource("users");
      }}
    />
  );
}
