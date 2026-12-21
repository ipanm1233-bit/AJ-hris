/**
 * =====================================================================
 * DASHBOARD-MORNING-BRIEF.MJS
 * =====================================================================
 * Logika murni (tanpa DOM/Firebase) untuk popup ringkasan pagi dashboard
 * role HRD & HRGA:
 * - Karyawan cuti / izin hari ini (HRD & HRGA)
 * - Ulang tahun & anniversary kerja hari ini (HRD & HRGA)
 * - Kontrak karyawan yang perlu diproses (khusus HRGA)
 * - Perpanjangan STNK, pajak 5 tahun, KIR & jadwal service kendaraan (khusus HRGA)
 * - Afirmasi positif harian (khusus HRGA)
 * - To-do list pribadi berdeadline + pengingat perangkat (khusus HRGA)
 *
 * Semua tanggal dibandingkan sebagai tanggal WIB "YYYY-MM-DD" agar tidak
 * bergeser oleh zona waktu perangkat.
 * =====================================================================
 */

import {
  employeeBirthDate,
  employeeContractEndDate,
  employeeJoinDate,
  normalizeDateOnly,
} from "./employee-dates.mjs";

export const MORNING_BRIEF_ROLES = Object.freeze(["HRD", "HRGA", "SUPERADMIN"]);
export const MORNING_BRIEF_ALL_SECTIONS = Object.freeze([
  "leave",
  "celebrations",
  "contracts",
  "vehicles",
  "affirmation",
  "todos",
]);
export const MORNING_BRIEF_ROLE_SECTIONS = Object.freeze({
  HRD: Object.freeze(["leave", "celebrations"]),
  HRGA: MORNING_BRIEF_ALL_SECTIONS,
  SUPERADMIN: MORNING_BRIEF_ALL_SECTIONS,
});

export const CONTRACT_DUE_WINDOW_DAYS = 60;
export const VEHICLE_DUE_WINDOW_DAYS = 30;
export const VEHICLE_SERVICE_DUE_WINDOW_DAYS = 14;

export const MORNING_BRIEF_TODO_COLLECTION = "morning_brief_todos";
export const TODO_TITLE_MAX_LENGTH = 160;
export const TODO_REMINDER_LEAD_MINUTES = 30;
export const TODO_REMINDER_STORAGE_PREFIX = "andela_morning_brief_todo_reminders_v1_";

const MORNING_BRIEF_ACK_PREFIX = "andela_morning_brief_v2_";
const INACTIVE_TOKENS = [
  "TIDAK AKTIF",
  "NONAKTIF",
  "NON AKTIF",
  "NON-AKTIF",
  "INACTIVE",
  "RESIGN",
  "KELUAR",
  "TERMINATED",
  "BERHENTI",
  "PHK",
  "PENSIUN",
];

