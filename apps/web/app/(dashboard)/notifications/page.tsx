"use client";

import React, { useEffect, useState } from "react";
import { Bell } from "lucide-react";
import { NotificationCard } from "@/components/shared/Lists";
import { useStoreFields } from "@/store/use-smartsave-store";

export default function NotificationsPage() {
  const { notifications, markNotificationsAsRead, clearNotifications } = useStoreFields(
    "notifications",
    "markNotificationsAsRead",
    "clearNotifications"
  );

  // Remember which ones were unread when the page opened, so they still show as new
  // after they are marked as read on the server.
  const [newIds] = useState(() => new Set(notifications.filter((n) => !n.read).map((n) => n.id)));
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (newIds.size > 0) markNotificationsAsRead();
  }, [newIds, markNotificationsAsRead]);

  return (
    <div className="px-4 py-4 flex flex-col gap-4">
      <div className="flex items-center justify-between px-1">
        <h1 className="text-xl font-semibold text-text-primary">Notifications</h1>

        {notifications.length > 0 &&
          (confirmClear ? (
            <div className="flex items-center gap-3 text-sm">
              <button type="button" className="text-text-secondary" onClick={() => setConfirmClear(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="font-medium text-error"
                onClick={async () => {
                  await clearNotifications();
                  setConfirmClear(false);
                }}
              >
                Delete all
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="text-sm text-text-secondary hover:text-text-primary"
              onClick={() => setConfirmClear(true)}
            >
              Clear all
            </button>
          ))}
      </div>

      {notifications.length === 0 ? (
        <div className="py-16 flex flex-col items-center gap-3 text-center">
          <Bell size={22} className="text-text-tertiary" />
          <p className="text-sm font-medium text-text-primary">No notifications</p>
          <p className="text-xs text-text-tertiary max-w-60">
            Money moves, strict savings withdrawal results and settings changes show up here.
          </p>
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {notifications.map((n) => (
            <NotificationCard key={n.id} notification={n} isNew={newIds.has(n.id)} />
          ))}
        </ul>
      )}
    </div>
  );
}
