import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  MORNING_BRIEF_ROLES,
  CONTRACT_DUE_WINDOW_DAYS,
  VEHICLE_DUE_WINDOW_DAYS,
  POSITIVE_AFFIRMATIONS,
  normalizeMorningBriefRole,
  isMorningBriefRole,
  getMorningBriefSections,
  morningBriefDateKey,
  morningBriefStorageKey,
  isMorningBriefDismissed,
  markMorningBriefDismissed,
  buildTodayLeaves,
  buildCelebrations,
  buildContractsDue,
  buildVehicleRenewals,
  getDailyPositiveAffirmation,
  buildMorningBriefData,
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

test("morning brief hanya untuk role HRD dan HRGA", () => {
  assert.deepEqual(MORNING_BRIEF_ROLES, ["HRD", "HRGA"]);
  assert.equal(isMorningBriefRole("HRD"), true);
  assert.equal(isMorningBriefRole("hrga"), true);
  assert.equal(isMorningBriefRole("  Hrga  "), true);
  assert.equal(isMorningBriefRole("SUPERADMIN"), false);
  assert.equal(isMorningBriefRole("GM"), false);
  assert.equal(isMorningBriefRole("KARYAWAN"), false);
  assert.equal(isMorningBriefRole(""), false);
  assert.equal(isMorningBriefRole(null), false);
  assert.equal(normalizeMorningBriefRole(" hrd "), "HRD");
});

test("popup HRD dan HRGA memuat seluruh bagian ringkasan pagi", () => {
  const allSections = ["leave", "celebrations", "contracts", "vehicles", "affirmation"];
  assert.deepEqual(getMorningBriefSections("HRD"), allSections);
  assert.deepEqual(getMorningBriefSections("hrd"), allSections);
  assert.deepEqual(getMorningBriefSections("HRGA"), allSections);
  assert.deepEqual(getMorningBriefSections("SUPERADMIN"), []);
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

test("perpanjangan kendaraan hanya memuat KIR dan STNK tahunan dalam 30 hari termasuk terlambat", () => {
  assert.equal(VEHICLE_DUE_WINDOW_DAYS, 30);
  const vehicles = [
    { no_polisi: "B 1234 ABC", merk: "Toyota", tipe: "Avanza", tgl_kir: "2026-12-20", tgl_stnk_tahunan: "2027-01-17" },
    { no_polisi: "B 5678 DEF", merk: "Mitsubishi", tipe: "L300", tgl_kir: "2026-12-10", tgl_pajak_5thn: "2026-12-19", tgl_service_berikutnya: "2026-12-18" },
    { no_polisi: "B 9999 ZZZ", merk: "Isuzu", tipe: "Elf", tgl_stnk_tahunan: "2027-01-18", tgl_kir: "" },
    { plat_nomor: "B 7777 XYZ", merk: "Daihatsu", tipe: "Granmax", tanggal_stnk: "2026-12-18" },
  ];

  const rows = buildVehicleRenewals(vehicles, "2026-12-18");
  assert.deepEqual(rows.map(row => `${row.plate}|${row.type}`), [
    "B 5678 DEF|KIR",
    "B 1234 ABC|KIR",
    "B 1234 ABC|STNK Tahunan",
  ]);
  assert.deepEqual(rows.map(row => row.daysLeft), [-8, 2, 30]);
  assert.equal(rows[1].name, "Toyota Avanza");
  assert.equal(rows[1].dueDate, "2026-12-20");
  assert.equal(buildVehicleRenewals(vehicles, "2026-12-18", { days: 2 }).length, 2);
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

test("buildMorningBriefData role HRD juga memuat kontrak, kendaraan, dan afirmasi", () => {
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

  const hrd = buildMorningBriefData({ role: "hrd", dateKey: "2026-12-18", employees, leaves, vehicles });
  assert.equal(hrd.leaveToday.length, 1);
  assert.equal(hrd.birthdays.length, 1);
  assert.equal(hrd.anniversaries.length, 1);
  assert.equal(hrd.contractsDue.length, 1);
  assert.equal(hrd.contractsDue[0].name, "Andi");
  assert.equal(hrd.vehicleRenewals.length, 3);
  assert.ok(hrd.affirmation.length > 0);

  const hrga = buildMorningBriefData({ role: "HRGA", dateKey: "2026-12-18", employees, leaves, vehicles });
  assert.equal(hrga.leaveToday.length, 1);
  assert.equal(hrga.contractsDue.length, 1);
  assert.equal(hrga.vehicleRenewals.length, 3);
  assert.ok(hrga.affirmation.length > 0);
});

test("penutupan popup tersimpan per pengguna dan per tanggal WIB", () => {
  const storage = createMemoryStorage();
  const session = { uid: "u-123", nama: "Siti HRGA", role: "HRGA" };
  const dateKey = "2026-12-18";

  assert.equal(morningBriefStorageKey(session), "andela_morning_brief_v2_u-123");
  assert.equal(morningBriefStorageKey({ nama: "A B" }), "andela_morning_brief_v2_a_b");
  assert.equal(isMorningBriefDismissed(session, dateKey, storage), false);
  assert.equal(markMorningBriefDismissed(session, dateKey, storage), true);
  assert.equal(isMorningBriefDismissed(session, dateKey, storage), true);
  assert.equal(isMorningBriefDismissed(session, "2026-12-19", storage), false);
  assert.equal(isMorningBriefDismissed({ uid: "u-456" }, dateKey, storage), false);
  assert.equal(isMorningBriefDismissed(session, "", storage), false);
  assert.equal(markMorningBriefDismissed(session, "", storage), false);
});

test("penyimpanan localStorage yang gagal tidak membuat popup error", () => {
  const brokenStorage = {
    getItem() { throw new Error("blocked"); },
    setItem() { throw new Error("blocked"); },
  };
  const session = { uid: "u-1" };
  assert.equal(isMorningBriefDismissed(session, "2026-12-18", brokenStorage), false);
  assert.equal(markMorningBriefDismissed(session, "2026-12-18", brokenStorage), false);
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
