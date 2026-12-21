import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  TODO_UPDATED_EVENT,
  TODO_WIDGET_COLLAPSED_PREFIX,
  TODO_WIDGET_MAX_ITEMS,
  canUseTodoList,
  formatTodoDueLabel,
  isTodoRole,
  isTodoWidgetCollapsed,
  resolveTodoWidgetView,
  setTodoWidgetCollapsed,
  todoNotificationBellState,
  todoWidgetStorageKey,
} from "../js/morning-brief-todos.mjs";
import { resolveQuickActionEntries } from "../js/quick-actions.mjs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf-8");

function createMemoryStorage() {
  const data = new Map();
  return {
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(key, String(value)); },
    removeItem(key) { data.delete(key); },
  };
}

test("akses to-do hanya untuk role dengan bagian todos (HRGA & SUPERADMIN/founder)", () => {
  assert.equal(isTodoRole("HRGA"), true);
  assert.equal(isTodoRole("SUPERADMIN"), true);
  assert.equal(isTodoRole("hrga"), true);
  assert.equal(isTodoRole("HRD"), false);
  assert.equal(isTodoRole("STAFF"), false);
  assert.equal(canUseTodoList({ uid: "u-1", role: "HRGA" }), true);
  assert.equal(canUseTodoList({ uid: "u-1", role: "SUPERADMIN" }), true);
  assert.equal(canUseTodoList({ uid: "u-1", role: "HRD" }), false);
  assert.equal(canUseTodoList(null), false);
});

test("widget floating hanya tampil saat ada to-do aktif dan bisa disembunyikan menjadi pil", () => {
  const now = new Date("2026-12-18T02:30:00.000Z");
  const todos = [
    { id: "done", title: "Selesai", due_at: "2026-12-18T01:00:00.000Z", done: true },
    { id: "later", title: "Nanti", due_at: "2026-12-19T01:00:00.000Z", done: false },
    { id: "overdue", title: "Terlambat", due_at: "2026-12-18T01:00:00.000Z", done: false },
  ];

  const open = resolveTodoWidgetView(todos, { now, collapsed: false });
  assert.equal(open.activeCount, 2);
  assert.equal(open.hidden, false);
  assert.equal(open.showList, true);
  assert.equal(open.showPill, false);
  assert.equal(open.moreCount, 0);
  assert.deepEqual(open.visible.map((todo) => todo.id), ["overdue", "later"]);

  const collapsed = resolveTodoWidgetView(todos, { now, collapsed: true });
  assert.equal(collapsed.activeCount, 2);
  assert.equal(collapsed.hidden, false);
  assert.equal(collapsed.showList, false);
  assert.equal(collapsed.showPill, true);
  assert.equal(collapsed.collapsed, true);

  const empty = resolveTodoWidgetView(todos.filter((todo) => todo.done), { now, collapsed: true });
  assert.equal(empty.activeCount, 0);
  assert.equal(empty.hidden, true);
  assert.equal(empty.showList, false);
  assert.equal(empty.showPill, false);

  const many = Array.from({ length: 7 }, (_, index) => ({
    id: `t-${index}`,
    title: `Tugas ${index}`,
    due_at: `2026-12-19T0${index}:00:00.000Z`,
    done: false,
  }));
  const limited = resolveTodoWidgetView(many, { now, collapsed: false });
  assert.equal(limited.visible.length, TODO_WIDGET_MAX_ITEMS);
  assert.equal(limited.activeCount, 7);
  assert.equal(limited.moreCount, 2);
});

test("status sembunyi widget tersimpan per pengguna dan aman saat localStorage diblokir", () => {
  const session = { uid: "User A!" };
  assert.equal(todoWidgetStorageKey(session), `${TODO_WIDGET_COLLAPSED_PREFIX}user_a_`);
  const storage = createMemoryStorage();

  assert.equal(isTodoWidgetCollapsed(session, storage), false);
  assert.equal(setTodoWidgetCollapsed(session, true, storage), true);
  assert.equal(isTodoWidgetCollapsed(session, storage), true);
  assert.equal(isTodoWidgetCollapsed({ uid: "user-b" }, storage), false);

  assert.equal(setTodoWidgetCollapsed(session, false, storage), true);
  assert.equal(isTodoWidgetCollapsed(session, storage), false);

  const broken = {
    getItem() { throw new Error("blocked"); },
    setItem() { throw new Error("blocked"); },
    removeItem() { throw new Error("blocked"); },
  };
  assert.equal(isTodoWidgetCollapsed(session, broken), false);
  assert.equal(setTodoWidgetCollapsed(session, true, broken), false);
});

