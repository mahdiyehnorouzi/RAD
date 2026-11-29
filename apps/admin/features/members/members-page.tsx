"use client";

import { useState } from "react";
import { useAdminChrome } from "../../components/admin-shell";
import { InviteDialog, Members } from "../../components/admin-members";

export function MembersPage() {
  const { workspace, announce } = useAdminChrome();
  const [inviteOpen, setInviteOpen] = useState(false);
  const loading =
    !workspace.loadedKeys.has("members") &&
    !workspace.loadErrors.has("members");
  return (
    <>
      <Members
        members={workspace.members}
        loading={loading}
        loadError={workspace.loadErrors.has("members")}
        refreshing={workspace.refreshingKeys.has("members")}
        refreshError={workspace.refreshErrors.has("members")}
        onRetry={() => {
          void workspace.retryResource("members");
        }}
        canWrite={workspace.can("member.write")}
        onInvite={() => setInviteOpen(true)}
        onResend={async (id) => {
          await workspace.resendInvite(id);
          announce("دعوت‌نامه دوباره ارسال شد.");
        }}
        onChange={async (member) => {
          await workspace.updateMember(member);
          announce("سطح دسترسی به‌روزرسانی شد.");
        }}
      />
      {inviteOpen && (
        <InviteDialog
          onClose={() => setInviteOpen(false)}
          onInvite={async (member) => {
            await workspace.inviteMember(member);
            setInviteOpen(false);
            announce("عضو جدید در پایگاه داده ثبت شد.");
          }}
        />
      )}
    </>
  );
}
