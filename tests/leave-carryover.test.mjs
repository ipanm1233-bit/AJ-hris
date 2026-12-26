import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  getCarryoverRateFromMonths,
  getCarryoverRate,
  parseExpiredDate,
  parseExpiredYear,
  resolveCarryoverExpiry,
  isCarryoverExpired,
  getCarryoverManualFlag,
  computeCarryoverFromLeftover,
  resolveCarryoverQuota
} from "../js/leave-carryover.mjs";

const END_2027 = new Date(2027, 11, 31);
const SENIOR = { tanggal_join: "2018-03-01", jatah_cuti_tahunan: 12 };
const HELMI = {
  nama_karyawan: "HELMI PRASTIAN",
  nik: "1111012750",
  tanggal_join: "2010-11-11",
  status_karyawan: "PKWTT",
  jatah_cuti_tahunan: 16,
  jatah_cuti_khusus: 4,
  jatah_cuti_akumulasi: 0,
  sisa_cuti_tahun_lalu: 8,
  cuti_akumulasi_expired: "30 Juni 2027"
};

test("persentase carryover mengikuti masa kerja: <3 th 0%, 3-<5 th 50%, >=5 th 100%", () => {
  assert.equal(getCarryoverRateFromMonths(null), 0);
  assert.equal(getCarryoverRateFromMonths(35), 0);
  assert.equal(getCarryoverRateFromMonths(36), 0.5);
  assert.equal(getCarryoverRateFromMonths(59), 0.5);
  assert.equal(getCarryoverRateFromMonths(60), 1);
  assert.equal(getCarryoverRateFromMonths(120), 1);

  // ISO join date dibandingkan dengan akhir tahun kuota.
  assert.equal(getCarryoverRate({ tanggal_join: "2025-06-01" }, END_2027), 0);   // 2 th 6 bln
  assert.equal(getCarryoverRate({ tanggal_join: "2023-06-01" }, END_2027), 0.5); // 4 th 6 bln
  assert.equal(getCarryoverRate({ tanggal_join: "2018-03-01" }, END_2027), 1);   // 9 th 9 bln
  assert.equal(getCarryoverRate({}, END_2027), 0);
});

test("computeCarryoverFromLeftover menghitung sisa tahunan x persentase dan dibulatkan ke bawah", () => {
  assert.equal(computeCarryoverFromLeftover(12, 4, 1), 8);
  assert.equal(computeCarryoverFromLeftover(12, 4, 0.5), 4);
  assert.equal(computeCarryoverFromLeftover(7, 2.5, 0.5), 2);
  assert.equal(computeCarryoverFromLeftover(12, 12, 1), 0);
  assert.equal(computeCarryoverFromLeftover(12, 20, 1), 0);
  assert.equal(computeCarryoverFromLeftover(12, 0, 0), 0);
  assert.equal(computeCarryoverFromLeftover(14, 0, 1.5), 14); // rate dijepit maks 100%
  assert.equal(computeCarryoverFromLeftover("bukan-angka", 0, 1), 0);
});

test("parseExpiredYear membaca tahun kedaluwarsa dari teks/Date/Timestamp", () => {
  assert.equal(parseExpiredYear("30 Juni 2027"), 2027);
  assert.equal(parseExpiredYear("2028-06-30"), 2028);
  assert.equal(parseExpiredYear(new Date(2029, 5, 30)), 2029);
  assert.equal(parseExpiredYear({ toDate: () => new Date(2030, 5, 30) }), 2030);
  assert.equal(parseExpiredYear(""), null);
  assert.equal(parseExpiredYear(null), null);
  assert.equal(parseExpiredYear("tanpa tahun"), null);
});

