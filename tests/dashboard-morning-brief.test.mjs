import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  MORNING_BRIEF_ROLES,
  CONTRACT_DUE_WINDOW_DAYS,
  VEHICLE_DUE_WINDOW_DAYS,
  VEHICLE_SERVICE_DUE_WINDOW_DAYS,
  TODO_REMINDER_LEAD_MINUTES,
  TODO_REMINDER_STORAGE_PREFIX,
  POSITIVE_AFFIRMATIONS,
  normalizeMorningBriefRole,
  isMorningBriefRole,
  getMorningBriefSections,
  morningBriefDateKey,
  morningBriefStorageKey,
  isMorningBriefDismissed,
  markMorningBriefDismissed,
  resetMorningBriefDismissals,
  buildTodayLeaves,
  buildCelebrations,
  buildContractsDue,
  buildVehicleRenewals,
  getDailyPositiveAffirmation,
  buildMorningBriefData,
  normalizeTodoTime,
  combineWibDateTime,
  normalizeTodoRecord,
  validateTodoInput,
  sortTodos,
  isTodoOverdue,
  todoReminderStorageKey,
  hasTodoReminderBeenSent,
  markTodoReminderSent,
  buildTodoReminderCandidates,
  buildTodoReminderNotification,
} from "../js/dashboard-morning-brief.mjs";

function createMemoryStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem(key) { return store.has(key) ? store.get(key) : null; },
    setItem(key, value) { store.set(key, String(value)); },
    removeItem(key) { store.delete(key); },
    dump() { return Object.fromEntries(store.entries()); },
  };
}

test("morning brief untuk role HRD, HRGA, dan SUPERADMIN (termasuk founder)", () => {
  assert.deepEqual(MORNING_BRIEF_ROLES, ["HRD", "HRGA", "SUPERADMIN"]);
  assert.equal(isMorningBriefRole("HRD"), true);
  assert.equal(isMorningBriefRole("hrga"), true);
  assert.equal(isMorningBriefRole("  Hrga  "), true);
  assert.equal(isMorningBriefRole("SUPERADMIN"), true);
  assert.equal(isMorningBriefRole("superadmin"), true);
  assert.equal(isMorningBriefRole("GM"), false);
  assert.equal(isMorningBriefRole("KARYAWAN"), false);
  assert.equal(isMorningBriefRole(""), false);
  assert.equal(isMorningBriefRole(null), false);
  assert.equal(normalizeMorningBriefRole(" hrd "), "HRD");
});

test("popup HRD hanya memuat cuti & momen spesial, sedangkan HRGA & SUPERADMIN memuat semua bagian", () => {
  const allSections = ["leave", "celebrations", "contracts", "vehicles", "affirmation", "todos"];
  assert.deepEqual(getMorningBriefSections("HRD"), ["leave", "celebrations"]);
  assert.deepEqual(getMorningBriefSections("hrd"), ["leave", "celebrations"]);
  assert.deepEqual(getMorningBriefSections("HRGA"), allSections);
  assert.deepEqual(getMorningBriefSections("hrga"), allSections);
  assert.deepEqual(getMorningBriefSections("SUPERADMIN"), allSections);
  assert.deepEqual(getMorningBriefSections("superadmin"), allSections);
  assert.deepEqual(getMorningBriefSections(undefined), []);
});

test("tanggal acuan popup mengikuti WIB, bukan UTC perangkat", () => {
  assert.equal(morningBriefDateKey(new Date("2026-12-18T16:59:59Z")), "2026-12-18");
  assert.equal(morningBriefDateKey(new Date("2026-12-18T17:00:00Z")), "2026-12-19");
  assert.equal(morningBriefDateKey(new Date("2026-12-18T00:00:00+07:00")), "2026-12-18");
  assert.equal(morningBriefDateKey(new Date("invalid")), "");
});