export const POSITIVE_AFFIRMATIONS = Object.freeze([
  "Saya memulai hari ini dengan hati tenang, pikiran jernih, dan semangat untuk memberi yang terbaik.",
  "Setiap langkah kecil yang saya kerjakan hari ini membawa saya lebih dekat pada tujuan.",
  "Saya mampu menghadapi tantangan hari ini dengan sabar, fokus, dan profesional.",
  "Saya memilih untuk bersyukur atas hal-hal baik yang sudah ada dalam hidup dan pekerjaan saya.",
  "Saya percaya proses, dan setiap usaha yang saya lakukan hari ini memiliki nilai.",
  "Saya menjaga energi positif saya dan membagikannya kepada rekan-rekan di sekitar saya.",
  "Saya belajar dari kemarin, mengerjakan yang terbaik hari ini, dan menyiapkan masa depan yang lebih baik.",
  "Saya layak atas kemajuan, dan kemajuan itu saya mulai dari kebiasaan kecil yang konsisten.",
  "Saya dapat mengendalikan respons saya terhadap situasi apa pun dengan kesadaran dan ketenangan.",
  "Saya bekerja dengan integritas, tanggung jawab, dan rasa bangga atas apa yang saya kerjakan.",
  "Saya terbuka untuk belajar hal baru dan terus mengembangkan kemampuan diri.",
  "Saya menghargai waktu, sehingga saya fokus pada hal-hal yang penting dan berdampak.",
  "Saya adalah bagian dari tim yang hebat, dan kontribusi saya berarti.",
  "Saya memilih untuk melihat peluang di setiap hambatan yang muncul hari ini.",
  "Saya menjaga keseimbangan antara kerja keras, istirahat, dan kebahagiaan.",
  "Saya berani bertanya, berbagi ide, dan mengambil langkah untuk menjadi lebih baik.",
  "Saya melepaskan hal yang tidak bisa saya kendalikan dan memusatkan energi pada yang bisa saya lakukan.",
  "Saya melangkah dengan percaya diri karena saya sudah mempersiapkan diri sebaik mungkin.",
  "Saya menghadirkan ketenangan dan solusi, bukan kekhawatiran, dalam setiap pekerjaan.",
  "Saya bersyukur atas kesehatan, kesempatan, dan orang-orang baik yang mendukung saya.",
  "Saya menyelesaikan tugas satu per satu dengan fokus dan hasil yang berkualitas.",
  "Saya memperlakukan setiap orang dengan hormat dan empati, sebagaimana saya ingin diperlakukan.",
  "Saya tidak harus sempurna untuk menjadi berarti; saya hanya perlu terus berusaha.",
  "Saya menciptakan suasana kerja yang suportif melalui sikap positif dan komunikasi yang baik.",
  "Saya percaya bahwa ketekunan hari ini akan menjadi hasil yang membanggakan di kemudian hari.",
  "Saya memilih untuk bangkit setiap kali menghadapi kesulitan dan terus melangkah maju.",
  "Saya menjaga janji dan komitmen saya, baik kepada orang lain maupun kepada diri sendiri.",
  "Saya memberikan ruang bagi pertumbuhan dengan menerima masukan dan mengoreksi diri.",
  "Saya menjalani hari ini dengan tujuan yang jelas dan hati yang penuh rasa syukur.",
  "Saya cukup, saya mampu, dan saya berhak merayakan setiap kemajuan yang saya capai.",
  "Saya menutup hari ini dengan rasa puas karena sudah mengerjakan yang terbaik sesuai kemampuan.",
]);

export function normalizeMorningBriefRole(role) {
  return String(role || "").trim().toUpperCase();
}

export function isMorningBriefRole(role) {
  return MORNING_BRIEF_ROLES.includes(normalizeMorningBriefRole(role));
}

export function getMorningBriefSections(role) {
  const normalized = normalizeMorningBriefRole(role);
  return [...(MORNING_BRIEF_ROLE_SECTIONS[normalized] || [])];
}

/** Tanggal hari ini di zona WIB sebagai "YYYY-MM-DD". */
export function morningBriefDateKey(now = new Date()) {
  const date = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(date.getTime())) return "";
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const get = (type) => parts.find((part) => part.type === type)?.value || "";
    const year = get("year");
    const month = get("month");
    const day = get("day");
    return year && month && day ? `${year}-${month}-${day}` : "";
  } catch {
    return "";
  }
}

function parseDateKey(value) {
  const match = String(value || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
  return { year, month, day };
}

function dateKeyToDayNumber(value) {
  const parsed = parseDateKey(value);
  if (!parsed) return null;
  return Math.floor(Date.UTC(parsed.year, parsed.month - 1, parsed.day) / 86400000);
}

// Dismissal popup hanya disimpan di memori (selama halaman terbuka), bukan di
// localStorage/sessionStorage. Dengan begitu reload dashboard selalu
// memunculkan popup lagi untuk HRD/HRGA, dan tombol "Sudah" hanya menutupnya
// sampai halaman dimuat ulang atau berpindah tanggal WIB.
const dismissedMorningBriefKeys = new Set();

export function morningBriefStorageKey(session = {}) {
  const raw = session?.uid || session?.username || session?.nik || session?.nama || "guest";
  const safe = String(raw).trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "_") || "guest";
  return `${MORNING_BRIEF_ACK_PREFIX}${safe}`;
}

