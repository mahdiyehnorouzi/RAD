"use client";

import { useAdminChrome } from "../../components/admin-shell";
import { AccountSettings } from "./account-settings";

export function AccountPage() {
  const { workspace, announce } = useAdminChrome();
  const user = workspace.user;
  if (!user) return null;
  return (
    <AccountSettings
      user={user}
      onChangePassword={workspace.changePassword}
      onDone={(message) => announce(message)}
    />
  );
}