test("parseExpiredDate, resolveCarryoverExpiry, dan isCarryoverExpired membaca batas kedaluwarsa", () => {
  const parsed = parseExpiredDate("30 Juni 2027");
  assert.equal(parsed.getFullYear(), 2027);
  assert.equal(parsed.getMonth(), 5);
  assert.equal(parsed.getDate(), 30);
  assert.equal(parseExpiredDate("2028-06-30").getFullYear(), 2028);
  assert.equal(parseExpiredDate("30/06/2029").getFullYear(), 2029);
  assert.equal(parseExpiredDate(""), null);

  // Default sesuai SK: 30 Juni tahun kuota.
  assert.equal(resolveCarryoverExpiry({}, 2026).label, "30 Juni 2026");
  // Tanggal kustom HRD dipakai bila tahunnya sama dengan tahun kuota.
  assert.equal(resolveCarryoverExpiry({ cuti_akumulasi_expired: "15 Mei 2027" }, 2027).label, "15 Mei 2027");
  // Tanggal untuk tahun lain (mis. siklus berikutnya) tidak menimpa tahun kuota ini.
  assert.equal(resolveCarryoverExpiry({ cuti_akumulasi_expired: "30 Juni 2027" }, 2026).label, "30 Juni 2026");

  const emp = { cuti_akumulasi_expired: "30 Juni 2026" };
  assert.equal(isCarryoverExpired(emp, 2026, new Date(2026, 5, 29, 23, 59, 59)), false);
  assert.equal(isCarryoverExpired(emp, 2026, new Date(2026, 5, 30, 23, 59, 59)), false);
  assert.equal(isCarryoverExpired(emp, 2026, new Date(2026, 6, 1, 0, 0, 0)), true);
  assert.equal(isCarryoverExpired(emp, 2026, "2026-12-26"), true);
});

test("getCarryoverManualFlag membedakan manual true / otomatis false / data lama null", () => {
  assert.equal(getCarryoverManualFlag({ jatah_cuti_akumulasi_manual: true }), true);
  assert.equal(getCarryoverManualFlag({ jatah_cuti_akumulasi_manual: false }), false);
  assert.equal(getCarryoverManualFlag({}), null);
  assert.equal(getCarryoverManualFlag({ jatah_akumulasi_manual: true }), true);
});

test("2027 otomatis dari sisa cuti tahunan 2026 (rate 100% / 50% / 0%)", () => {
  // Senior 9 tahun: sisa 2026 = 12 - 4 = 8 -> carryover 2027 = 8.
  const senior = resolveCarryoverQuota({
    emp: SENIOR,
    targetYear: 2027,
    nowYear: 2026,
    rate: getCarryoverRate(SENIOR, END_2027),
    prevYearQuota: 12,
    prevYearUsedTahunan: 4,
    hasLeaveHistory: true
  });
  assert.deepEqual(senior, { jatahAkumulasi: 8, source: "auto" });

  // Masa kerja 4,5 tahun: 50% x (12 - 5 = 7) = 3,5 -> dibulatkan ke bawah 3.
  const mid = { tanggal_join: "2023-06-01", jatah_cuti_tahunan: 12 };
  const middle = resolveCarryoverQuota({
    emp: mid,
    targetYear: 2027,
    nowYear: 2026,
    rate: getCarryoverRate(mid, END_2027),
    prevYearQuota: 12,
    prevYearUsedTahunan: 5,
    hasLeaveHistory: true
  });
  assert.deepEqual(middle, { jatahAkumulasi: 3, source: "auto" });

  // Masa kerja < 3 tahun: 0% walau sisa 12 hari.
  const junior = { tanggal_join: "2025-06-01", jatah_cuti_tahunan: 12 };
  const juniorResult = resolveCarryoverQuota({
    emp: junior,
    targetYear: 2027,
    nowYear: 2026,
    rate: getCarryoverRate(junior, END_2027),
    prevYearQuota: 12,
    prevYearUsedTahunan: 0,
    hasLeaveHistory: true
  });
  assert.equal(juniorResult.jatahAkumulasi, 0);
});

