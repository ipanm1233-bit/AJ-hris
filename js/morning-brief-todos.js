/**
 * =====================================================================
 * MORNING-BRIEF-TODOS.JS
 * =====================================================================
 * Akses To-Do List pribadi (koleksi morning_brief_todos) dari tombol
 * Akses Cepat "(+)" dan widget daftar mengambang di pojok layar.
 *
 * - Hanya untuk pengguna dengan bagian "todos" (HRGA, SUPERADMIN/founder).
 * - Widget otomatis muncul bila ada to-do aktif (!done) dan dapat
 *   disembunyikan menjadi pil kecil yang bisa dibuka kembali.
 * - Semua perubahan (tambah, ubah, selesai, hapus) memicu event
 *   TODO_UPDATED_EVENT agar dashboard & widget selalu sinkron.
 * - Pengingat perangkat memakai scheduler yang sama dengan morning brief.
 */

import { db, COL, collection, query, where, getDocs } from "./firebase-config.js";
import { escapeHtml, openModal, toast, fsAdd, fsUpdate, fsDelete } from "./utils.js";
import { icon } from "./components.js";
import {
  normalizeTodoRecord,
  sortTodos,
  validateTodoInput,
  isTodoOverdue,
  morningBriefDateKey,
} from "./dashboard-morning-brief.mjs";
import {
  TODO_UPDATED_EVENT,
  TODO_WIDGET_MAX_ITEMS,
  TODO_WIDGET_COLLAPSED_PREFIX,
  isTodoRole,
  canUseTodoList,
  todoWidgetStorageKey,
  isTodoWidgetCollapsed,
  setTodoWidgetCollapsed,
  formatTodoDueLabel,
  resolveTodoWidgetView,
  todoNotificationBellState,
} from "./morning-brief-todos.mjs";

export {
  TODO_UPDATED_EVENT,
  TODO_WIDGET_MAX_ITEMS,
  TODO_WIDGET_COLLAPSED_PREFIX,
  isTodoRole,
  canUseTodoList,
  todoWidgetStorageKey,
  formatTodoDueLabel,
};

function sessionUid(session) {
  return String(session?.uid || "").trim();
}

function dispatchTodosUpdated() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(TODO_UPDATED_EVENT));
}

export async function fetchUserTodos(session) {
  const uid = sessionUid(session);
  if (!uid) return [];
  const snap = await getDocs(query(collection(db, COL.MORNING_BRIEF_TODOS), where("uid", "==", uid)));
  return sortTodos(snap.docs.map(item => ({ ...item.data(), id: item.id, _docId: item.id })));
}

export function ensureTodoNotificationPermission() {
  if (typeof Notification === "undefined") return Promise.resolve("unsupported");
  if (Notification.permission === "granted") return Promise.resolve("granted");
  if (Notification.permission === "denied") return Promise.resolve("denied");
  try {
    return Promise.resolve(Notification.requestPermission()).catch(() => "default");
  } catch (_) {
    return Promise.resolve("default");
  }
}

function readableError(error, fallback) {
  return error?.message || fallback || "kesalahan tidak diketahui";
}

function renderWidgetTodoItem(todo, now) {
  const item = normalizeTodoRecord(todo);
  const idAttr = escapeHtml(item.id);
  const overdue = isTodoOverdue(item, now);
  return `
   <div class="todo-widget-item" data-todo-id="${idAttr}">
    <input type="checkbox" class="todo-widget-check" data-todo-widget-toggle="${idAttr}" aria-label="Tandai selesai: ${escapeHtml(item.title)}" />
    <button type="button" class="todo-widget-item-main" data-todo-widget-edit="${idAttr}" title="Klik untuk mengubah to-do">
     <span class="todo-widget-title-text">${escapeHtml(item.title)}</span>
     <span class="todo-widget-meta${overdue ? " is-overdue" : ""}">${escapeHtml(formatTodoDueLabel(item, now))}</span>
    </button>
   </div>`;
}