test("cuti hari ini hanya memuat pengajuan disetujui yang mencakup tanggal acuan", () => {
  const records = [
    { nama_karyawan: "Andi", tanggal: "2026-12-17", tanggal_selesai: "2026-12-20", type_cuti: "Tahunan", status_final: "APPROVED", cabang: "Jakarta" },
    { nama_karyawan: "Andi", tanggal: "2026-12-17", tanggal_selesai: "2026-12-20", type_cuti: "Tahunan", status_final: "APPROVED", cabang: "Jakarta" },
    { nama_karyawan: "Budi", tanggal: "2026-12-18", tanggal_selesai: "2026-12-18", jenis_cuti: "Sakit", status: "APPROVED FINAL" },
    { nama_karyawan: "Citra", tanggal: "2026-12-18", tanggal_selesai: "2026-12-19", jenis_cuti: "Izin", status: "" },
    { nama_karyawan: "Dedi", tanggal: "2026-12-18", tanggal_selesai: "2026-12-18", status_final: "PENDING" },
    { nama_karyawan: "Eka", tanggal: "2026-12-18", tanggal_selesai: "2026-12-18", status: "DITOLAK" },
    { nama_karyawan: "Fajar", tanggal: "2026-12-18", tanggal_selesai: "2026-12-18", status: "BATAL" },
    { nama_karyawan: "Gita", tanggal: "2026-12-19", tanggal_selesai: "2026-12-20", status: "APPROVED" },
    { nama_karyawan: "Hana", tanggal: "2026-12-10", tanggal_selesai: "2026-12-12", status: "APPROVED" },
    { nama_karyawan: "Indra", tanggal_mulai: "2026-12-18", tanggal_akhir: "2026-12-20", status: "MENUNGGU ATASAN" },
    null,
    "bukan objek",
  ];

  const rows = buildTodayLeaves(records, "2026-12-18");
  assert.deepEqual(rows.map(row => row.name), ["Andi", "Budi", "Citra"]);
  assert.equal(rows[0].type, "Tahunan");
  assert.equal(rows[0].startDate, "2026-12-17");
  assert.equal(rows[0].endDate, "2026-12-20");
  assert.equal(rows[0].cabang, "Jakarta");
  assert.equal(rows[1].type, "Sakit");
  assert.equal(buildTodayLeaves(records, "2026-12-18").length, 3);
  assert.equal(buildTodayLeaves(records, "").length, 0);
  assert.equal(buildTodayLeaves(records, "2026-13-40").length, 0);
});

test("cuti dengan tanggal Timestamp / DD-MM-YYYY tetap terbaca pada hari yang benar", () => {
  const rows = buildTodayLeaves([
    {
      nama_karyawan: "Rina",
      tanggal: { toDate: () => new Date("2026-12-18T03:00:00+07:00") },
      tanggal_selesai: "18/12/2026",
      status: "APPROVED",
    },
  ], "2026-12-18");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].startDate, "2026-12-18");
  assert.equal(rows[0].endDate, "2026-12-18");
});

test("ulang tahun dan anniversary hanya untuk karyawan aktif pada tanggal acuan", () => {
  const employees = [
    { nama_karyawan: "Andi", tgl_lahir: "1990-12-18", tgl_join: "2020-12-18", cabang: "Jakarta" },
    { nama_karyawan: "Budi", tanggal_lahir: "1985-12-18", tanggal_join: "2015-12-18", cabang_penempatan: "Bandung" },
    { nama_karyawan: "Citra", tgl_lahir: "1995-12-19", tgl_join: "2021-12-19" },
    { nama_karyawan: "Dedi", tgl_lahir: "1990-12-18", tgl_join: "2026-12-18", aktif_tdk_aktif: "AKTIF" },
    { nama_karyawan: "Eka", tgl_lahir: "1990-12-18", tgl_join: "2020-12-18", aktif_tdk_aktif: "TIDAK AKTIF" },
    { nama_karyawan: "Fajar", tgl_lahir: "1990-12-18", tgl_join: "2020-12-18", status_karyawan: "RESIGN" },
    { nama_karyawan: "Gita", tgl_lahir: "1990-12-18", tgl_join: "2020-12-18", status_karyawan: "PHK" },
  ];

  const { birthdays, anniversaries } = buildCelebrations(employees, "2026-12-18");
  assert.deepEqual(birthdays.map(row => row.name), ["Andi", "Budi", "Dedi"]);
  assert.deepEqual(birthdays.map(row => row.age), [36, 41, 36]);
  assert.deepEqual(anniversaries.map(row => row.name), ["Budi", "Andi"]);
  assert.deepEqual(anniversaries.map(row => row.years), [11, 6]);
  assert.deepEqual(buildCelebrations(employees, ""), { birthdays: [], anniversaries: [] });
});