test("sisa_cuti_tahun_lalu hanya fallback; bila riwayat cuti tersedia sisa tahunan aktual yang menang", () => {
  const emp = {
    ...SENIOR,
    sisa_cuti_tahun_lalu: 3,
    jatah_cuti_akumulasi: 0,
    cuti_akumulasi_expired: "30 Juni 2027"
  };
  // Riwayat cuti tersedia: sisa tahunan aktual 2026 = 12 - 4 = 8 (bukan angka lama 3).
  const fromHistory = resolveCarryoverQuota({
    emp,
    targetYear: 2027,
    nowYear: 2026,
    rate: getCarryoverRate(emp, END_2027),
    prevYearQuota: 12,
    prevYearUsedTahunan: 4,
    hasLeaveHistory: true
  });
  assert.deepEqual(fromHistory, { jatahAkumulasi: 8, source: "auto" });

  // Tanpa riwayat cuti (fallback): basis manual sisa_cuti_tahun_lalu tetap dipakai.
  const fromBasis = resolveCarryoverQuota({
    emp,
    targetYear: 2027,
    nowYear: 2026,
    rate: getCarryoverRate(emp, END_2027),
    prevYearQuota: 12,
    prevYearUsedTahunan: null,
    hasLeaveHistory: false
  });
  assert.deepEqual(fromBasis, { jatahAkumulasi: 3, source: "manual-basis" });

  // Karyawan < 3 tahun tetap 0% meski basis manual terisi.
  const junior = {
    tanggal_join: "2025-06-01",
    jatah_cuti_tahunan: 12,
    sisa_cuti_tahun_lalu: 3,
    jatah_cuti_akumulasi: 0,
    cuti_akumulasi_expired: "30 Juni 2027"
  };
  assert.equal(
    resolveCarryoverQuota({
      emp: junior,
      targetYear: 2027,
      nowYear: 2026,
      rate: getCarryoverRate(junior, END_2027),
      prevYearQuota: 12,
      prevYearUsedTahunan: 0,
      hasLeaveHistory: true
    }).jatahAkumulasi,
    0
  );

  // Tanpa basis manual -> otomatis dari sisa tahunan 2026.
  const noBasis = { ...SENIOR, jatah_cuti_akumulasi: 0, cuti_akumulasi_expired: "30 Juni 2027" };
  const auto = resolveCarryoverQuota({
    emp: noBasis,
    targetYear: 2027,
    nowYear: 2026,
    rate: getCarryoverRate(noBasis, END_2027),
    prevYearQuota: 12,
    prevYearUsedTahunan: 4,
    hasLeaveHistory: true
  });
  assert.deepEqual(auto, { jatahAkumulasi: 8, source: "auto" });
});

test("angka akumulasi tersimpan > 0 lama dihormati untuk tahun kedaluwarsanya saja; 2028 kembali otomatis", () => {
  const emp = {
    ...SENIOR,
    jatah_cuti_akumulasi: 28,
    cuti_akumulasi_expired: "30 Juni 2027"
  };
  const stored = resolveCarryoverQuota({
    emp,
    targetYear: 2027,
    nowYear: 2026,
    rate: getCarryoverRate(emp, END_2027),
    prevYearQuota: 12,
    prevYearUsedTahunan: 2,
    hasLeaveHistory: true
  });
  assert.deepEqual(stored, { jatahAkumulasi: 28, source: "stored" });

  // Tahun berikutnya (2028) tidak mewarisi 28 hari; dihitung dari sisa 2027.
  const next = resolveCarryoverQuota({
    emp,
    targetYear: 2028,
    nowYear: 2028,
    refDate: new Date(2028, 0, 15),
    rate: getCarryoverRate(emp, new Date(2028, 11, 31)),
    prevYearQuota: 12,
    prevYearUsedTahunan: 3,
    hasLeaveHistory: true
  });
  assert.deepEqual(next, { jatahAkumulasi: 9, source: "auto" });
});

test("kunci manual HRD (jatah_cuti_akumulasi_manual) hanya berlaku untuk tahun yang dikunci", () => {
  const emp = {
    ...SENIOR,
    sisa_cuti_tahun_lalu: 3,
    jatah_cuti_akumulasi: 5,
    jatah_cuti_akumulasi_manual: true,
    jatah_cuti_akumulasi_tahun: 2027,
    cuti_akumulasi_expired: "30 Juni 2027"
  };
  const locked = resolveCarryoverQuota({
    emp,
    targetYear: 2027,
    nowYear: 2026,
    rate: 1,
    prevYearQuota: 12,
    prevYearUsedTahunan: 4,
    hasLeaveHistory: true
  });
  assert.deepEqual(locked, { jatahAkumulasi: 5, source: "manual" });

  // Kunci manual 0 juga dihormati (HRD sengaja menihilkan carryover).
  const lockedZero = { ...emp, jatah_cuti_akumulasi: 0, jatah_cuti_akumulasi_manual: true };
  assert.deepEqual(
    resolveCarryoverQuota({
      emp: lockedZero,
      targetYear: 2027,
      nowYear: 2026,
      rate: 1,
      prevYearQuota: 12,
      prevYearUsedTahunan: 4,
      hasLeaveHistory: true
    }),
    { jatahAkumulasi: 0, source: "manual" }
  );

  // Tahun 2028 tidak terkunci oleh nilai manual 2027 -> kembali otomatis.
  const next = resolveCarryoverQuota({
    emp,
    targetYear: 2028,
    nowYear: 2028,
    refDate: new Date(2028, 0, 15),
    rate: 1,
    prevYearQuota: 12,
    prevYearUsedTahunan: 2,
    hasLeaveHistory: true
  });
  assert.deepEqual(next, { jatahAkumulasi: 10, source: "auto" });
});

