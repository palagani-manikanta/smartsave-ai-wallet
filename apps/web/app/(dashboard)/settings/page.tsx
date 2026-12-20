"use client";

import React, { useState } from "react";
import Link from "next/link";
import { AlertCircle, Bell, ChevronRight, LogOut, Moon, Shield, Sun, User } from "lucide-react";
import { Avatar } from "@/components/shared/Typography";
import { Modal } from "@/components/shared/Overlays";
import { Button } from "@/components/shared/Button";
import { useTheme } from "@/components/providers/ThemeProvider";
import { useSmartSaveStore, useStoreFields } from "@/store/use-smartsave-store";
import { useSignOut } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

const rowClass =
  "w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-bg-elevated transition-colors first:rounded-t-2xl last:rounded-b-2xl";

function RowContent({ icon, label, detail, right }: { icon: React.ReactNode; label: string; detail?: string; right?: React.ReactNode }) {
  return (
    <>
      <div className="w-9 h-9 rounded-full bg-bg-elevated flex items-center justify-center text-text-secondary flex-shrink-0">{icon}</div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-text-primary">{label}</p>
        {detail && <p className="text-xs text-text-tertiary mt-0.5">{detail}</p>}
      </div>
      {right ?? <ChevronRight size={16} className="text-text-tertiary flex-shrink-0" />}
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="text-sm font-medium text-text-secondary mb-2 px-1">{title}</h2>
      <div className="rounded-2xl border border-border-subtle bg-bg-surface divide-y divide-border-subtle">{children}</div>
    </section>
  );
}

export default function SettingsPage() {
  const { resolvedTheme, toggleTheme } = useTheme();
  const handleSignOut = useSignOut();
  const { user, strictSavings, notifications, updateSettings } = useStoreFields("user", "strictSavings", "notifications", "updateSettings");
  const unreadCount = notifications.filter((n) => !n.read).length;

  const [isEndDateModalOpen, setIsEndDateModalOpen] = useState(false);
  const [endDateInput, setEndDateInput] = useState("");
  const [endDateError, setEndDateError] = useState("");
  const [isEndDateLoading, setIsEndDateLoading] = useState(false);

  const currentEndDate = new Date(strictSavings.endDate);
  const lockEnded = new Date() >= currentEndDate;
  const isDark = resolvedTheme === "dark";

  const openEndDateModal = () => {
    setEndDateInput(currentEndDate.toISOString().split("T")[0]);
    setEndDateError("");
    setIsEndDateModalOpen(true);
  };

  const saveEndDate = async () => {
    setEndDateError("");
    const selectedDate = new Date(endDateInput + "T23:59:59Z");
    if (isNaN(selectedDate.getTime())) {
      setEndDateError("Please pick a valid date.");
      return;
    }
    if (selectedDate <= currentEndDate) {
      setEndDateError("The lock can only be made longer. Pick a date after the current end date.");
      return;
    }
    setIsEndDateLoading(true);
    const success = await updateSettings({ endDate: selectedDate.toISOString() });
    if (success) setIsEndDateModalOpen(false);
    else setEndDateError(useSmartSaveStore.getState().lastError ?? "Could not change the end date.");
    setIsEndDateLoading(false);
  };

  return (
    <div className="px-4 py-4 flex flex-col gap-6">
      <h1 className="text-xl font-semibold text-text-primary px-1">Settings</h1>

      {/* ── Who is signed in ────────────────────────────────────── */}
      <Link href="/profile" className="flex items-center gap-4 rounded-2xl border border-border-subtle bg-bg-surface p-4 hover:bg-bg-elevated transition-colors">
        <Avatar src={user.avatarUrl} name={`${user.firstName} ${user.lastName}`} size="lg" />
        <div className="flex-1 min-w-0">
          <p className="text-base font-semibold text-text-primary truncate">
            {user.firstName} {user.lastName}
          </p>
          <p className="text-sm text-text-secondary truncate">{user.email}</p>
        </div>
        <ChevronRight size={16} className="text-text-tertiary flex-shrink-0" />
      </Link>

      <Section title="Account">
        <Link href="/profile" className={rowClass}>
          <RowContent icon={<User size={16} />} label="Profile" detail="Name, email and account summary" />
        </Link>
        <Link href="/notifications" className={rowClass}>
          <RowContent
            icon={<Bell size={16} />}
            label="Notifications"
            detail={unreadCount > 0 ? `${unreadCount} unread` : "Nothing unread"}
          />
        </Link>
      </Section>

      <Section title="Strict savings">
        {lockEnded ? (
          <div className={rowClass}>
            <RowContent
              icon={<Shield size={16} />}
              label="Lock end date"
              detail={`Ended on ${formatDate(strictSavings.endDate, "long")}. You can take money out without a bill.`}
              right={<span />}
            />
          </div>
        ) : (
          <button type="button" onClick={openEndDateModal} className={rowClass}>
            <RowContent
              icon={<Shield size={16} />}
              label="Lock end date"
              detail={`Locked until ${formatDate(strictSavings.endDate, "long")}`}
            />
          </button>
        )}
      </Section>

      <Section title="Appearance">
        <button type="button" onClick={toggleTheme} className={rowClass} role="switch" aria-checked={isDark}>
          <RowContent
            icon={isDark ? <Moon size={16} /> : <Sun size={16} />}
            label="Dark mode"
            detail={isDark ? "On" : "Off"}
            right={
              <span
                aria-hidden
                className={cn(
                  "w-10 h-6 rounded-full relative flex-shrink-0 transition-colors",
                  isDark ? "bg-accent-primary" : "bg-border-default"
                )}
              >
                <span
                  className={cn(
                    "absolute top-0.5 w-5 h-5 rounded-full bg-white shadow-sm transition-[left]",
                    isDark ? "left-[18px]" : "left-0.5"
                  )}
                />
              </span>
            }
          />
        </button>
      </Section>

      <button
        type="button"
        onClick={handleSignOut}
        className="flex items-center justify-center gap-2 w-full h-12 rounded-xl border border-border-subtle bg-bg-surface text-error text-sm font-medium hover:bg-bg-elevated transition-colors"
      >
        <LogOut size={16} />
        Sign out
      </button>

      <Modal
        isOpen={isEndDateModalOpen}
        onClose={() => setIsEndDateModalOpen(false)}
        title="Change lock end date"
        description="Strict savings stay locked until this date. Before it, a withdrawal needs a bill for an essential expense. The date can only be moved later."
      >
        <div className="flex flex-col gap-4 mt-2">
          <input
            type="date"
            aria-label="Lock end date"
            value={endDateInput}
            min={currentEndDate.toISOString().split("T")[0]}
            onChange={(e) => setEndDateInput(e.target.value)}
            className="w-full h-14 px-4 bg-bg-elevated border border-border-default rounded-xl text-text-primary text-base font-medium focus:outline-none focus:border-accent-primary"
          />

          {endDateError && (
            <div role="alert" className="flex items-center gap-1.5 text-error text-xs">
              <AlertCircle size={14} className="flex-shrink-0" />
              <span>{endDateError}</span>
            </div>
          )}

          <Button onClick={saveEndDate} className="w-full mt-2" variant="primary" size="lg" disabled={isEndDateLoading}>
            {isEndDateLoading ? "Saving..." : "Save"}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