function renderManagerTodoItem(todo, now) {
  const item = normalizeTodoRecord(todo);
  const idAttr = escapeHtml(item.id);
  const overdue = isTodoOverdue(item, now);
  const metaTone = item.done ? "text-slate-400" : (overdue ? "text-rose-600 font-bold" : "text-slate-500");
  return `
   <div class="flex items-start gap-2.5 rounded-xl border border-slate-100 bg-white p-2.5" data-todo-row="${idAttr}">
    <input type="checkbox" class="mt-0.5 h-4 w-4 rounded border-slate-300 text-maroon-700 focus:ring-maroon-400 cursor-pointer" data-todo-manager-action="toggle" data-todo-id="${idAttr}" ${item.done ? "checked" : ""} aria-label="Tandai selesai: ${escapeHtml(item.title)}" />
    <div class="min-w-0 flex-1">
     <p class="text-xs font-bold ${item.done ? "text-slate-400 line-through" : "text-slate-800"} break-words">${escapeHtml(item.title)}</p>
     <p class="mt-0.5 text-[10px] ${metaTone}">${item.done ? "Selesai" : escapeHtml(formatTodoDueLabel(item, now))}</p>
    </div>
    ${!item.done ? `<button type="button" data-todo-manager-action="edit" data-todo-id="${idAttr}" class="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10px] font-bold text-slate-600 transition hover:bg-slate-50 cursor-pointer">Ubah</button>` : ""}
    <button type="button" data-todo-manager-action="delete" data-todo-id="${idAttr}" class="rounded-lg border border-rose-200 bg-white px-2 py-1 text-[10px] font-bold text-rose-600 transition hover:bg-rose-50 cursor-pointer">Hapus</button>
   </div>`;
}

function renderManagerLists(todos, now) {
  const active = todos.filter(todo => !todo.done);
  const done = todos.filter(todo => todo.done);
  const parts = [];
  parts.push(`
   <div class="flex items-center justify-between">
    <p class="text-[11px] font-extrabold uppercase tracking-wide text-slate-500">To-Do Aktif</p>
    <span id="todo-manager-active-count" class="rounded-full border border-slate-200 bg-slate-100 px-2 py-0.5 text-[10px] font-black text-slate-600">${active.length}</span>
   </div>`);
  parts.push(active.length
    ? `<div class="mt-1.5 space-y-1.5">${active.map(todo => renderManagerTodoItem(todo, now)).join("")}</div>`
    : `<p class="mt-1.5 rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-3 py-3 text-center text-[11px] italic text-slate-400">Belum ada to-do aktif.</p>`);

  if (done.length) {
    parts.push(`
     <div class="flex items-center justify-between pt-2">
      <p class="text-[11px] font-extrabold uppercase tracking-wide text-slate-400">Selesai</p>
      <span class="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-black text-slate-400">${done.length}</span>
     </div>`);
    parts.push(`<div class="mt-1.5 space-y-1.5">${done.map(todo => renderManagerTodoItem(todo, now)).join("")}</div>`);
  }
  return parts.join("");
}

/**
 * Modal pengelolaan To-Do List (tambah, ubah, selesai, hapus).
 */
