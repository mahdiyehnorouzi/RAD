"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { create } from "zustand";
import type { AuthUser } from "@rad/types";
import type { MakingCommission } from "@/components/making/type";
import { isDemoCommission, seedCommissions } from "@/lib/making";
import {
  addCommissionMessage,
  addWorkshopCommissionMessage,
  COMMISSION_UPLOAD_IMAGES,
  createCommission,
  executeCommissionCommand,
  fetchCommission,
  fetchWorkshopCommission,
  fetchMyCommissions,
  fetchWorkshopCommissions,
  saveCommission,
  saveWorkshopCommission,
  slimCommissionBrief,
} from "@/lib/api";
import {
  createMakingActions,
  type MakingActions,
} from "@/hooks/making-actions";
import { useCommerce } from "@/components/commerce";
import { usePublicPathname } from "@/hooks/use-public-pathname";
import { logRecovered } from "@/lib/log";
import { commissionPollingRoute, workshopRoute } from "@/lib/making-route";

type MakingContextValue = Omit<MakingActions, "submitDesign"> & {
  ready: boolean;
  loadError: boolean;
  reload: () => Promise<void>;
  mode: "customer" | "maker";
  commissions: MakingCommission[];
  get: (id: string) => MakingCommission | undefined;
  submitDesign: (
    input: Parameters<MakingActions["submitDesign"]>[0],
  ) => Promise<MakingCommission>;
  refreshCommission: (id: string) => Promise<void>;
};

const MakingContext = createContext<MakingContextValue | null>(null);

type CommissionLookup = (id: string) => MakingCommission | undefined;
const noCommission: CommissionLookup = () => undefined;

/**
 * MakingProvider only wraps the routes that need it; the route trail renders
 * in the root layout, outside it, and reads commission titles from here.
 */
const useCommissionIndex = create<{ get: CommissionLookup }>(() => ({
  get: noCommission,
}));

function staffCanUseWorkshop(user: AuthUser | null) {
  if (!user) return false;
  return (
    user.role === "artist" ||
    user.adminRole === "owner" ||
    user.adminRole === "manager" ||
    user.adminRole === "editor"
  );
}

export function MakingProvider({ children }: { children: ReactNode }) {
  const { user } = useCommerce();
  const pathname = usePublicPathname();
  const maker = staffCanUseWorkshop(user) && workshopRoute(pathname);
  return (
    <MakingSession
      key={`${user?.id ?? "guest"}:${maker}`}
      maker={maker}
      signedIn={Boolean(user?.id)}
      live={commissionPollingRoute(pathname)}
    >
      {children}
    </MakingSession>
  );
}