test("kontrak jatuh tempo memuat karyawan aktif non-permanen dalam 60 hari termasuk terlambat", () => {
  assert.equal(CONTRACT_DUE_WINDOW_DAYS, 60);
  const employees = [
    { nama_karyawan: "Andi", status_karyawan: "PKWT", kontrak_habis: "2026-12-25", jabatan: "Staff", cabang: "Jakarta", aktif_tdk_aktif: "AKTIF" },
    { nama_karyawan: "Budi", status_karyawan: "KONTRAK", kontrak_habis: "2026-12-18", aktif_tdk_aktif: "AKTIF" },
    { nama_karyawan: "Citra", status_karyawan: "PROBATION", tanggal_kontrak_berakhir: "2026-12-01", aktif_tdk_aktif: "AKTIF" },
    { nama_karyawan: "Dedi", status_karyawan: "PKWT", kontrak_habis: "2027-02-16", aktif_tdk_aktif: "AKTIF" },
    { nama_karyawan: "Eka", status_karyawan: "PKWT", kontrak_habis: "2027-02-17", aktif_tdk_aktif: "AKTIF" },
    { nama_karyawan: "Fajar", status_karyawan: "PKWTT", kontrak_habis: "2026-12-20", aktif_tdk_aktif: "AKTIF" },
    { nama_karyawan: "Gita", status_karyawan: "PKWT", kontrak_habis: "2026-12-20", aktif_tdk_aktif: "TIDAK AKTIF" },
    { nama_karyawan: "Hana", status_karyawan: "PKWT", aktif_tdk_aktif: "AKTIF" },
  ];

  const rows = buildContractsDue(employees, "2026-12-18");
  assert.deepEqual(rows.map(row => row.name), ["Citra", "Budi", "Andi", "Dedi"]);
  assert.deepEqual(rows.map(row => row.daysLeft), [-17, 0, 7, 60]);
  assert.equal(rows[2].jabatan, "Staff");
  assert.equal(rows[2].cabang, "Jakarta");
  assert.equal(rows[2].endDate, "2026-12-25");
  assert.equal(buildContractsDue(employees, "2026-12-18", { days: 7 }).length, 3);
});

