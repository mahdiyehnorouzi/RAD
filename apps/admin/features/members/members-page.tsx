"use client";

import { useState } from "react";
import { useAdminChrome } from "../../components/admin-shell";
import {
  EditMemberDialog,
  InviteDialog,
  Members,
} from "../../components/admin-members";
import { ConfirmDialog } from "../../components/admin-dialog";
import type { AdminMember } from "../../lib/admin-data";

export function MembersPage() {
  const { workspace, announce } = useAdminChrome();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [editing, setEditing] = useState<AdminMember | null>(null);
  const [revoking, setRevoking] = useState<AdminMember | null>(null);
  const canManageCredentials = workspace.user?.adminRole === "owner";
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
        canManageCredentials={canManageCredentials}
        onEdit={setEditing}
        onRevoke={setRevoking}
        onInvite={() => setInviteOpen(true)}
        onResend={async (id) => {
          await workspace.resendInvite(id);
          announce("دعوت‌نامه دوباره ارسال شد.");
        }}
        onChange={async (id, input) => {
          await workspace.updateMember(id, input);
          announce("سطح دسترسی به‌روزرسانی شد.");
        }}
      />
      {editing && (
        <EditMemberDialog
          key={editing.id}
          member={editing}
          canManageCredentials={canManageCredentials}
          onClose={() => setEditing(null)}
          onSave={async (id, input) => {
            await workspace.updateMember(id, input);
            setEditing(null);
            announce("اطلاعات عضو به‌روزرسانی شد.");
          }}
        />
      )}
      {revoking && (
        <ConfirmDialog
          title="حذف دسترسی عضو"
          description={`دسترسی مدیریتی ${revoking.name} حذف می‌شود. حساب و سوابق سفارش‌ها پاک نمی‌شوند.`}
          confirmLabel="حذف دسترسی"
          onCancel={() => setRevoking(null)}
          onConfirm={async () => {
            await workspace.revokeMember(revoking.id);
            setRevoking(null);
            announce("دسترسی عضو حذف شد.");
          }}
        />
      )}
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