test("kasus HELMI PRASTIAN: carryover 2026 hangus setelah 30 Juni; 2027 = sisa tahunan 2026 (16 - 9 = 7), bukan basis lama 8", () => {
  const rate2027 = getCarryoverRate(HELMI, END_2027);
  assert.equal(rate2027, 1, "masa kerja > 5 tahun -> carryover 100%");

  // 2026: sebelum/saat 30 Juni 2026 masih berlaku (sisa tahunan 2025 = 16 - 0 = 16).
  const beforeExpiry = resolveCarryoverQuota({
    emp: HELMI,
    targetYear: 2026,
    nowYear: 2026,
    rate: 1,
    prevYearQuota: 16,
    prevYearUsedTahunan: 0,
    hasLeaveHistory: true,
    refDate: new Date(2026, 5, 30, 23, 59, 59)
  });
  assert.deepEqual(beforeExpiry, { jatahAkumulasi: 16, source: "auto" });

  // 2026: setelah 30 Juni 2026 hangus (bukan 16 / sisa 13.5 lagi).
  const afterExpiry = resolveCarryoverQuota({
    emp: HELMI,
    targetYear: 2026,
    nowYear: 2026,
    rate: 1,
    prevYearQuota: 16,
    prevYearUsedTahunan: 0,
    hasLeaveHistory: true,
    refDate: new Date(2026, 6, 1, 0, 0, 0)
  });
  assert.deepEqual(afterExpiry, { jatahAkumulasi: 0, source: "expired" });

  const todayCheck = resolveCarryoverQuota({
    emp: HELMI,
    targetYear: 2026,
    nowYear: 2026,
    rate: 1,
    prevYearQuota: 16,
    prevYearUsedTahunan: 0,
    hasLeaveHistory: true,
    refDate: new Date(2026, 11, 26)
  });
  assert.deepEqual(todayCheck, { jatahAkumulasi: 0, source: "expired" });

  // 2027: riwayat cuti 2026 tersedia -> sisa tahunan aktual 16 - 9 = 7 menang
  // atas sisa_cuti_tahun_lalu lama (8). Tanggal cuti Jan 2027 belum kedaluwarsa.
  const y2027 = resolveCarryoverQuota({
    emp: HELMI,
    targetYear: 2027,
    nowYear: 2026,
    rate: rate2027,
    prevYearQuota: 16,
    prevYearUsedTahunan: 9,
    hasLeaveHistory: true,
    refDate: new Date(2027, 0, 15)
  });
  assert.deepEqual(y2027, { jatahAkumulasi: 7, source: "auto" });

  // 2027: setelah 30 Juni 2027 hangus.
  const y2027Expired = resolveCarryoverQuota({
    emp: HELMI,
    targetYear: 2027,
    nowYear: 2027,
    rate: rate2027,
    prevYearQuota: 16,
    prevYearUsedTahunan: 9,
    hasLeaveHistory: true,
    refDate: new Date(2027, 6, 1)
  });
  assert.deepEqual(y2027Expired, { jatahAkumulasi: 0, source: "expired" });

  // 2028 berantai dari sisa cuti tahunan 2027 (16 - 4 = 12), bukan dari carryover hangus.
  const y2028 = resolveCarryoverQuota({
    emp: HELMI,
    targetYear: 2028,
    nowYear: 2027,
    rate: getCarryoverRate(HELMI, new Date(2028, 11, 31)),
    prevYearQuota: 16,
    prevYearUsedTahunan: 4,
    hasLeaveHistory: true,
    refDate: new Date(2028, 0, 10)
  });
  assert.deepEqual(y2028, { jatahAkumulasi: 12, source: "auto" });
});