test("jatuh tempo kendaraan memuat STNK, pajak 5 tahun, KIR (30 hari) dan service (14 hari)", () => {
  assert.equal(VEHICLE_DUE_WINDOW_DAYS, 30);
  assert.equal(VEHICLE_SERVICE_DUE_WINDOW_DAYS, 14);
  const vehicles = [
    { no_polisi: "B 1234 ABC", merk: "Toyota", tipe: "Avanza", tgl_kir: "2026-12-20", tgl_stnk_tahunan: "2027-01-17" },
    { no_polisi: "B 5678 DEF", merk: "Mitsubishi", tipe: "L300", tgl_kir: "2026-12-10", tgl_pajak_5thn: "2026-12-19", tgl_service_berikutnya: "2026-12-18" },
    { no_polisi: "B 9999 ZZZ", merk: "Isuzu", tipe: "Elf", tgl_stnk_tahunan: "2027-01-18", tgl_kir: "", tgl_service_berikutnya: "2027-01-02" },
    { plat_nomor: "B 7777 XYZ", merk: "Daihatsu", tipe: "Granmax", tanggal_stnk: "2026-12-18" },
  ];

  const rows = buildVehicleRenewals(vehicles, "2026-12-18");
  assert.deepEqual(rows.map(row => `${row.plate}|${row.type}`), [
    "B 5678 DEF|KIR",
    "B 5678 DEF|Jadwal Rutin Service",
    "B 5678 DEF|Pajak 5 Tahunan",
    "B 1234 ABC|KIR",
    "B 1234 ABC|STNK Tahunan",
  ]);
  assert.deepEqual(rows.map(row => row.daysLeft), [-8, 0, 1, 2, 30]);
  assert.equal(rows[3].name, "Toyota Avanza");
  assert.equal(rows[3].dueDate, "2026-12-20");
  assert.equal(buildVehicleRenewals(vehicles, "2026-12-18", { days: 2 }).length, 4);
  // Service memakai ambang 14 hari: kendaraan dengan service 15 hari lagi tidak masuk.
  const service15 = buildVehicleRenewals([{ no_polisi: "B 1", tgl_service_berikutnya: "2027-01-02" }], "2026-12-18");
  assert.equal(service15.length, 0);
});

test("afirmasi positif harian konsisten dan berganti setiap tanggal", () => {
  const first = getDailyPositiveAffirmation("2026-12-18");
  assert.equal(first, getDailyPositiveAffirmation("2026-12-18"));
  assert.ok(POSITIVE_AFFIRMATIONS.includes(first));
  assert.notEqual(first, getDailyPositiveAffirmation("2026-12-19"));
  const cycleDate = new Date(Date.UTC(2026, 11, 18 + POSITIVE_AFFIRMATIONS.length)).toISOString().slice(0, 10);
  assert.equal(getDailyPositiveAffirmation(cycleDate), first);
  const seen = new Set();
  for (let i = 0; i < POSITIVE_AFFIRMATIONS.length; i += 1) {
    const probe = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
    seen.add(getDailyPositiveAffirmation(probe));
  }
  assert.equal(seen.size, POSITIVE_AFFIRMATIONS.length);
  assert.equal(getDailyPositiveAffirmation(""), POSITIVE_AFFIRMATIONS[0]);
});

test("buildMorningBriefData: HRD hanya cuti & celebrations, HRGA memuat semuanya", () => {
  const employees = [
    { nama_karyawan: "Andi", tgl_lahir: "1990-12-18", tgl_join: "2020-12-18", status_karyawan: "PKWT", kontrak_habis: "2026-12-25", aktif_tdk_aktif: "AKTIF" },
  ];
  const leaves = [
    { nama_karyawan: "Budi", tanggal: "2026-12-18", tanggal_selesai: "2026-12-18", type_cuti: "Tahunan", status: "APPROVED" },
  ];
  const vehicles = [
    { no_polisi: "B 1 A", merk: "X", tipe: "Y", tgl_kir: "2026-12-20" },
    { no_polisi: "E 8599 BF", merk: "Mitsubishi", tipe: "L300", tgl_stnk_tahunan: "2026-10-14" },
    { no_polisi: "E 8267 AS", merk: "Isuzu", tipe: "Elf", tgl_stnk_tahunan: "2026-12-23" },
  ];
  const todos = [
    { id: "t1", title: "Kirim laporan", due_at: "2026-12-18T03:00:00.000Z", done: false },
  ];

  const hrd = buildMorningBriefData({ role: "hrd", dateKey: "2026-12-18", employees, leaves, vehicles, todos });
  assert.equal(hrd.leaveToday.length, 1);
  assert.equal(hrd.birthdays.length, 1);
  assert.equal(hrd.anniversaries.length, 1);
  assert.deepEqual(hrd.sections, ["leave", "celebrations"]);
  assert.equal(hrd.contractsDue.length, 0);
  assert.equal(hrd.vehicleRenewals.length, 0);
  assert.equal(hrd.affirmation, "");
  assert.equal(hrd.todos.length, 0);

  const hrga = buildMorningBriefData({ role: "HRGA", dateKey: "2026-12-18", employees, leaves, vehicles, todos });
  assert.equal(hrga.leaveToday.length, 1);
  assert.equal(hrga.contractsDue.length, 1);
  assert.equal(hrga.vehicleRenewals.length, 3);
  assert.ok(hrga.affirmation.length > 0);
  assert.equal(hrga.todos.length, 1);
  assert.equal(hrga.todos[0].title, "Kirim laporan");

  const superadmin = buildMorningBriefData({ role: "SUPERADMIN", dateKey: "2026-12-18", employees, leaves, vehicles, todos });
  assert.deepEqual(superadmin.sections, ["leave", "celebrations", "contracts", "vehicles", "affirmation", "todos"]);
  assert.ok(superadmin.affirmation.length > 0);
  assert.equal(superadmin.contractsDue.length, 1);
  assert.equal(superadmin.vehicleRenewals.length, 3);
  assert.equal(superadmin.todos.length, 1);
});