test("label deadline to-do dan status tombol pengingat perangkat", () => {
  const now = new Date("2026-12-18T02:30:00.000Z"); // 09:30 WIB
  assert.equal(formatTodoDueLabel({ due_at: "2026-12-18T03:00:00.000Z" }, now), "Hari ini - 10:00 WIB");
  assert.equal(formatTodoDueLabel({ due_at: "2026-12-19T01:15:00.000Z" }, now), "Besok - 08:15 WIB");
  assert.equal(formatTodoDueLabel({ due_at: "2026-12-18T01:00:00.000Z" }, now), "Terlambat - 2026-12-18 08:00 WIB");
  assert.equal(formatTodoDueLabel({ title: "Tanpa tanggal" }, now), "Tanpa deadline");

  assert.deepEqual(todoNotificationBellState("granted"), {
    tone: "is-active",
    title: "Pengingat perangkat aktif",
  });
  assert.equal(todoNotificationBellState("denied").tone, "is-blocked");
  assert.equal(todoNotificationBellState("default").tone, "is-pending");
});

test("menu akses cepat menaruh To-Do List di atas item lain hanya untuk role berhak", () => {
  const config = {
    enabled: true,
    items: [
      { route: "pengajuan-cuti", label: "Ajukan Cuti", enabled: true },
      { route: "approval", label: "Approval", enabled: true },
      { route: "ditolak", label: "Tidak Boleh", enabled: true },
    ],
  };
  const entries = resolveQuickActionEntries(config, new Set(["pengajuan-cuti", "approval"]), {
    todoEnabled: true,
    activeTodoCount: 3.8,
  });
  assert.equal(entries[0].type, "todo");
  assert.equal(entries[0].label, "To-Do List");
  assert.equal(entries[0].activeCount, 3);
  assert.deepEqual(entries.slice(1).map((entry) => entry.route), ["pengajuan-cuti", "approval"]);
  assert.ok(entries.slice(1).every((entry) => entry.type === "route"));

  const tanpaTodo = resolveQuickActionEntries(config, new Set(["pengajuan-cuti"]), {
    todoEnabled: false,
    activeTodoCount: 4,
  });
  assert.equal(tanpaTodo.length, 1);
  assert.equal(tanpaTodo[0].route, "pengajuan-cuti");

  const negatif = resolveQuickActionEntries(config, new Set([]), {
    todoEnabled: true,
    activeTodoCount: -5,
  });
  assert.equal(negatif.length, 1);
  assert.equal(negatif[0].activeCount, 0);
});

test("integrasi UI: quick access, floating list, sinkronisasi event, dan scheduler pengingat", () => {
  const quickActions = read("../js/quick-actions.js");
  assert.ok(quickActions.includes('from "./morning-brief-todos.js"'));
  assert.ok(quickActions.includes('data-qa-todo="1"'));
  assert.ok(quickActions.includes("data-qa-todo"));
  assert.ok(quickActions.includes("mountTodoWidget(root)"));
  assert.ok(quickActions.includes("beforeElement: panel"));
  assert.ok(quickActions.includes("openTodoManager(state.session)"));

  const ui = read("../js/morning-brief-todos.js");
  assert.ok(ui.includes("export async function openTodoManager"));
  assert.ok(ui.includes("export function createTodoWidget"));
  assert.ok(ui.includes('data-todo-widget-action="hide"'));
  assert.ok(ui.includes('data-todo-widget-action="expand"'));
  assert.ok(ui.includes("resolveTodoWidgetView(todos"));
  assert.ok(ui.includes("setTodoWidgetCollapsed(session, collapsed)"));
  assert.ok(ui.includes("fsAdd(COL.MORNING_BRIEF_TODOS"));
  assert.ok(ui.includes("fsUpdate(COL.MORNING_BRIEF_TODOS"));
  assert.ok(ui.includes("fsDelete(COL.MORNING_BRIEF_TODOS"));
  assert.ok(ui.includes("ensureTodoNotificationPermission"));
  assert.ok(ui.includes("dispatchTodosUpdated()"));

  assert.equal(TODO_UPDATED_EVENT, "aj:morning-brief-todos-updated");
  const dashboard = read("../js/views/dashboard.js");
  const dispatches = dashboard.match(/new CustomEvent\("aj:morning-brief-todos-updated"\)/g) || [];
  assert.ok(dispatches.length >= 3, "dashboard harus memicu event saat tambah/ubah/selesai/hapus to-do");

  const app = read("../js/app.js");
  assert.match(app, /mountQuickActions\(\{ menus, session \}\)/);
  assert.match(app, /startMorningBriefReminderScheduler\(session\)/);
  assert.ok(app.includes("function stopMorningBriefReminderScheduler()"));
  assert.ok(app.includes("if (morningBriefReminderKey === key && morningBriefReminderTimer)"));
  assert.ok(app.includes("if (morningBriefReminderListenersBound) return;"));
  assert.ok(app.includes("morningBriefReminderTimer = setInterval"));
  assert.ok(app.includes("getMorningBriefSections(session?.role)"));
  assert.ok(app.includes("buildTodoReminderCandidates"));
  assert.ok(app.includes("markTodoReminderSent"));

  const css = read("../css/style.css");
  assert.ok(css.includes(".todo-widget-card"));
  assert.ok(css.includes(".todo-widget.hidden"));
  assert.ok(css.includes(".todo-widget-pill"));
});
