"use client";

import { useState } from "react";
import { useAdminChrome } from "../../components/admin-shell";
import { UsersPanel } from "../../components/admin-users";
import { ArtistManagementPanel } from "./artist-management-panel";

export function UsersPage() {
  const { workspace } = useAdminChrome();
  const [tab, setTab] = useState<"customers" | "artists">("customers");
  const loading =
    !workspace.loadedKeys.has("users") && !workspace.loadErrors.has("users");
  return (
    <>
      {workspace.can("commission.artist.manage") ? (
        <nav className="users-section-tabs" aria-label="کاربران و هنرمندان">
          <button
            type="button"
            aria-current={tab === "customers" ? "page" : undefined}
            onClick={() => setTab("customers")}
          >
            مشتریان
          </button>
          <button
            type="button"
            aria-current={tab === "artists" ? "page" : undefined}
            onClick={() => setTab("artists")}
          >
            هنرمندان
          </button>
        </nav>
      ) : null}
      {tab === "artists" && workspace.can("commission.artist.manage") ? (
        <ArtistManagementPanel />
      ) : (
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
      )}
    </>
  );
}