export async function openTodoManager(session, options = {}) {
  if (!canUseTodoList(session)) {
    toast("To-Do List hanya tersedia untuk HRGA dan Superadmin.", "warning");
    return;
  }
  const uid = sessionUid(session);
  if (!uid) {
    toast("UID pengguna tidak ditemukan. Silakan muat ulang halaman.", "error");
    return;
  }

  let initialTodos = [];
  try {
    initialTodos = await fetchUserTodos(session);
  } catch (error) {
    console.warn("Gagal memuat to-do:", error);
  }

  const fallbackDate = morningBriefDateKey(new Date());
  const bodyHtml = `
   <div class="space-y-4">
    <form id="todo-manager-form" class="space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50/60 p-3" novalidate>
     <div class="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_150px_112px]">
      <div>
       <label for="todo-manager-title" class="mb-1 block text-[10px] font-bold text-slate-500">Judul to-do</label>
       <input id="todo-manager-title" type="text" maxlength="160" autocomplete="off" placeholder="Tulis tugas / to-do..." class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 outline-none transition focus:border-maroon-500" />
      </div>
      <div>
       <label for="todo-manager-date" class="mb-1 block text-[10px] font-bold text-slate-500">Tanggal deadline</label>
       <input id="todo-manager-date" type="date" value="${escapeHtml(fallbackDate)}" min="${escapeHtml(fallbackDate)}" class="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 outline-none transition focus:border-maroon-500" />
      </div>
      <div>
       <label for="todo-manager-time" class="mb-1 block text-[10px] font-bold text-slate-500">Jam deadline</label>
       <input id="todo-manager-time" type="time" value="17:00" class="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 outline-none transition focus:border-maroon-500" />
      </div>
     </div>
     <div class="flex flex-wrap items-center justify-between gap-2">
      <p class="text-[10px] leading-relaxed text-slate-400">Deadline memakai WIB. Pengingat perangkat muncul otomatis saat deadline tersisa 30 menit atau sudah terlewat.</p>
      <div class="flex items-center gap-1.5">
       <button type="button" id="todo-manager-cancel" class="hidden rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-600 transition hover:bg-slate-50 cursor-pointer">Batal Ubah</button>
       <button type="submit" id="todo-manager-submit" class="rounded-lg bg-maroon-700 px-3.5 py-1.5 text-[11px] font-bold text-white transition hover:bg-maroon-800 cursor-pointer">Tambah To-Do</button>
      </div>
     </div>
    </form>
    <div id="todo-manager-list" class="space-y-2">${renderManagerLists(initialTodos, new Date())}</div>
   </div>`;

  openModal({
    title: "To-Do List Saya",
    size: "md",
    bodyHtml,
    onMount: (modal) => {
      const form = modal.querySelector("#todo-manager-form");
      const titleInput = modal.querySelector("#todo-manager-title");
      const dateInput = modal.querySelector("#todo-manager-date");
      const timeInput = modal.querySelector("#todo-manager-time");
      const submitBtn = modal.querySelector("#todo-manager-submit");
      const cancelBtn = modal.querySelector("#todo-manager-cancel");
      const listEl = modal.querySelector("#todo-manager-list");
      if (!form || !titleInput || !dateInput || !timeInput || !submitBtn || !listEl) return;

      let todos = sortTodos(initialTodos);
      let editingId = String(options.editId || "").trim();
      let busy = false;

      const rerender = () => {
        todos = sortTodos(todos);
        listEl.innerHTML = renderManagerLists(todos, new Date());
      };

      const resetForm = () => {
        editingId = "";
        form.reset();
        dateInput.value = fallbackDate;
        dateInput.min = fallbackDate;
        timeInput.value = "17:00";
        submitBtn.textContent = "Tambah To-Do";
        cancelBtn?.classList.add("hidden");
      };

      const startEdit = (id) => {
        const item = todos.find(todo => todo.id === id);
        if (!item) return;
        editingId = id;
        titleInput.value = item.title || "";
        dateInput.value = item.dueDate || fallbackDate;
        dateInput.min = "";
        timeInput.value = item.dueTime || "09:00";
        submitBtn.textContent = "Simpan Perubahan";
        cancelBtn?.classList.remove("hidden");
        titleInput.focus();
      };

      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (busy) return;
        const validation = validateTodoInput({
          title: titleInput.value,
          date: dateInput.value,
          time: timeInput.value,
          now: new Date()
        });
        if (!validation.ok) {
          toast(validation.error, "warning");
          return;
        }
        busy = true;
        submitBtn.disabled = true;
        submitBtn.textContent = "Menyimpan...";
        try {
          // Panggil permintaan izin langsung di dalam gestur submit pengguna.
          void ensureTodoNotificationPermission();
          const value = validation.value;
          if (editingId) {
            await fsUpdate(COL.MORNING_BRIEF_TODOS, editingId, {
              title: value.title,
              due_at: value.dueAt,
              due_date: value.dueDate,
              due_time: value.dueTime,
              updated_at: new Date().toISOString()
            });
            todos = todos.map(item => item.id === editingId
              ? normalizeTodoRecord({ ...item, title: value.title, due_at: value.dueAt, due_date: value.dueDate, due_time: value.dueTime })
              : item);
            toast("To-do berhasil diperbarui.", "success");
          } else {
            const payload = {
              uid,
              username: String(session?.username || "").trim(),
              nama: String(session?.nama || "").trim(),
              title: value.title,
              due_at: value.dueAt,
              due_date: value.dueDate,
              due_time: value.dueTime,
              done: false,
              completed_at: "",
              updated_at: new Date().toISOString()
            };
            const newId = await fsAdd(COL.MORNING_BRIEF_TODOS, payload);
            todos = [...todos, normalizeTodoRecord({ ...payload, id: newId, created_at: new Date().toISOString() })];
            toast("To-do berhasil ditambahkan.", "success");
          }
          resetForm();
          rerender();
          dispatchTodosUpdated();
        } catch (error) {
          console.error("Gagal menyimpan to-do:", error);
          toast("Gagal menyimpan to-do: " + readableError(error), "error");
        } finally {
          busy = false;
          submitBtn.disabled = false;
          submitBtn.textContent = editingId ? "Simpan Perubahan" : "Tambah To-Do";
        }
      });

      listEl.addEventListener("click", async (event) => {
        const button = event.target.closest("[data-todo-manager-action]");
        if (!button || busy || button.tagName === "INPUT") return;
        const action = button.dataset.todoManagerAction;
        const id = button.dataset.todoId;
        const item = todos.find(todo => todo.id === id);
        if (!item) return;
        if (action === "edit") {
          startEdit(id);
          return;
        }
        if (action !== "delete") return;
        busy = true;
        button.disabled = true;
        try {
          await fsDelete(COL.MORNING_BRIEF_TODOS, id);
          todos = todos.filter(todo => todo.id !== id);
          if (editingId === id) resetForm();
          rerender();
          dispatchTodosUpdated();
          toast("To-do dihapus.", "info");
        } catch (error) {
          console.error("Gagal menghapus to-do:", error);
          toast("Gagal menghapus to-do: " + readableError(error), "error");
          rerender();
        } finally {
          busy = false;
        }
      });

      listEl.addEventListener("change", async (event) => {
        const checkbox = event.target.closest('input[data-todo-manager-action="toggle"]');
        if (!checkbox || busy) return;
        const id = checkbox.dataset.todoId;
        const item = todos.find(todo => todo.id === id);
        if (!item) return;
        busy = true;
        checkbox.disabled = true;
        try {
          const nextDone = checkbox.checked;
          const completedAt = nextDone ? new Date().toISOString() : "";
          await fsUpdate(COL.MORNING_BRIEF_TODOS, id, {
            done: nextDone,
            completed_at: completedAt,
            updated_at: new Date().toISOString()
          });
          todos = todos.map(todo => todo.id === id
            ? normalizeTodoRecord({ ...todo, done: nextDone, completed_at: completedAt })
            : todo);
          if (nextDone && editingId === id) resetForm();
          rerender();
          dispatchTodosUpdated();
        } catch (error) {
          console.error("Gagal memperbarui to-do:", error);
          toast("Gagal memperbarui to-do: " + readableError(error), "error");
          rerender();
        } finally {
          busy = false;
        }
      });

      cancelBtn?.addEventListener("click", resetForm);

      if (editingId) startEdit(editingId);
      else if (options.focusTitle) titleInput.focus();
    }
  });
}