function resolveStorage(storage) {
  if (storage) return storage;
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

function morningBriefDismissalKey(session, dateKey) {
  return `${morningBriefStorageKey(session)}|${dateKey}`;
}

export function isMorningBriefDismissed(session, dateKey) {
  if (!dateKey) return false;
  return dismissedMorningBriefKeys.has(morningBriefDismissalKey(session, dateKey));
}

export function markMorningBriefDismissed(session, dateKey) {
  if (!dateKey) return false;
  dismissedMorningBriefKeys.add(morningBriefDismissalKey(session, dateKey));
  return true;
}

/** Hanya untuk pengujian: bersihkan status tutup popup di memori. */
export function resetMorningBriefDismissals() {
  dismissedMorningBriefKeys.clear();
}

function isEmployeeActive(employee = {}) {
  const status = String(
    employee.aktif_tdk_aktif
    || employee["aktif/tidak_aktif"]
    || employee.status_aktif
    || employee.status_karyawan
    || "AKTIF"
  ).trim().toUpperCase();
  if (!status) return true;
  return !INACTIVE_TOKENS.some((token) => status === token || status.includes(token));
}

function employeeName(employee = {}) {
  return employee.nama_karyawan || employee.nama || "-";
}

function employeeIdentity(employee = {}) {
  return {
    name: employeeName(employee),
    nik: employee.nik_karyawan || employee.nik || "",
    jabatan: employee.jabatan || employee.posisi || "",
    cabang: employee.cabang || employee.cabang_penempatan || "",
    divisi: employee.divisi || "",
  };
}

function leaveIsApproved(record = {}) {
  const raw = String(record.status_final || record.status || record.status_pengajuan || "").trim().toUpperCase();
  if (!raw) return true;
  return !["DITOLAK", "REJECT", "BATAL", "CANCEL", "PENDING", "MENUNGGU"].some((token) => raw.includes(token));
}

function leaveStartDate(record = {}) {
  return normalizeDateOnly(
    record.tanggal
    || record.tanggal_mulai
    || record.tgl
    || record.detail?.tanggal_mulai
  );
}

function leaveEndDate(record = {}) {
  return normalizeDateOnly(
    record.tanggal_selesai
    || record.tanggal_akhir
    || record.tgl_selesai
    || record.detail?.tanggal_akhir
    || record.tanggal
    || record.tanggal_mulai
    || record.tgl
    || record.detail?.tanggal_mulai
  );
}

/** Daftar cuti/izin yang disetujui dan mencakup tanggal tertentu. */
export function buildTodayLeaves(records = [], dateKey = "") {
  if (!dateKey || !parseDateKey(dateKey)) return [];
  const unique = new Map();
  (Array.isArray(records) ? records : []).forEach((record) => {
    if (!record || typeof record !== "object" || !leaveIsApproved(record)) return;
    const startDate = leaveStartDate(record);
    const endDate = leaveEndDate(record);
    if (!startDate || !endDate || dateKey < startDate || dateKey > endDate) return;
    const name = String(record.nama_karyawan || record.nama || record.pemohon || "-").trim() || "-";
    const type = String(record.type_cuti || record.jenis_cuti || record.kategori_cuti || record.detail?.jenis_cuti || "Cuti").trim() || "Cuti";
    const key = [name.toLowerCase(), startDate, endDate, type.toLowerCase()].join("|");
    if (unique.has(key)) return;
    unique.set(key, {
      name,
      nik: record.nik || record.nik_karyawan || "",
      type,
      startDate,
      endDate,
      cabang: record.cabang || "",
      divisi: record.divisi || "",
    });
  });
  return Array.from(unique.values()).sort((a, b) => a.name.localeCompare(b.name, "id"));
}

/** Ulang tahun & anniversary kerja karyawan aktif pada tanggal tertentu. */
export function buildCelebrations(employees = [], dateKey = "") {
  const parsed = parseDateKey(dateKey);
  const birthdays = [];
  const anniversaries = [];
  if (!parsed) return { birthdays, anniversaries };
  const todayMd = dateKey.substring(5);

  (Array.isArray(employees) ? employees : []).forEach((employee) => {
    if (!employee || typeof employee !== "object" || !isEmployeeActive(employee)) return;
    const identity = employeeIdentity(employee);

    const birth = employeeBirthDate(employee);
    if (birth && birth.substring(5) === todayMd) {
      const birthYear = Number(birth.substring(0, 4));
      const age = birthYear > 0 && parsed.year >= birthYear ? parsed.year - birthYear : null;
      birthdays.push({ ...identity, birthDate: birth, age });
    }

    const join = employeeJoinDate(employee);
    if (join && join.substring(5) === todayMd && join < dateKey) {
      const joinYear = Number(join.substring(0, 4));
      const years = parsed.year - joinYear;
      if (joinYear > 0 && years > 0) {
        anniversaries.push({ ...identity, joinDate: join, years });
      }
    }
  });

  birthdays.sort((a, b) => a.name.localeCompare(b.name, "id"));
  anniversaries.sort((a, b) => b.years - a.years || a.name.localeCompare(b.name, "id"));
  return { birthdays, anniversaries };
}

export function isPermanentContractStatus(employee = {}) {
  const status = String(employee.status_karyawan || employee.status || "").trim().toUpperCase();
  return status.includes("PKWTT") || status.includes("TETAP") || status.includes("PERMANEN");
}

/** Kontrak karyawan aktif non-permanen yang jatuh tempo <= batas hari (termasuk terlambat). */
export function buildContractsDue(employees = [], dateKey = "", { days = CONTRACT_DUE_WINDOW_DAYS } = {}) {
  const todayNumber = dateKeyToDayNumber(dateKey);
  if (todayNumber === null) return [];
  const limit = Number.isFinite(Number(days)) ? Number(days) : CONTRACT_DUE_WINDOW_DAYS;
  const rows = [];
  (Array.isArray(employees) ? employees : []).forEach((employee) => {
    if (!employee || typeof employee !== "object" || !isEmployeeActive(employee)) return;
    if (isPermanentContractStatus(employee)) return;
    const endDate = employeeContractEndDate(employee);
    const endNumber = dateKeyToDayNumber(endDate);
    if (endNumber === null) return;
    const daysLeft = endNumber - todayNumber;
    if (daysLeft > limit) return;
    rows.push({
      ...employeeIdentity(employee),
      endDate,
      daysLeft,
    });
  });
  rows.sort((a, b) => a.daysLeft - b.daysLeft || a.name.localeCompare(b.name, "id"));
  return rows;
}

const VEHICLE_RENEWAL_FIELDS = Object.freeze([
  { key: "tgl_stnk_tahunan", label: "STNK Tahunan", days: VEHICLE_DUE_WINDOW_DAYS },
  { key: "tgl_pajak_5thn", label: "Pajak 5 Tahunan", days: VEHICLE_DUE_WINDOW_DAYS },
  { key: "tgl_kir", label: "KIR", days: VEHICLE_DUE_WINDOW_DAYS },
  { key: "tgl_service_berikutnya", label: "Jadwal Rutin Service", days: VEHICLE_SERVICE_DUE_WINDOW_DAYS },
]);

/**
 * Jatuh tempo legalitas & perawatan kendaraan:
 * - STNK tahunan, pajak 5 tahunan, KIR: <= 30 hari
 * - Jadwal rutin service: <= 14 hari
 * Termasuk yang sudah terlewat. Opsi `days` (bila diisi) menimpa seluruh ambang.
 */
export function buildVehicleRenewals(vehicles = [], dateKey = "", { days } = {}) {
  const todayNumber = dateKeyToDayNumber(dateKey);
  if (todayNumber === null) return [];
  const override = days === null || days === undefined || days === ""
    ? null
    : (Number.isFinite(Number(days)) ? Number(days) : null);
  const rows = [];
  (Array.isArray(vehicles) ? vehicles : []).forEach((vehicle) => {
    if (!vehicle || typeof vehicle !== "object") return;
    const plate = String(vehicle.no_polisi || vehicle.plat_nomor || vehicle.nomor_polisi || "").trim() || "-";
    const name = `${vehicle.merk || ""} ${vehicle.tipe || ""}`.trim() || plate;
    VEHICLE_RENEWAL_FIELDS.forEach((field) => {
      const limit = override ?? field.days;
      const dueDate = normalizeDateOnly(vehicle[field.key]);
      const dueNumber = dateKeyToDayNumber(dueDate);
      if (dueNumber === null) return;
      const daysLeft = dueNumber - todayNumber;
      if (daysLeft > limit) return;
      rows.push({
        plate,
        name,
        type: field.label,
        dueDate,
        daysLeft,
        windowDays: limit,
      });
    });
  });
  rows.sort((a, b) => a.daysLeft - b.daysLeft
    || a.plate.localeCompare(b.plate, "id")
    || a.type.localeCompare(b.type, "id"));
  return rows;
}

/** Afirmasi positif yang sama untuk seluruh hari dan berganti setiap tanggal. */
export function getDailyPositiveAffirmation(dateKey = "") {
  const dayNumber = dateKeyToDayNumber(dateKey);
  if (dayNumber === null) return POSITIVE_AFFIRMATIONS[0];
  const index = ((dayNumber % POSITIVE_AFFIRMATIONS.length) + POSITIVE_AFFIRMATIONS.length) % POSITIVE_AFFIRMATIONS.length;
  return POSITIVE_AFFIRMATIONS[index];
}

/* ---------------------------------------------------------------------
 * TO-DO LIST & PENGINGAT DEADLINE (khusus HRGA)
 * ------------------------------------------------------------------- */

function pad2(value) {
  return String(value).padStart(2, "0");
}

function dateKeyFromMs(ms) {
  if (!Number.isFinite(ms)) return "";
  // Konversi ke WIB lalu baca komponen UTC agar tidak terpengaruh zona waktu perangkat.
  const wib = new Date(ms + 7 * 3600000);
  return `${wib.getUTCFullYear()}-${pad2(wib.getUTCMonth() + 1)}-${pad2(wib.getUTCDate())}`;
}

export function normalizeTodoTime(value) {
  const match = String(value || "").trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return "";
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return "";
  return `${pad2(hour)}:${pad2(minute)}`;
}

/** Gabungkan tanggal "YYYY-MM-DD" dan jam "HH:mm" WIB menjadi ISO timestamp UTC. */
export function combineWibDateTime(dateKey, timeValue) {
  const text = String(dateKey || "").trim();
  const parsed = parseDateKey(text);
  const time = normalizeTodoTime(timeValue);
  if (!parsed || !time) return "";
  const date = new Date(`${text}T${time}:00+07:00`);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString();
}

export function todoId(todo = {}) {
  return String(todo?.id || todo?._docId || "").trim();
}

export function todoDueAt(todo = {}) {
  if (!todo || typeof todo !== "object") return "";
  const raw = todo.due_at ?? todo.dueAt ?? todo.deadline ?? "";
  if (raw) {
    let date = null;
    if (raw instanceof Date) date = raw;
    else if (typeof raw?.toDate === "function") date = raw.toDate();
    else date = new Date(raw);
    if (date && !Number.isNaN(date.getTime())) return date.toISOString();
  }
  return combineWibDateTime(
    todo.due_date || todo.dueDate || todo.tanggal || "",
    todo.due_time || todo.dueTime || todo.jam || ""
  );
}

export function validateTodoInput({ title = "", date = "", time = "", now = new Date() } = {}) {
  const cleanTitle = String(title ?? "").replace(/\s+/g, " ").trim();
  if (!cleanTitle) return { ok: false, error: "Judul to-do wajib diisi." };
  if (cleanTitle.length > TODO_TITLE_MAX_LENGTH) {
    return { ok: false, error: `Judul to-do maksimal ${TODO_TITLE_MAX_LENGTH} karakter.` };
  }
  const dateKey = String(date ?? "").trim();
  const parsedDate = parseDateKey(dateKey);
  if (!parsedDate) return { ok: false, error: "Tanggal deadline tidak valid." };
  const dueDate = `${parsedDate.year}-${pad2(parsedDate.month)}-${pad2(parsedDate.day)}`;
  const dueTime = normalizeTodoTime(time);
  if (!dueTime) return { ok: false, error: "Jam deadline tidak valid (format HH:mm)." };
  const dueAt = combineWibDateTime(dueDate, dueTime);
  const dueMs = new Date(dueAt).getTime();
  if (!Number.isFinite(dueMs)) return { ok: false, error: "Deadline tidak valid." };
  const nowDate = now instanceof Date ? now : new Date(now);
  if (!Number.isNaN(nowDate.getTime()) && dueMs <= nowDate.getTime()) {
    return { ok: false, error: "Deadline harus di masa depan." };
  }
  return { ok: true, value: { title: cleanTitle, dueDate, dueTime, dueAt } };
}

export function normalizeTodoRecord(todo = {}) {
  const object = todo && typeof todo === "object" ? todo : {};
  const dueAt = todoDueAt(object);
  let dueDate = normalizeDateOnly(object.due_date || object.dueDate || object.tanggal || "");
  let dueTime = normalizeTodoTime(object.due_time || object.dueTime || object.jam || "");
  if (dueAt) {
    const ms = new Date(dueAt).getTime();
    if (Number.isFinite(ms)) {
      if (!dueDate) dueDate = dateKeyFromMs(ms);
      if (!dueTime) {
        const wib = new Date(ms + 7 * 3600000);
        dueTime = `${pad2(wib.getUTCHours())}:${pad2(wib.getUTCMinutes())}`;
      }
    }
  }
  return {
    ...object,
    id: todoId(object),
    title: String(object.title ?? object.judul ?? "").replace(/\s+/g, " ").trim(),
    dueDate,
    dueTime,
    dueAt,
    done: object.done === true || object.selesai === true,
  };
}

export function isTodoDone(todo = {}) {
  return normalizeTodoRecord(todo).done;
}

export function isTodoOverdue(todo = {}, now = new Date()) {
  const item = normalizeTodoRecord(todo);
  if (item.done || !item.dueAt) return false;
  const nowDate = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(nowDate.getTime())) return false;
  return new Date(item.dueAt).getTime() < nowDate.getTime();
}

