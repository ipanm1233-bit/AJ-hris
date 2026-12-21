/**
 * =====================================================================
 * MORNING-BRIEF-TODOS.MJS
 * =====================================================================
 * Logika murni (tanpa DOM/Firebase) untuk To-Do List pribadi yang bisa
 * dibuka dari tombol Akses Cepat "(+)" dan widget daftar to-do aktif.
 * =====================================================================
 */

import {
  getMorningBriefSections,
  normalizeTodoRecord,
  sortTodos,
  isTodoOverdue,
  morningBriefDateKey,
} from "./dashboard-morning-brief.mjs";

export const TODO_UPDATED_EVENT = "aj:morning-brief-todos-updated";
export const TODO_WIDGET_COLLAPSED_PREFIX = "andela_todo_widget_collapsed_v1_";
export const TODO_WIDGET_MAX_ITEMS = 5;

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

export function isTodoRole(role) {
  return getMorningBriefSections(role).includes("todos");
}

export function canUseTodoList(session) {
  return Boolean(session) && isTodoRole(session?.role);
}

export function todoWidgetUserKey(session = {}) {
  const raw = session?.uid || session?.username || session?.nik || session?.nama || "guest";
  return String(raw).trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "_") || "guest";
}

export function todoWidgetStorageKey(session = {}) {
  return `${TODO_WIDGET_COLLAPSED_PREFIX}${todoWidgetUserKey(session)}`;
}

function resolveStorage(storage) {
  if (storage) return storage;
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

export function isTodoWidgetCollapsed(session = {}, storage = null) {
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    return store.getItem(todoWidgetStorageKey(session)) === "1";
  } catch {
    return false;
  }
}

export function setTodoWidgetCollapsed(session = {}, collapsed = false, storage = null) {
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    if (collapsed) store.setItem(todoWidgetStorageKey(session), "1");
    else store.removeItem(todoWidgetStorageKey(session));
    return true;
  } catch {
    return false;
  }
}

export function formatTodoDueLabel(todo = {}, now = new Date()) {
  const item = normalizeTodoRecord(todo);
  const dueMs = new Date(item.dueAt).getTime();
  if (!item.dueDate || !Number.isFinite(dueMs)) return "Tanpa deadline";
  const todayKey = morningBriefDateKey(now);
  const tomorrowKey = morningBriefDateKey(new Date(new Date(now).getTime() + 86400000));
  const time = item.dueTime || "09:00";
  if (isTodoOverdue(item, now)) return `Terlambat - ${item.dueDate} ${time} WIB`;
  if (item.dueDate === todayKey) return `Hari ini - ${time} WIB`;
  if (item.dueDate === tomorrowKey) return `Besok - ${time} WIB`;
  const day = Number(item.dueDate.slice(8, 10));
  const month = MONTHS_SHORT[Number(item.dueDate.slice(5, 7)) - 1] || item.dueDate.slice(5, 7);
  const year = item.dueDate.slice(0, 4);
  const sameYear = year === todayKey.slice(0, 4);
  return `${day} ${month}${sameYear ? "" : ` ${year}`} - ${time} WIB`;
}

/**
 * Status tampilan widget daftar to-do aktif:
 * - hidden bila tidak ada to-do aktif (!done)
 * - showList ketika daftar sedang terbuka
 * - showPill ketika daftar disembunyikan (masih bisa dibuka kembali)
 */
export function resolveTodoWidgetView(todos = [], {
  now = new Date(),
  collapsed = false,
  maxItems = TODO_WIDGET_MAX_ITEMS,
} = {}) {
  const sorted = sortTodos(todos);
  const active = sorted.filter((todo) => !todo.done);
  const limitValue = Number(maxItems);
  const limit = Number.isFinite(limitValue) && limitValue >= 1
    ? Math.floor(limitValue)
    : TODO_WIDGET_MAX_ITEMS;
  const visible = active.slice(0, limit);
  const activeCount = active.length;
  const hidden = activeCount === 0;
  const isCollapsed = Boolean(collapsed) && !hidden;
  return {
    now,
    activeCount,
    visible,
    moreCount: Math.max(0, activeCount - visible.length),
    hidden,
    collapsed: isCollapsed,
    showList: !hidden && !isCollapsed,
    showPill: !hidden && isCollapsed,
  };
}

export function todoNotificationBellState(permission = "default") {
  if (permission === "granted") {
    return { tone: "is-active", title: "Pengingat perangkat aktif" };
  }
  if (permission === "denied") {
    return {
      tone: "is-blocked",
      title: "Izin notifikasi diblokir browser - pengingat tampil di dalam aplikasi",
    };
  }
  return {
    tone: "is-pending",
    title: "Klik untuk mengaktifkan notifikasi pengingat",
  };
}