test("afirmasi pagi diletakkan paling atas di popup morning brief", () => {
  const js = fs.readFileSync("js/views/dashboard.js", "utf8");
  const start = js.indexOf("function renderMorningBriefBody");
  const end = js.indexOf("function openMorningBriefModal", start);
  assert.ok(start > -1 && end > start);
  const body = js.slice(start, end);
  const affirmationIdx = body.indexOf('sections.includes("affirmation")');
  const leaveIdx = body.indexOf('sections.includes("leave")');
  const celebrationsIdx = body.indexOf('sections.includes("celebrations")');
  const contractsIdx = body.indexOf('sections.includes("contracts")');
  const vehiclesIdx = body.indexOf('sections.includes("vehicles")');
  const todosIdx = body.indexOf('sections.includes("todos")');
  assert.ok(affirmationIdx > -1, "bagian afirmasi harus ada di popup");
  assert.ok(affirmationIdx < leaveIdx && affirmationIdx < celebrationsIdx && affirmationIdx < contractsIdx && affirmationIdx < vehiclesIdx && affirmationIdx < todosIdx);
});

test("penutupan popup tersimpan di memori per pengguna dan per tanggal WIB, reload memunculkan lagi", async () => {
  resetMorningBriefDismissals();
  const session = { uid: "u-123", nama: "Siti HRGA", role: "HRGA" };
  const dateKey = "2026-12-18";

  assert.equal(morningBriefStorageKey(session), "andela_morning_brief_v2_u-123");
  assert.equal(morningBriefStorageKey({ nama: "A B" }), "andela_morning_brief_v2_a_b");
  assert.equal(isMorningBriefDismissed(session, dateKey), false);
  assert.equal(markMorningBriefDismissed(session, dateKey), true);
  assert.equal(isMorningBriefDismissed(session, dateKey), true);
  assert.equal(isMorningBriefDismissed(session, "2026-12-19"), false);
  assert.equal(isMorningBriefDismissed({ uid: "u-456" }, dateKey), false);
  assert.equal(isMorningBriefDismissed(session, ""), false);
  assert.equal(markMorningBriefDismissed(session, ""), false);

  // Simulasi reload halaman: instance modul baru memiliki state memori kosong,
  // sehingga popup morning brief muncul lagi tanpa perlu hapus localStorage.
  const reloaded = await import(`../js/dashboard-morning-brief.mjs?reload=${Date.now()}`);
  assert.equal(reloaded.isMorningBriefDismissed(session, dateKey), false);
  resetMorningBriefDismissals();
});

