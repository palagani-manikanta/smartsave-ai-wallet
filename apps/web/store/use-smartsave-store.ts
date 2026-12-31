import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import type {
  User,
  WalletAccount,
  SavingsAccount,
  StrictSavings,
  Transaction,
  Notification,
  AppSettings,
  VerificationRequest,
} from "@/types";
import { api, ApiError, newIdempotencyKey } from "@/lib/api";

// All money data comes from the API and nothing is shown until the first load
// finishes. The browser keeps no balances; it only keeps the idempotency keys
// of money moves whose answer was lost (in sessionStorage, see pendingKeys).

export interface ProfileInput {
  firstName: string;
  lastName: string;
  email: string;
  avatarUrl?: string | null;
}

export interface VerificationResult {
  status: "APPROVED" | "REJECTED";
  reasoning: string;
  category: string;
  model: string;
  ocr: { success: boolean; fields?: { merchant?: string; amount?: string; date?: string | null } };
}

type LoadStatus = "idle" | "loading" | "ready" | "error";

interface SmartSaveState {
  status: LoadStatus;
  /** Message from the last failed load or action, shown to the user. */
  lastError: string | null;

  user: User;
  wallet: WalletAccount;
  normalSavings: SavingsAccount;
  strictSavings: StrictSavings;
  transactions: Transaction[];
  notifications: Notification[];
  settings: AppSettings;
  /** The strict withdrawal the upload page works on. */
  currentVerificationRequest: VerificationRequest | null;
  /** Strict withdrawals still waiting for a bill, newest first (from the server). */
  openWithdrawals: VerificationRequest[];

  load: (profile: ProfileInput) => Promise<void>;
  fetchData: () => Promise<void>;

  depositToMain: (amount: number, description?: string) => Promise<boolean>;
  withdrawFromMain: (amount: number, description?: string) => Promise<boolean>;
  depositToNormalSavings: (amount: number) => Promise<boolean>;
  withdrawFromNormalSavings: (amount: number) => Promise<boolean>;
  depositToStrictSavings: (amount: number) => Promise<boolean>;
  /**
   * Start a strict withdrawal. Returns "PENDING_VERIFICATION" when a document is
   * needed, "APPROVED"/"REJECTED" when the lock has ended and the server decided
   * at once, or null on error (see lastError).
   */
  initiateStrictSavingsWithdrawal: (amount: number) => Promise<StrictWithdrawalStart | null>;
  uploadProofDocument: (file: File) => Promise<VerificationResult | null>;
  /** Pick an open withdrawal to upload a bill for. */
  resumeVerification: (requestId: string) => void;
  /** Cancel the given open withdrawal, or the current one. */
  cancelVerification: (requestId?: string) => Promise<boolean>;
  updateThreshold: (amount: number) => Promise<boolean>;

  markNotificationsAsRead: () => Promise<void>;
  clearNotifications: () => Promise<void>;
  updateSettings: (settings: Partial<AppSettings>) => Promise<boolean>;
  setTheme: (theme: AppSettings["theme"]) => Promise<void>;
  resetAllData: () => void;
  /** Demo mode only: reset the shared demo account to its starting state. */
  resetDemo: () => Promise<boolean>;
}

export interface StrictWithdrawalStart {
  status: "PENDING_VERIFICATION" | "APPROVED" | "REJECTED";
  message: string;
}

const empty = {
  user: { id: "", firstName: "", lastName: "", email: "", joinedAt: "" } as User,
  wallet: { id: "", userId: "", balance: 0, currency: "USD", updatedAt: "" } as WalletAccount,
  normalSavings: { id: "", userId: "", balance: 0, currency: "USD", updatedAt: "" } as SavingsAccount,
  strictSavings: {
    id: "",
    userId: "",
    balance: 0,
    currency: "USD",
    withdrawalThreshold: 0,
    totalSaved: 0,
    startDate: "",
    endDate: "",
    updatedAt: "",
  } as StrictSavings,
  transactions: [] as Transaction[],
  notifications: [] as Notification[],
  settings: { theme: "dark", biometricsEnabled: true, notificationsEnabled: true, strictModeEnabled: true } as AppSettings,
  currentVerificationRequest: null as VerificationRequest | null,
  openWithdrawals: [] as VerificationRequest[],
};

const messageOf = (err: unknown) => (err instanceof ApiError || err instanceof Error ? err.message : "Something went wrong.");