export function sortTodos(todos = []) {
  const timeOf = (value) => {
    const ms = new Date(value).getTime();
    return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
  };
  return (Array.isArray(todos) ? todos : [])
    .map(normalizeTodoRecord)
    .sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      if (!a.done) {
        const byDue = timeOf(a.dueAt) - timeOf(b.dueAt);
        if (byDue !== 0) return byDue;
      } else {
        const byCompleted = timeOf(b.completed_at || b.updated_at || b.dueAt) - timeOf(a.completed_at || a.updated_at || a.dueAt);
        if (byCompleted !== 0) return byCompleted;
      }
      return a.title.localeCompare(b.title, "id");
    });
}

export function todoReminderStorageKey(session = {}) {
  const raw = session?.uid || session?.username || session?.nik || session?.nama || "guest";
  const safe = String(raw).trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "_") || "guest";
  return `${TODO_REMINDER_STORAGE_PREFIX}${safe}`;
}

function readTodoReminderMap(session, storage) {
  const store = resolveStorage(storage);
  if (!store) return {};
  try {
    const raw = store.getItem(todoReminderStorageKey(session));
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function todoReminderMarker(todo = {}) {
  const item = normalizeTodoRecord(todo);
  const key = todoId(item) || item.title;
  if (!key || !item.dueAt) return null;
  return { key, marker: `${key}|${item.dueAt}` };
}

export function hasTodoReminderBeenSent(todo, session = {}, storage = null) {
  const info = todoReminderMarker(todo);
  if (!info) return false;
  const map = readTodoReminderMap(session, storage);
  return map[info.key] === info.marker;
}

export function markTodoReminderSent(todo, session = {}, storage = null) {
  const store = resolveStorage(storage);
  const info = todoReminderMarker(todo);
  if (!store || !info) return false;
  try {
    const map = readTodoReminderMap(session, store);
    map[info.key] = info.marker;
    store.setItem(todoReminderStorageKey(session), JSON.stringify(map));
    return true;
  } catch {
    return false;
  }
}

/**
 * To-do aktif yang deadline-nya sudah masuk jendela pengingat (default H-30 menit)
 * atau sudah terlewat, dan belum pernah dikirimi pengingat untuk deadline tsb.
 */
export function buildTodoReminderCandidates(todos = [], now = new Date(), {
  leadMinutes = TODO_REMINDER_LEAD_MINUTES,
  session = {},
  storage = null,
} = {}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(nowDate.getTime())) return [];
  const lead = Number.isFinite(Number(leadMinutes)) ? Number(leadMinutes) : TODO_REMINDER_LEAD_MINUTES;
  const seen = new Set();
  const rows = [];
  (Array.isArray(todos) ? todos : []).forEach((raw) => {
    const todo = normalizeTodoRecord(raw);
    if (todo.done || !todo.dueAt) return;
    const dueMs = new Date(todo.dueAt).getTime();
    if (!Number.isFinite(dueMs)) return;
    const diffMs = dueMs - nowDate.getTime();
    if (diffMs > lead * 60000) return;
    const dedupe = `${todoId(todo) || todo.title}|${todo.dueAt}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    if (hasTodoReminderBeenSent(todo, session, storage)) return;
    rows.push({
      todo,
      id: todoId(todo),
      title: todo.title,
      dueAt: todo.dueAt,
      dueMs,
      minutesUntilDue: Math.ceil(diffMs / 60000),
      overdue: diffMs < 0,
    });
  });
  rows.sort((a, b) => a.dueMs - b.dueMs);
  return rows;
}

export function buildTodoReminderNotification(todo = {}, now = new Date()) {
  const item = normalizeTodoRecord(todo);
  const dueMs = new Date(item.dueAt).getTime();
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowMs = nowDate.getTime();
  const minutes = Number.isFinite(dueMs) && Number.isFinite(nowMs)
    ? Math.ceil((dueMs - nowMs) / 60000)
    : null;
  let body = `Pengingat to-do: ${item.title || "Tanpa judul"}.`;
  if (minutes !== null && minutes < 0) {
    body = `Deadline sudah lewat ${Math.abs(minutes)} menit: ${item.title}. Segera selesaikan.`;
  } else if (minutes === 0) {
    body = `Deadline to-do "${item.title}" saat ini. Segera selesaikan.`;
  } else if (minutes !== null) {
    body = `Deadline to-do "${item.title}" dalam ${minutes} menit.`;
  }
  return {
    title: "Pengingat To-Do",
    body,
    tag: `morning-todo-${item.id || "todo"}`,
    link: "#dashboard",
  };
}

export function buildMorningBriefData({
  role = "",
  dateKey = "",
  employees = [],
  leaves = [],
  vehicles = [],
  todos = [],
} = {}) {
  const sections = getMorningBriefSections(role);
  const celebrations = sections.includes("celebrations")
    ? buildCelebrations(employees, dateKey)
    : { birthdays: [], anniversaries: [] };
  return {
    role: normalizeMorningBriefRole(role),
    dateKey,
    sections,
    leaveToday: sections.includes("leave") ? buildTodayLeaves(leaves, dateKey) : [],
    birthdays: celebrations.birthdays,
    anniversaries: celebrations.anniversaries,
    contractsDue: sections.includes("contracts") ? buildContractsDue(employees, dateKey) : [],
    vehicleRenewals: sections.includes("vehicles") ? buildVehicleRenewals(vehicles, dateKey) : [],
    affirmation: sections.includes("affirmation") ? getDailyPositiveAffirmation(dateKey) : "",
    todos: sections.includes("todos") ? sortTodos(todos) : [],
  };
}