test("kedaluwarsa juga menghanguskan kuota manual HRD dan angka tersimpan", () => {
  const locked = {
    ...SENIOR,
    jatah_cuti_akumulasi: 10,
    jatah_cuti_akumulasi_manual: true,
    jatah_cuti_akumulasi_tahun: 2026,
    cuti_akumulasi_expired: "30 Juni 2026"
  };
  const whileValid = resolveCarryoverQuota({
    emp: locked,
    targetYear: 2026,
    nowYear: 2026,
    rate: 1,
    prevYearQuota: 12,
    prevYearUsedTahunan: 0,
    hasLeaveHistory: true,
    refDate: new Date(2026, 5, 29)
  });
  assert.deepEqual(whileValid, { jatahAkumulasi: 10, source: "manual" });

  const expired = resolveCarryoverQuota({
    emp: locked,
    targetYear: 2026,
    nowYear: 2026,
    rate: 1,
    prevYearQuota: 12,
    prevYearUsedTahunan: 0,
    hasLeaveHistory: true,
    refDate: new Date(2026, 6, 1)
  });
  assert.deepEqual(expired, { jatahAkumulasi: 0, source: "expired" });

  // Tanpa riwayat cuti pun angka tersimpan tetap hangus setelah kedaluwarsa.
  const storedExpired = resolveCarryoverQuota({
    emp: locked,
    targetYear: 2026,
    nowYear: 2026,
    rate: 1,
    hasLeaveHistory: false,
    refDate: new Date(2026, 6, 1)
  });
  assert.deepEqual(storedExpired, { jatahAkumulasi: 0, source: "expired" });
});

test("penanda manual false mengembalikan ke hitungan otomatis dan mengabaikan angka tersimpan", () => {
  const emp = {
    ...SENIOR,
    jatah_cuti_akumulasi: 9,
    jatah_cuti_akumulasi_manual: false,
    cuti_akumulasi_expired: "30 Juni 2027"
  };
  const auto = resolveCarryoverQuota({
    emp,
    targetYear: 2027,
    nowYear: 2026,
    rate: 1,
    prevYearQuota: 12,
    prevYearUsedTahunan: 4,
    hasLeaveHistory: true
  });
  assert.deepEqual(auto, { jatahAkumulasi: 8, source: "auto" });
});

test("2028 dan tahun-tahun berikutnya berantai otomatis; tahun yang belum mungkin dihitung = 0", () => {
  // 2028 dihitung dari sisa tahunan 2027 saat tahun 2027 sudah berjalan.
  const emp = SENIOR;
  const y2028 = resolveCarryoverQuota({
    emp,
    targetYear: 2028,
    nowYear: 2027,
    rate: getCarryoverRate(emp, new Date(2028, 11, 31)),
    prevYearQuota: 12,
    prevYearUsedTahunan: 4,
    hasLeaveHistory: true
  });
  assert.deepEqual(y2028, { jatahAkumulasi: 8, source: "auto" });

  // 2029 belum bisa dihitung pada Desember 2026 (tahun 2028 belum berjalan).
  const future = resolveCarryoverQuota({
    emp,
    targetYear: 2029,
    nowYear: 2026,
    rate: 1,
    prevYearQuota: 12,
    prevYearUsedTahunan: 0,
    hasLeaveHistory: true
  });
  assert.equal(future.jatahAkumulasi, 0);
  assert.equal(future.source, "future");
});

test("pemanggil tanpa riwayat cuti memakai fallback angka tersimpan", () => {
  const emp = {
    ...SENIOR,
    jatah_cuti_akumulasi: 28,
    cuti_akumulasi_expired: "30 Juni 2027"
  };
  const fallback = resolveCarryoverQuota({
    emp,
    targetYear: 2027,
    nowYear: 2026,
    rate: 1,
    prevYearQuota: 12,
    prevYearUsedTahunan: null,
    hasLeaveHistory: false
  });
  assert.deepEqual(fallback, { jatahAkumulasi: 28, source: "stored" });

  const autoOff = { ...emp, jatah_cuti_akumulasi_manual: false };
  assert.deepEqual(
    resolveCarryoverQuota({
      emp: autoOff,
      targetYear: 2027,
      nowYear: 2026,
      rate: 1,
      prevYearQuota: 12,
      prevYearUsedTahunan: null,
      hasLeaveHistory: false
    }),
    { jatahAkumulasi: 0, source: "none" }
  );
});