function MakingSession({
  children,
  maker,
  signedIn,
  live,
}: {
  children: ReactNode;
  maker: boolean;
  signedIn: boolean;
  live: boolean;
}) {
  const [commissions, setCommissions] = useState<MakingCommission[]>([]);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const remoteInFlight = useRef<Promise<void> | null>(null);
  const lastRequestAt = useRef(0);

  const loadRemote = useCallback((): Promise<void> => {
    if (!signedIn) return Promise.resolve();
    if (remoteInFlight.current) return remoteInFlight.current;
    lastRequestAt.current = Date.now();
    const request = (async () => {
      try {
        const remote = maker
          ? await fetchWorkshopCommissions()
          : await fetchMyCommissions();
        if (Array.isArray(remote)) {
          setCommissions((current) => mergeCommissions(current, remote));
          setLoadError(false);
        }
      } catch (error) {
        setLoadError(true);
        logRecovered("commissions", error);
      }
    })();
    remoteInFlight.current = request;
    void request.finally(() => {
      if (remoteInFlight.current === request) remoteInFlight.current = null;
    });
    return request;
  }, [maker, signedIn]);

  useEffect(() => {
    let cancelled = false;
    void loadRemote().finally(() => {
      if (!cancelled) setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [loadRemote]);

  useEffect(() => {
    if (!signedIn || !live) return;
    const refreshVisible = () => {
      if (document.visibilityState !== "visible") return;
      // Focus and visibility events can fire together; don't immediately
      // repeat the initial list request or overlap a slow request.
      if (Date.now() - lastRequestAt.current < 5_000) return;
      void loadRemote();
    };
    refreshVisible();
    const timer = window.setInterval(refreshVisible, 30_000);
    window.addEventListener("focus", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [live, signedIn, loadRemote]);

  const saveQueues = useRef(new Map<string, Promise<unknown>>());

  const update = useCallback(
    (id: string, map: (current: MakingCommission) => MakingCommission) => {
      setCommissions((current) => {
        const existing = current.find((item) => item.id === id);
        if (!existing) return current;
        const changed = map(existing);
        if (isDemoCommission(id)) {
          return current.map((item) => (item.id === id ? changed : item));
        }

        // Persisted commissions are server-authoritative. In particular,
        // legacy local actions must never make an unverified payment or
        // workflow transition look successful in the UI.
        const save = maker ? saveWorkshopCommission : saveCommission;
        const previous = saveQueues.current.get(id) ?? Promise.resolve();
        const queued = previous
          .catch(() => undefined)
          .then(() => save(id, changed))
          .then((saved) => {
            setCommissions((items) =>
              items.map((item) => (item.id === id ? saved : item)),
            );
          })
          .catch((error) => {
            logRecovered(`commission ${id} update`, error);
            void loadRemote();
          });
        saveQueues.current.set(id, queued);
        return current;
      });
    },
    [loadRemote, maker],
  );

  const actions = useMemo(
    () => createMakingActions(update, setCommissions),
    [update],
  );

  const decideArtistCommission = useCallback(
    async (...args: Parameters<MakingActions["artistDecide"]>) => {
      const [id, decision, payload] = args;
      if (isDemoCommission(id)) {
        actions.artistDecide(id, decision, payload);
        return;
      }
      if (!maker) return;
      const current = commissions.find((item) => item.id === id);
      if (!current?.lifecycle) return;
      try {
        let revision = current.lifecycle.revision;
        if (current.lifecycle.phase === "submitted") {
          const started = await executeCommissionCommand(id, {
            operationId: crypto.randomUUID(),
            expectedRevision: revision,
            command: { type: "start_review" },
          });
          revision = started.revision;
        } else if (current.lifecycle.phase !== "review") {
          return;
        }
        await executeCommissionCommand(id, {
          operationId: crypto.randomUUID(),
          expectedRevision: revision,
          command: {
            type: "decide",
            decision,
            reason: payload?.reason,
            change: payload?.change,
            alternative: payload?.alternative,
          },
        });
        const fresh = await fetchWorkshopCommissions();
        const saved = fresh.find((item) => item.id === id);
        if (saved) {
          setCommissions((items) =>
            items.map((item) => (item.id === id ? saved : item)),
          );
        }
      } catch (error) {
        logRecovered(`commission ${id} decision`, error);
        void loadRemote();
      }
    },
    [actions, commissions, loadRemote, maker],
  );

  // Only confirmed messages enter the history. The composer owns the
  // pending draft and its stable retry ID, not the server-state cache.
  const sendMessage = useCallback(
    async (id: string, input: Parameters<MakingActions["addMessage"]>[1]) => {
      if (isDemoCommission(id)) {
        return actions.addMessage(id, input);
      }
      const saved = maker
        ? await addWorkshopCommissionMessage(id, {
            body: input.body,
            internal: input.internal,
            operationId: input.operationId,
          })
        : await addCommissionMessage(id, {
            body: input.body,
            operationId: input.operationId,
          });
      setCommissions((current) => mergeCommissions(current, [saved]));
      return saved;
    },
    [actions, maker],
  );

  const submitDesign = useCallback(
    async (input: Parameters<MakingActions["submitDesign"]>[0]) => {
      const slimInput = {
        ...input,
        brief: slimCommissionBrief(input.brief, COMMISSION_UPLOAD_IMAGES),
      };
      const saved = await createCommission(slimInput);
      setCommissions((current) => [
        saved,
        ...current.filter((item) => item.id !== saved.id),
      ]);
      return saved;
    },
    [],
  );

  const refreshCommission = useCallback(
    async (id: string) => {
      const saved = maker
        ? await fetchWorkshopCommission(id)
        : await fetchCommission(id);
      // This call is an explicit refresh after a second write (attachment
      // linking) that may share the same millisecond timestamp as the
      // preceding message write. Replace the cached row unconditionally so
      // the linked media is visible as soon as the server confirms it.
      setCommissions((items) =>
        items.map((item) => (item.id === id ? saved : item)),
      );
    },
    [maker],
  );

  const value = useMemo<MakingContextValue>(
    () => ({
      ready,
      loadError,
      reload: loadRemote,
      mode: maker ? "maker" : "customer",
      commissions,
      get: (id) =>
        commissions.find((item) => item.id === id) ??
        (!maker ? seedCommissions.find((item) => item.id === id) : undefined),
      ...actions,
      artistDecide: (...args) => {
        void decideArtistCommission(...args);
      },
      addMessage: sendMessage,
      submitDesign,
      refreshCommission,
    }),
    [
      actions,
      commissions,
      decideArtistCommission,
      loadError,
      loadRemote,
      maker,
      ready,
      refreshCommission,
      sendMessage,
      submitDesign,
    ],
  );

  useEffect(() => {
    useCommissionIndex.setState({ get: value.get });
    return () => useCommissionIndex.setState({ get: noCommission });
  }, [value.get]);

  return (
    <MakingContext.Provider value={value}>{children}</MakingContext.Provider>
  );
}

export function useMaking() {
  const value = useContext(MakingContext);
  if (!value) throw new Error("useMaking must be used inside MakingProvider");
  return value;
}

/** Finds a loaded commission from anywhere; `undefined` outside the making routes. */
export function useCommissionLookup() {
  return useCommissionIndex((state) => state.get);
}

function mergeCommissions(
  local: MakingCommission[],
  remote: MakingCommission[],
) {
  const byId = new Map(local.map((item) => [item.id, item]));
  for (const item of remote) {
    const existing = byId.get(item.id);
    if (!existing || item.updatedAt > existing.updatedAt)
      byId.set(item.id, item);
  }
  return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}
