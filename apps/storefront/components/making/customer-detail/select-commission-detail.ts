type DetailMessage = { id: string; createdAt: number };

type DetailSnapshot = {
  updatedAt: number;
  messages: DetailMessage[];
  lifecycle?: { revision?: number } | null;
};

/**
 * The list cache and the detail response can arrive in either order.
 * Keep the newer workflow fields, and keep every message id from both
 * so a reload cannot hide a persisted message or an older list cannot
 * replace a newer reveal.
 */
export function selectCommissionDetail<T extends DetailSnapshot>(
  cached: T | undefined,
  remote: T | undefined,
): T | undefined {
  if (!remote) return cached;
  if (!cached) return remote;
  const remoteRevision = remote.lifecycle?.revision ?? 0;
  const cachedRevision = cached.lifecycle?.revision ?? 0;
  const newer =
    remote.updatedAt !== cached.updatedAt
      ? remote.updatedAt > cached.updatedAt
        ? remote
        : cached
      : remoteRevision !== cachedRevision
        ? remoteRevision > cachedRevision
          ? remote
          : cached
        : remote;
  const byId = new Map<string, DetailMessage>();
  for (const message of [...cached.messages, ...remote.messages])
    byId.set(message.id, message);
  const messages = [...byId.values()].sort(
    (left, right) => left.createdAt - right.createdAt,
  );
  return { ...newer, messages: messages as T["messages"] };
}
