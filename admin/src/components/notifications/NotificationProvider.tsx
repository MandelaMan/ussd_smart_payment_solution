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
import { io, type Socket } from "socket.io-client";
import { api, type ActionItem, type UserNotification } from "../../lib/api";
import { useAuth } from "../../lib/authContext";
import { subscribeToPushNotifications } from "../../lib/pushNotifications";

type NotificationState = {
  unreadCount: number;
  notifications: UserNotification[];
  loading: boolean;
  dueReminders: ActionItem[];
  dueAsOf: string;
  refresh: () => Promise<void>;
  markRead: (ids?: number[]) => Promise<void>;
  markAllRead: () => Promise<void>;
};

const NotificationContext = createContext<NotificationState | null>(null);

export function useNotifications() {
  const ctx = useContext(NotificationContext);
  return (
    ctx || {
      unreadCount: 0,
      notifications: [],
      loading: false,
      dueReminders: [],
      dueAsOf: "",
      refresh: async () => {},
      markRead: async () => {},
      markAllRead: async () => {},
    }
  );
}

export function NotificationProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifications, setNotifications] = useState<UserNotification[]>([]);
  const [dueReminders, setDueReminders] = useState<ActionItem[]>([]);
  const [dueAsOf, setDueAsOf] = useState("");
  const [loading, setLoading] = useState(false);
  const userId = user?.id;
  const loadedRef = useRef(false);

  const refreshDue = useCallback(async () => {
    if (!userId) return;
    try {
      const res = await api.listDueReminders();
      setDueReminders(res.reminders || []);
      setDueAsOf(res.asOf || "");
    } catch {
      /* keep last snapshot */
    }
  }, [userId]);

  const refresh = useCallback(async () => {
    if (!userId) return;
    const firstLoad = !loadedRef.current;
    if (firstLoad) setLoading(true);
    try {
      const res = await api.listNotifications({ limit: "30" });
      setNotifications(res.notifications || []);
      setUnreadCount(res.unreadCount || 0);
      loadedRef.current = true;
    } catch {
      /* keep last snapshot */
    } finally {
      if (firstLoad) setLoading(false);
    }
    void refreshDue();
  }, [userId, refreshDue]);

  const markRead = useCallback(async (ids?: number[]) => {
    const res = await api.markNotificationsRead({ ids });
    setUnreadCount(res.unreadCount || 0);
    if (ids?.length) {
      setNotifications((prev) =>
        prev.map((n) => (ids.includes(n.id) ? { ...n, isRead: true } : n))
      );
    }
  }, []);

  const markAllRead = useCallback(async () => {
    const res = await api.markNotificationsRead({ all: true });
    setUnreadCount(res.unreadCount || 0);
    setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
  }, []);

  const applyIncoming = useCallback(
    (payload?: { notification?: UserNotification | null }) => {
      const note = payload?.notification;
      if (!note || Number(note.userId) !== Number(userId)) {
        void refresh();
        return;
      }
      setNotifications((prev) => {
        if (prev.some((item) => item.id === note.id)) return prev;
        return [note, ...prev];
      });
      if (!note.isRead) {
        setUnreadCount((count) => count + 1);
      }
      void refresh();
    },
    [userId, refresh]
  );

  useEffect(() => {
    if (!userId) {
      setUnreadCount(0);
      setNotifications([]);
      setDueReminders([]);
      setDueAsOf("");
      loadedRef.current = false;
      return;
    }
    void refresh();
    void subscribeToPushNotifications();
  }, [userId, refresh]);

  useEffect(() => {
    if (!userId) return undefined;
    function onVisible() {
      if (document.visibilityState === "visible") void refresh();
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [userId, refresh]);

  useEffect(() => {
    if (!userId) return undefined;
    let socket: Socket | null = null;
    try {
      socket = io({
        path: "/api/socket.io",
        transports: ["websocket", "polling"],
        withCredentials: true,
      });
    } catch {
      return undefined;
    }
    const onNotify = (payload?: { notification?: UserNotification | null }) => {
      applyIncoming(payload);
    };
    const onActionItems = () => {
      void refresh();
    };
    socket.on("connect", onActionItems);
    socket.on("admin:notifications", onNotify);
    socket.on("admin:action_items", onActionItems);
    return () => {
      socket?.off("connect", onActionItems);
      socket?.off("admin:notifications", onNotify);
      socket?.off("admin:action_items", onActionItems);
      socket?.disconnect();
    };
  }, [userId, refresh, applyIncoming]);

  const value = useMemo(
    () => ({
      unreadCount,
      notifications,
      loading,
      dueReminders,
      dueAsOf,
      refresh,
      markRead,
      markAllRead,
    }),
    [unreadCount, notifications, loading, dueReminders, dueAsOf, refresh, markRead, markAllRead]
  );

  return (
    <NotificationContext.Provider value={value}>{children}</NotificationContext.Provider>
  );
}