/* eslint-disable @typescript-eslint/no-explicit-any */
function mapProfile(profile: any) {
  return {
    user: {
      id: profile.id,
      firstName: profile.firstName,
      lastName: profile.lastName,
      email: profile.email,
      avatarUrl: profile.avatarUrl || undefined,
      joinedAt: profile.joinedAt ?? profile.createdAt,
    },
    wallet: { ...profile.wallet, balance: Number(profile.wallet.balance) },
    normalSavings: {
      ...profile.normalSavings,
      balance: Number(profile.normalSavings.balance),
      monthlyGrowth: Number(profile.normalSavings.monthlyGrowth),
    },
    strictSavings: {
      ...profile.strictSavings,
      balance: Number(profile.strictSavings.balance),
      withdrawalThreshold: Number(profile.strictSavings.withdrawalThreshold),
      totalSaved: Number(profile.strictSavings.totalSaved),
    },
    settings: {
      theme: profile.settings?.theme ?? "dark",
      biometricsEnabled: profile.settings?.biometricsEnabled ?? true,
      notificationsEnabled: profile.settings?.notificationsEnabled ?? true,
      strictModeEnabled: profile.settings?.strictModeEnabled ?? true,
    },
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/**
 * Idempotency keys of money moves whose outcome is not known yet, by API path.
 * Kept in sessionStorage so a reload of the page after a lost answer still
 * reuses the key. Old entries are dropped: after a while the same amount is
 * more likely a new action than a retry.
 */
const PENDING_KEYS_STORAGE = "smartsave.pendingKeys";
const PENDING_KEY_TTL_MS = 15 * 60 * 1000;

type PendingKey = { amount: number; key: string };

const pendingKeys = (() => {
  let all: Record<string, PendingKey & { at: number }> = {};
  let loaded = false;
  const load = () => {
    if (loaded) return;
    loaded = true;
    try {
      const parsed = JSON.parse(window.sessionStorage.getItem(PENDING_KEYS_STORAGE) ?? "{}");
      if (parsed && typeof parsed === "object") all = parsed;
    } catch {
      // No storage (blocked, private mode): keys live only as long as this page.
    }
  };
  const save = () => {
    try {
      if (Object.keys(all).length === 0) window.sessionStorage.removeItem(PENDING_KEYS_STORAGE);
      else window.sessionStorage.setItem(PENDING_KEYS_STORAGE, JSON.stringify(all));
    } catch {
      // Same as above.
    }
  };
  return {
    get(path: string): PendingKey | undefined {
      load();
      const entry = all[path];
      if (!entry || typeof entry.key !== "string" || Date.now() - entry.at > PENDING_KEY_TTL_MS) return undefined;
      return { amount: entry.amount, key: entry.key };
    },
    set(path: string, value: PendingKey) {
      load();
      all[path] = { ...value, at: Date.now() };
      save();
    },
    delete(path: string) {
      load();
      delete all[path];
      save();
    },
    clear() {
      all = {};
      loaded = true;
      save();
    },
  };
})();

export const useSmartSaveStore = create<SmartSaveState>()((set, get) => {
  /**
   * Run an API action, refresh data on success, and remember the error on failure.
   * Once the action itself succeeded this returns true even if the refresh fails,
   * so the page never says "failed" for money that did move.
   */
  async function run(action: () => Promise<unknown>): Promise<boolean> {
    set({ lastError: null });
    try {
      await action();
    } catch (err) {
      set({ lastError: messageOf(err) });
      return false;
    }
    await get()
      .fetchData()
      .catch(() => setTimeout(() => get().fetchData().catch(() => undefined), 2000));
    return true;
  }

  /**
   * Money moves send an Idempotency-Key. After a failure whose outcome is not
   * known (no answer, timeout, server error) the same action with the same
   * amount reuses its key, so a retry cannot move the money twice. A success
   * or a clear refusal (4xx) starts a new key next time.
   */
  function withKey<T>(path: string, amount: number, call: (key: string) => Promise<T>): Promise<T> {
    const pending = pendingKeys.get(path);
    const key = pending && pending.amount === amount ? pending.key : newIdempotencyKey();
    pendingKeys.set(path, { amount, key });
    return call(key).then(
      (result) => {
        pendingKeys.delete(path);
        return result;
      },
      (err) => {
        if (err instanceof ApiError && err.status >= 400 && err.status < 500) pendingKeys.delete(path);
        throw err;
      }
    );
  }

  function moveMoney(path: string, json: { amount: number; description?: string }) {
    return run(() => withKey(path, json.amount, (key) => api(path, { method: "POST", json, idempotencyKey: key })));
  }

  return {
    status: "idle",
    lastError: null,
    ...empty,

    load: async (profile) => {
      set({ status: "loading", lastError: null });
      try {
        await api("/users/sync", { method: "POST", json: profile });
        await get().fetchData();
        set({ status: "ready" });
      } catch (err) {
        set({ status: "error", lastError: messageOf(err) });
      }
    },

    fetchData: async () => {
      const [{ profile, openWithdrawals = [] }, { transactions }, { notifications }] = await Promise.all([
        api<{ profile: unknown; openWithdrawals?: VerificationRequest[] }>("/users/profile"),
        api<{ transactions: Transaction[] }>("/transactions?limit=200"),
        api<{ notifications: Notification[] }>("/notifications"),
      ]);
      set({
        ...mapProfile(profile),
        transactions: transactions.map((t) => ({ ...t, amount: Number(t.amount) })),
        notifications,
        openWithdrawals,
        // Keep the request the user is working on while it is still open. After a
        // reload it is gone from memory, so pick the newest open one from the server.
        currentVerificationRequest:
          openWithdrawals.find((r) => r.id === get().currentVerificationRequest?.id) ?? openWithdrawals[0] ?? null,
      });
    },

    depositToMain: (amount, description = "Added money") => moveMoney("/wallet/deposit", { amount, description }),

    withdrawFromMain: (amount, description = "Sent money") => moveMoney("/wallet/withdraw", { amount, description }),

    depositToNormalSavings: (amount) => moveMoney("/savings/deposit", { amount }),

    withdrawFromNormalSavings: (amount) => moveMoney("/savings/withdraw", { amount }),

    depositToStrictSavings: (amount) => moveMoney("/strict-savings/deposit", { amount }),

    initiateStrictSavingsWithdrawal: async (amount) => {
      let started: StrictWithdrawalStart | null = null;
      const ok = await run(async () => {
        const data = await withKey("/strict-savings/withdraw", amount, (key) =>
          api<{ requestId: string; expiresAt: string } & StrictWithdrawalStart>("/strict-savings/withdraw", {
            method: "POST",
            json: { amount },
            idempotencyKey: key,
          })
        );
        started = { status: data.status, message: data.message };
        if (data.status === "PENDING_VERIFICATION") {
          set({
            currentVerificationRequest: {
              id: data.requestId,
              amount,
              status: "PENDING_VERIFICATION",
              expiresAt: data.expiresAt,
              createdAt: new Date().toISOString(),
            },
          });
        }
      });
      return ok ? started : null;
    },

    uploadProofDocument: async (file) => {
      const request = get().currentVerificationRequest;
      if (!request) return null;
      const form = new FormData();
      form.append("requestId", request.id);
      form.append("document", file);

      set({ lastError: null });
      try {
        // The server reads the document, classifies it and decides. The browser only shows the result.
        const data = await api<{
          decision: "APPROVED" | "REJECTED";
          ai: { reason: string; category: string; model: string };
          ocr: VerificationResult["ocr"];
        }>("/strict-savings/upload", { method: "POST", form });
        set({ currentVerificationRequest: null });
        await get().fetchData().catch(() => undefined);
        return {
          status: data.decision,
          reasoning: data.ai.reason,
          category: data.ai.category,
          model: data.ai.model,
          ocr: data.ocr,
        };
      } catch (err) {
        // 409 = this request can no longer be used (expired, already decided),
        // except when only the file was the problem (already used for another withdrawal).
        if (err instanceof ApiError && err.status === 409 && err.code !== "DOCUMENT_ALREADY_USED") {
          set({ currentVerificationRequest: null });
        }
        set({ lastError: messageOf(err) });
        return null;
      }
    },

    resumeVerification: (requestId) => {
      const request = get().openWithdrawals.find((r) => r.id === requestId);
      if (request) set({ currentVerificationRequest: request });
    },

    cancelVerification: async (requestId) => {
      const id = requestId ?? get().currentVerificationRequest?.id;
      if (!id) return true;
      if (get().currentVerificationRequest?.id === id) set({ currentVerificationRequest: null });
      return run(() => api("/strict-savings/decide", { method: "POST", json: { requestId: id, status: "REJECTED" } }));
    },

    updateThreshold: (amount) => run(() => api("/strict-savings/threshold", { method: "POST", json: { amount } })),

    markNotificationsAsRead: async () => {
      await run(() => api("/notifications/read-all", { method: "POST" }));
    },

    clearNotifications: async () => {
      await run(() => api("/notifications/clear-all", { method: "DELETE" }));
    },

    updateSettings: (settings) => run(() => api("/users/settings", { method: "PUT", json: settings })),

    setTheme: async (theme) => {
      set({ settings: { ...get().settings, theme } });
      await get().updateSettings({ theme });
    },

    resetAllData: () => {
      pendingKeys.clear();
      set({ status: "idle", lastError: null, ...empty });
    },

    resetDemo: async () => {
      const ok = await run(() => api("/demo/reset", { method: "POST" }));
      if (ok) set({ currentVerificationRequest: null });
      return ok;
    },
  };
});

/**
 * Read a few fields from the store. The component re-renders only when one of
 * these fields changes, not on every store update.
 */
export function useStoreFields<K extends keyof SmartSaveState>(...keys: K[]): Pick<SmartSaveState, K> {
  return useSmartSaveStore(
    useShallow((s) => {
      const picked = {} as Pick<SmartSaveState, K>;
      for (const k of keys) picked[k] = s[k];
      return picked;
    })
  );
}