test("integrasi getCalculatedJatahCuti & halaman cuti memakai carryover tahunan otomatis", () => {
  const utils = readFileSync(new URL("../js/utils.js", import.meta.url), "utf-8");
  assert.ok(
    utils.includes('import { resolveCarryoverQuota, getCarryoverRate } from "./leave-carryover.mjs";'),
    "utils.js wajib mengimpor helper carryover murni"
  );

  const fnStart = utils.indexOf("export function getCalculatedJatahCuti");
  const fnEnd = utils.indexOf("Daftar Hari Libur Nasional Indonesia", fnStart);
  const fn = utils.slice(fnStart, fnEnd);
  assert.ok(fn.includes("const prevYear = activeYear - 1"), "carryover dihitung per tahun kuota");
  assert.ok(fn.includes("prevYearUsedTahunan"), "pemakaian cuti tahunan tahun sebelumnya wajib dihitung");
  assert.ok(
    fn.includes('if (deduction.category === "Tahunan") prevYearUsedTahunan += deduction.count;'),
    "hanya pemakaian kategori Tahunan yang mengurangi sisa untuk carryover"
  );
  assert.ok(fn.includes("getCarryoverRate(emp, new Date(activeYear, 11, 31))"), "persentase memakai masa kerja akhir tahun kuota");
  assert.ok(fn.includes("resolveCarryoverQuota({"), "kuota carryover memakai helper murni");
  assert.ok(fn.includes("const carryoverRefDate = parsedRefDate"), "tanggal acuan kedaluwarsa wajib tersedia");
  assert.ok(fn.includes("refDate: carryoverRefDate"), "getCalculatedJatahCuti wajib meneruskan tanggal acuan untuk cek kedaluwarsa");
  assert.ok(!fn.includes("hasExplicitAkumulasi"), "angka akumulasi tersimpan tidak boleh memblokir carryover otomatis");

  // Hitungan saldo cetak wajib membawa riwayat cuti tahun sebelumnya.
  const histStart = utils.indexOf("export async function calculateLeaveHistoryBalances");
  const histEnd = utils.indexOf("export function generateStandardFormCutiHtml");
  const hist = utils.slice(histStart, histEnd);
  assert.ok(hist.includes("rYear !== targetYear && rYear !== targetYear - 1"), "riwayat MASTER_CUTI tahun lalu ikut diambil");
  assert.ok(hist.includes("pYear !== targetYear && pYear !== targetYear - 1"), "pengajuan tahun lalu ikut diambil");

  // Caller yang menampilkan saldo wajib mengirim riwayat cuti.
  const dashboard = readFileSync(new URL("../js/views/dashboard.js", import.meta.url), "utf-8");
  assert.ok(dashboard.includes("getCalculatedJatahCuti(kData, leaveRecords)"), "dashboard wajib mengirim riwayat cuti");
  const pengajuan = readFileSync(new URL("../js/views/pengajuan.js", import.meta.url), "utf-8");
  assert.ok(
    pengajuan.includes("getCalculatedJatahCuti(kData, snapC.docs.map(d => d.data()))"),
    "form pengajuan wajib mengirim riwayat cuti"
  );

  // Reset & edit manual memakai helper yang sama dan menandai input manual.
  const cuti = readFileSync(new URL("../js/views/cuti.js", import.meta.url), "utf-8");
  assert.ok(cuti.includes('import { getCarryoverRate, computeCarryoverFromLeftover } from "../leave-carryover.mjs";'));
  assert.ok(cuti.includes("jatah_cuti_akumulasi_manual: true"), "reset tahunan mengunci snapshot carryover untuk tahun target");
  assert.ok(cuti.includes("jatah_cuti_akumulasi_tahun: nextYear"), "kunci reset memakai tahun kuota berikutnya");
  assert.ok(cuti.includes("jatah_cuti_akumulasi_manual: false"), "ubah basis sisa tahun lalu mengembalikan ke otomatis");
  assert.ok(cuti.includes("sisa = getSisa(k, ctx.targetYear, ctx.refDate)"), "cek saldo memakai tanggal acuan tab agar carryover kedaluwarsa terdeteksi");

  const manajemenCuti = readFileSync(new URL("../js/views/manajemen-cuti.js", import.meta.url), "utf-8");
  assert.ok(manajemenCuti.includes("jatah_cuti_akumulasi_manual: true"));
  assert.ok(manajemenCuti.includes("jatah_cuti_akumulasi_tahun: nextYear"));
  assert.ok(manajemenCuti.includes("calculateCarryoverJatah(totalSisaUntukCarry, emp.tanggal_join, nextYearRef)"));

  const manajemenData = readFileSync(new URL("../js/views/manajemen-data.js", import.meta.url), "utf-8");
  assert.ok(manajemenData.includes("updatedData.jatah_cuti_akumulasi_manual = true"));
  assert.ok(manajemenData.includes("updatedData.jatah_cuti_akumulasi_manual = false"));
});
