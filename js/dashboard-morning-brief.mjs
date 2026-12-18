/**
 * =====================================================================
 * DASHBOARD-MORNING-BRIEF.MJS
 * =====================================================================
 * Logika murni (tanpa DOM/Firebase) untuk popup ringkasan pagi dashboard
 * role HRD & HRGA:
 * - Karyawan cuti / izin hari ini
 * - Ulang tahun & anniversary kerja hari ini
 * - Kontrak karyawan yang perlu diproses (khusus HRGA)
 * - Perpanjangan KIR & STNK kendaraan (khusus HRGA)
 * - Afirmasi positif harian (khusus HRGA)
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

export const MORNING_BRIEF_ROLES = Object.freeze(["HRD", "HRGA"]);
const ALL_MORNING_BRIEF_SECTIONS = Object.freeze([
  "leave",
  "celebrations",
  "contracts",
  "vehicles",
  "affirmation",
]);
export const MORNING_BRIEF_ROLE_SECTIONS = Object.freeze({
  HRD: ALL_MORNING_BRIEF_SECTIONS,
  HRGA: ALL_MORNING_BRIEF_SECTIONS,
});

export const CONTRACT_DUE_WINDOW_DAYS = 60;
export const VEHICLE_DUE_WINDOW_DAYS = 30;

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

export function isMorningBriefDismissed(session, dateKey, storage = null) {
  const store = resolveStorage(storage);
  if (!store || !dateKey) return false;
  try {
    return store.getItem(morningBriefStorageKey(session)) === dateKey;
  } catch {
    return false;
  }
}

export function markMorningBriefDismissed(session, dateKey, storage = null) {
  const store = resolveStorage(storage);
  if (!store || !dateKey) return false;
  try {
    store.setItem(morningBriefStorageKey(session), dateKey);
    return true;
  } catch {
    return false;
  }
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

/** Jatuh tempo perpanjangan KIR & STNK tahunan kendaraan (<= batas hari, termasuk terlambat). */
export function buildVehicleRenewals(vehicles = [], dateKey = "", { days = VEHICLE_DUE_WINDOW_DAYS } = {}) {
  const todayNumber = dateKeyToDayNumber(dateKey);
  if (todayNumber === null) return [];
  const limit = Number.isFinite(Number(days)) ? Number(days) : VEHICLE_DUE_WINDOW_DAYS;
  const fields = [
    { key: "tgl_stnk_tahunan", label: "STNK Tahunan" },
    { key: "tgl_kir", label: "KIR" },
  ];
  const rows = [];
  (Array.isArray(vehicles) ? vehicles : []).forEach((vehicle) => {
    if (!vehicle || typeof vehicle !== "object") return;
    const plate = String(vehicle.no_polisi || vehicle.plat_nomor || vehicle.nomor_polisi || "").trim() || "-";
    const name = `${vehicle.merk || ""} ${vehicle.tipe || ""}`.trim() || plate;
    fields.forEach((field) => {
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

export function buildMorningBriefData({
  role = "",
  dateKey = "",
  employees = [],
  leaves = [],
  vehicles = [],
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
  };
}