/**
 * Widget daftar to-do aktif yang mengambang di atas tombol "(+)".
 * - Tampil hanya jika minimal ada satu to-do aktif.
 * - Tombol sembunyikan mengubahnya menjadi pil kecil (tersimpan di localStorage).
 * - Tombol tambah/ubah membuka modal pengelola to-do.
 */
export function createTodoWidget({ session, container, beforeElement = null, onOpenManager = null, onActiveCount = null } = {}) {
  const el = document.createElement("div");
  el.id = "todo-floating-widget";
  el.className = "todo-widget hidden";
  if (container) {
    if (beforeElement && beforeElement.parentNode === container) container.insertBefore(el, beforeElement);
    else container.appendChild(el);
  }

  let collapsed = isTodoWidgetCollapsed(session);
  let todos = [];
  let loading = false;
  let refreshQueued = false;
  let destroyed = false;

  const notifyCount = (activeCount) => {
    try { onActiveCount?.(activeCount); } catch (_) { /* abaikan */ }
  };

  const setCollapsed = (value) => {
    collapsed = Boolean(value);
    setTodoWidgetCollapsed(session, collapsed);
    render();
  };

  const openManager = (opts = {}) => {
    if (typeof onOpenManager === "function") onOpenManager(opts);
    else openTodoManager(session, opts);
  };

  const toggleTodo = async (id, checkbox) => {
    const item = todos.find(todo => todo.id === id);
    if (!item) return;
    checkbox.disabled = true;
    try {
      const nextDone = !item.done;
      const completedAt = nextDone ? new Date().toISOString() : "";
      await fsUpdate(COL.MORNING_BRIEF_TODOS, id, {
        done: nextDone,
        completed_at: completedAt,
        updated_at: new Date().toISOString()
      });
      todos = sortTodos(todos.map(todo => todo.id === id
        ? normalizeTodoRecord({ ...todo, done: nextDone, completed_at: completedAt })
        : todo));
      render();
      dispatchTodosUpdated();
    } catch (error) {
      console.error("Gagal memperbarui to-do:", error);
      toast("Gagal memperbarui to-do: " + readableError(error), "error");
      render();
    }
  };

  function render() {
    if (destroyed) return;
    const now = new Date();
    const view = resolveTodoWidgetView(todos, { now, collapsed });
    notifyCount(view.activeCount);
    if (view.hidden) {
      el.classList.add("hidden");
      el.innerHTML = "";
      return;
    }
    el.classList.remove("hidden");
    if (view.showPill) {
      el.innerHTML = `
       <button type="button" class="todo-widget-pill" data-todo-widget-action="expand" title="Tampilkan daftar to-do aktif" aria-label="Tampilkan ${view.activeCount} to-do aktif">
        ${icon("clock", "w-4 h-4")}
        <span>To-Do Aktif</span>
        <span class="todo-widget-pill-count">${view.activeCount}</span>
       </button>`;
      return;
    }
    const permission = typeof Notification !== "undefined" ? Notification.permission : "unsupported";
    const bell = todoNotificationBellState(permission);
    el.innerHTML = `
     <div class="todo-widget-card" role="region" aria-label="Daftar to-do aktif">
      <div class="todo-widget-head">
       <div class="todo-widget-title">
        ${icon("clock", "w-3.5 h-3.5")}
        <span>To-Do Aktif</span>
        <span class="todo-widget-count">${view.activeCount}</span>
       </div>
       <div class="todo-widget-head-actions">
        <button type="button" class="todo-widget-icon-btn ${bell.tone}" data-todo-widget-action="notify" title="${escapeHtml(bell.title)}" aria-label="${escapeHtml(bell.title)}">${icon("bell", "w-3.5 h-3.5")}</button>
        <button type="button" class="todo-widget-icon-btn" data-todo-widget-action="manage" title="Kelola semua to-do" aria-label="Kelola semua to-do">${icon("edit", "w-3.5 h-3.5")}</button>
        <button type="button" class="todo-widget-icon-btn" data-todo-widget-action="hide" title="Sembunyikan daftar to-do" aria-label="Sembunyikan daftar to-do">
         <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="w-3.5 h-3.5" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
        </button>
       </div>
      </div>
      <div class="todo-widget-body">
       ${view.visible.map(todo => renderWidgetTodoItem(todo, now)).join("")}
       ${view.moreCount ? `<p class="todo-widget-more">+${view.moreCount} to-do aktif lainnya</p>` : ""}
      </div>
      <div class="todo-widget-foot">
       <button type="button" class="todo-widget-add" data-todo-widget-action="add">+ Tambah To-Do</button>
      </div>
     </div>`;
  }

  async function refresh() {
    if (destroyed) return;
    if (loading) {
      refreshQueued = true;
      return;
    }
    loading = true;
    try {
      todos = await fetchUserTodos(session);
      render();
    } catch (error) {
      console.warn("[todo-widget] Gagal memuat to-do:", error?.message || error);
    } finally {
      loading = false;
      if (refreshQueued && !destroyed) {
        refreshQueued = false;
        refresh();
      }
    }
  }

  const handleClick = async (event) => {
    const actionEl = event.target.closest("[data-todo-widget-action]");
    if (actionEl) {
      const action = actionEl.dataset.todoWidgetAction;
      if (action === "hide") { setCollapsed(true); return; }
      if (action === "expand") { setCollapsed(false); return; }
      if (action === "add") { openManager({ focusTitle: true }); return; }
      if (action === "manage") { openManager(); return; }
      if (action === "notify") {
        const result = await ensureTodoNotificationPermission();
        if (result === "granted") toast("Notifikasi pengingat to-do aktif.", "success");
        else if (result === "denied") toast("Izin notifikasi diblokir browser. Pengingat tetap tampil di dalam aplikasi saat deadline dekat.", "warning");
        else if (result === "unsupported") toast("Perangkat ini tidak mendukung notifikasi.", "info");
        render();
        return;
      }
    }
    const editEl = event.target.closest("[data-todo-widget-edit]");
    if (editEl) {
      openManager({ editId: editEl.dataset.todoWidgetEdit });
    }
  };

  const handleChange = (event) => {
    const checkbox = event.target.closest("input[data-todo-widget-toggle]");
    if (!checkbox) return;
    toggleTodo(checkbox.dataset.todoWidgetToggle, checkbox);
  };

  el.addEventListener("click", handleClick);
  el.addEventListener("change", handleChange);

  const onTodosUpdated = () => { refresh(); };
  const onVisibility = () => { if (document.visibilityState === "visible") refresh(); };
  window.addEventListener(TODO_UPDATED_EVENT, onTodosUpdated);
  window.addEventListener("focus", onTodosUpdated);
  document.addEventListener("visibilitychange", onVisibility);

  render();

  return {
    element: el,
    refresh,
    collapse() { setCollapsed(true); },
    expand() { setCollapsed(false); },
    destroy() {
      destroyed = true;
      window.removeEventListener(TODO_UPDATED_EVENT, onTodosUpdated);
      window.removeEventListener("focus", onTodosUpdated);
      document.removeEventListener("visibilitychange", onVisibility);
      el.remove();
    }
  };
}