test("status tutup popup tidak bergantung pada localStorage/sessionStorage", () => {
  const source = fs.readFileSync("js/dashboard-morning-brief.mjs", "utf8");
  assert.match(source, /const dismissedMorningBriefKeys = new Set\(\);/);
  const dismissalStart = source.indexOf("function morningBriefDismissalKey");
  const dismissalEnd = source.indexOf("export function resetMorningBriefDismissals");
  assert.ok(dismissalStart > -1 && dismissalEnd > dismissalStart, "blok dismissal popup harus ada");
  const dismissalSection = source.slice(dismissalStart, dismissalEnd);
  assert.match(dismissalSection, /export function isMorningBriefDismissed\(session, dateKey\)/);
  assert.match(dismissalSection, /export function markMorningBriefDismissed\(session, dateKey\)/);
  assert.doesNotMatch(dismissalSection, /localStorage|sessionStorage|getItem|setItem|resolveStorage/);
  // Pastikan panggilan popup di dashboard memakai API memori ini.
  const dashboard = fs.readFileSync("js/views/dashboard.js", "utf8");
  assert.match(dashboard, /isMorningBriefDismissed\(session, dateKey\)/);
  assert.match(dashboard, /markMorningBriefDismissed\(session, data\.dateKey\)/);
});

test("modal morning brief tidak dapat ditutup lewat X, backdrop, atau Escape", () => {
  const utils = fs.readFileSync("js/utils.js", "utf8");
  assert.match(utils, /let dismissible = true;/);
  assert.match(utils, /dismissible = options\.dismissible !== false;/);
  assert.match(utils, /const closeButtonHtml = dismissible/);
  assert.match(utils, /if \(dismissible\) \{/);
  assert.match(utils, /backdrop\.dataset\.dismissible = dismissible \? "true" : "false";/);
  assert.doesNotMatch(utils, /backdrop\.addEventListener\(["']keydown/);
});

test("dashboard memasang popup morning brief yang hanya ditutup tombol Sudah", () => {
  const js = fs.readFileSync("js/views/dashboard.js", "utf8");
  assert.match(js, /loadMorningBriefPopup\(container, session\)/);
  assert.match(js, /dismissible: false/);
  assert.match(js, /id="morning-brief-done"/);
  assert.match(js, />Sudah<\/button>/);
  assert.match(js, /doneButton\.onclick = \(\) => \{[\s\S]{0,160}markMorningBriefDismissed\(session, data\.dateKey\);[\s\S]{0,80}closeModal\(\);/);
  const markCalls = js.match(/markMorningBriefDismissed\(/g) || [];
  assert.equal(markCalls.length, 1);
  assert.match(js, /isMorningBriefRole\(session\?\.role\)/);
  assert.match(js, /isMorningBriefDismissed\(session, dateKey\)/);
});

test("validasi input to-do: judul wajib, tanggal & jam valid, deadline harus di masa depan", () => {
  const now = new Date("2026-12-18T02:00:00.000Z"); // 09:00 WIB
  assert.equal(normalizeTodoTime("9:5"), "");
  assert.equal(normalizeTodoTime("09:05"), "09:05");
  assert.equal(normalizeTodoTime("23:59:59"), "23:59");
  assert.equal(combineWibDateTime("2026-12-18", "09:00"), "2026-12-18T02:00:00.000Z");
  assert.equal(combineWibDateTime("2026-12-18", "25:00"), "");

  const ok = validateTodoInput({ title: "  Kirim   laporan ", date: "2026-12-18", time: "10:00", now });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.title, "Kirim laporan");
  assert.equal(ok.value.dueDate, "2026-12-18");
  assert.equal(ok.value.dueTime, "10:00");
  assert.equal(ok.value.dueAt, "2026-12-18T03:00:00.000Z");

  assert.equal(validateTodoInput({ title: "   ", date: "2026-12-18", time: "10:00", now }).ok, false);
  assert.equal(validateTodoInput({ title: "x".repeat(161), date: "2026-12-18", time: "10:00", now }).ok, false);
  assert.equal(validateTodoInput({ title: "A", date: "2026-13-40", time: "10:00", now }).ok, false);
  assert.equal(validateTodoInput({ title: "A", date: "2026-12-18", time: "99:00", now }).ok, false);
  assert.equal(validateTodoInput({ title: "A", date: "2026-12-18", time: "09:00", now }).ok, false);
  assert.equal(validateTodoInput({ title: "A", date: "2026-12-17", time: "10:00", now }).ok, false);
});

test("sort to-do: aktif urut deadline terdekat, selesai di bawah; overdue terdeteksi", () => {
  const now = new Date("2026-12-18T02:30:00.000Z");
  const rows = sortTodos([
    { id: "done", title: "Selesai", due_at: "2026-12-18T01:00:00.000Z", done: true },
    { id: "later", title: "Nanti", due_at: "2026-12-19T01:00:00.000Z", done: false },
    { id: "overdue", title: "Terlambat", due_at: "2026-12-18T01:00:00.000Z", done: false },
  ]);
  assert.deepEqual(rows.map(row => row.id), ["overdue", "later", "done"]);
  assert.equal(isTodoOverdue(rows[0], now), true);
  assert.equal(isTodoOverdue(rows[1], now), false);
  assert.equal(isTodoOverdue(rows[2], now), false);

  const normalized = normalizeTodoRecord({ id: "x", judul: " Dari due_date ", due_date: "2026-12-18", due_time: "10:30" });
  assert.equal(normalized.title, "Dari due_date");
  assert.equal(normalized.dueAt, "2026-12-18T03:30:00.000Z");
});

test("pengingat to-do hanya muncul dalam 30 menit sebelum deadline / terlewat dan terdedupe", () => {
  assert.equal(TODO_REMINDER_LEAD_MINUTES, 30);
  const storage = createMemoryStorage();
  const session = { uid: "u-1", role: "HRGA" };
  assert.equal(todoReminderStorageKey(session), `${TODO_REMINDER_STORAGE_PREFIX}u-1`);

  const now = new Date("2026-12-18T02:35:00.000Z"); // 09:35 WIB
  const todos = [
    { id: "due-soon", title: "Deadline dekat", due_at: "2026-12-18T03:00:00.000Z", done: false }, // 25 menit lagi
    { id: "later", title: "Masih lama", due_at: "2026-12-18T05:00:00.000Z", done: false },
    { id: "overdue", title: "Sudah lewat", due_at: "2026-12-18T02:00:00.000Z", done: false },
    { id: "done", title: "Selesai", due_at: "2026-12-18T02:45:00.000Z", done: true },
  ];

  const candidates = buildTodoReminderCandidates(todos, now, { session, storage });
  assert.deepEqual(candidates.map(item => item.id), ["overdue", "due-soon"]);
  assert.equal(candidates[0].overdue, true);
  assert.equal(candidates[1].minutesUntilDue, 25);

  const notif = buildTodoReminderNotification(candidates[1].todo, now);
  assert.equal(notif.title, "Pengingat To-Do");
  assert.match(notif.body, /25 menit/);
  assert.match(notif.body, /Deadline dekat/);

  assert.equal(hasTodoReminderBeenSent(todos[0], session, storage), false);
  assert.equal(markTodoReminderSent(todos[0], session, storage), true);
  assert.equal(markTodoReminderSent(todos[2], session, storage), true);
  assert.equal(hasTodoReminderBeenSent(todos[0], session, storage), true);
  const remaining = buildTodoReminderCandidates(todos, now, { session, storage });
  assert.deepEqual(remaining, []);

  // Deadline berubah -> dianggap pengingat baru.
  const rescheduled = { ...todos[0], due_at: "2026-12-18T03:10:00.000Z" };
  assert.equal(hasTodoReminderBeenSent(rescheduled, session, storage), false);

  // Storage rusak tidak melempar error.
  const brokenStorage = {
    getItem() { throw new Error("blocked"); },
    setItem() { throw new Error("blocked"); },
  };
  assert.equal(hasTodoReminderBeenSent(todos[0], session, brokenStorage), false);
  assert.equal(markTodoReminderSent(todos[0], session, brokenStorage), false);
  assert.equal(buildTodoReminderCandidates(todos, now, { session, storage: brokenStorage }).length, 2);
});
