/**
 * =====================================================================
 * LEAVE-CARRYOVER.MJS -- Perhitungan cuti akumulasi (carryover) per tahun
 * =====================================================================
 * Ketentuan SK No.018/HRGA-AJ/XII/2024:
 * - Sisa cuti tahunan tahun sebelumnya dibawa ke tahun berikutnya dengan
 *   persentase berdasarkan masa kerja:
 *     0 s/d < 3 tahun  : 0%
 *     3 s/d < 5 tahun  : 50%
 *     5 tahun ke atas  : 100%
 * - Kuota cuti akumulasi untuk tahun 2027 dan tahun-tahun berikutnya
 *   dihitung otomatis dari sisa cuti tahunan tahun sebelumnya
 *   (jatah tahunan - pemakaian cuti tahunan) sehingga langsung terupdate
 *   mengikuti riwayat cuti terbaru tanpa perlu klik reset tahunan.
 *
 * Input manual HRD tetap dihormati:
 * - `jatah_cuti_akumulasi` + penanda `jatah_cuti_akumulasi_manual: true`
 *   (opsional `jatah_cuti_akumulasi_tahun`) mengunci kuota carryover untuk
 *   tahun tersebut.
 * - `sisa_cuti_tahun_lalu` menjadi basis manual untuk tahun yang ditunjukkan
 *   `cuti_akumulasi_expired` (atau tahun berjalan bila tanggal kosong).
 * - Penanda `jatah_cuti_akumulasi_manual: false` berarti kuota kembali
 *   dihitung otomatis (nilai tersimpan tidak dianggap manual).
 *
 * Modul murni (tanpa dependensi browser) agar dapat dites otomatis.
 * =====================================================================
 */
import { monthsSinceJoin } from "./leave-entitlement.mjs";

const YEAR_PATTERN = /\b(19|20)\d{2}\b/;

function toNumberOrNull(value) {
  if (value === undefined || value === null || value === "") return null;
  const n = typeof value === "number" ? value : Number(String(value).trim().replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

function toIntegerOrNull(value) {
  const n = toNumberOrNull(value);
  if (n === null) return null;
  return Number.isInteger(n) ? n : Math.trunc(n);
}

/** Persentase carryover berdasarkan jumlah bulan masa kerja. */
export function getCarryoverRateFromMonths(months) {
  if (months === null || months === undefined) return 0;
  const m = Number(months);
  if (!Number.isFinite(m)) return 0;
  if (m >= 60) return 1;
  if (m >= 36) return 0.5;
  return 0;
}

/** Persentase carryover berdasarkan tanggal join karyawan pada tanggal acuan. */
export function getCarryoverRate(emp = {}, refDate = new Date()) {
  return getCarryoverRateFromMonths(monthsSinceJoin(emp, refDate));
}

/** Mengambil tahun dari teks tanggal kedaluwarsa, mis. "30 Juni 2027" -> 2027. */
export function parseExpiredYear(value) {
  if (value === undefined || value === null || value === "") return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.getFullYear();
  }
  if (typeof value === "object" && typeof value.toDate === "function") {
    try {
      const d = value.toDate();
      return d instanceof Date && !Number.isNaN(d.getTime()) ? d.getFullYear() : null;
    } catch {
      return null;
    }
  }
  const text = String(value).trim();
  if (!text) return null;
  const match = text.match(YEAR_PATTERN);
  if (match) return parseInt(match[0], 10);
  const n = Number(text);
  if (Number.isInteger(n) && n >= 1900 && n <= 2200) return n;
  return null;
}

/**
 * Penanda manual jatah akumulasi:
 * true  -> HRD mengunci angka jatah_cuti_akumulasi secara manual
 * false -> HRD mengembalikan ke perhitungan otomatis
 * null  -> data lama (belum ada penanda)
 */
export function getCarryoverManualFlag(emp = {}) {
  const raw = emp?.jatah_cuti_akumulasi_manual ?? emp?.jatah_akumulasi_manual;
  if (raw === true || raw === "true") return true;
  if (raw === false || raw === "false") return false;
  return null;
}

/** Menghitung carryover dari sisa cuti tahunan tahun sebelumnya. */
export function computeCarryoverFromLeftover(prevYearQuota, prevYearUsedTahunan, rate) {
  const quota = Number(prevYearQuota);
  const used = Number(prevYearUsedTahunan);
  const safeRate = Number(rate);
  if (!Number.isFinite(quota) || !Number.isFinite(used) || !Number.isFinite(safeRate)) return 0;
  const leftover = Math.max(0, quota - used);
  const clampedRate = Math.min(1, Math.max(0, safeRate));
  return Math.max(0, Math.floor(leftover * clampedRate));
}

/**
 * Menentukan kuota cuti akumulasi (carryover) untuk satu tahun kuota.
 *
 * @param {object} opts
 * @param {object} [opts.emp] Data karyawan (master karyawan).
 * @param {number|string} opts.targetYear Tahun kuota cuti.
 * @param {number} [opts.nowYear] Tahun kalender hari ini.
 * @param {number} [opts.rate] Persentase carryover (0 | 0.5 | 1).
 * @param {number|null} [opts.prevYearQuota] Jatah cuti tahunan tahun sebelumnya.
 * @param {number|null} [opts.prevYearUsedTahunan] Pemakaian cuti tahunan tahun sebelumnya.
 * @param {boolean} [opts.hasLeaveHistory] Apakah data riwayat cuti tersedia.
 * @returns {{ jatahAkumulasi: number, source: string }}
 */
export function resolveCarryoverQuota({
  emp = {},
  targetYear,
  nowYear = new Date().getFullYear(),
  rate = 0,
  prevYearQuota = null,
  prevYearUsedTahunan = null,
  hasLeaveHistory = false
} = {}) {
  const year = toIntegerOrNull(targetYear);
  if (year === null) return { jatahAkumulasi: 0, source: "none" };

  const safeRate = Number.isFinite(Number(rate)) ? Math.min(1, Math.max(0, Number(rate))) : 0;
  const currentYear = toIntegerOrNull(nowYear) ?? new Date().getFullYear();
  const expiredYear = parseExpiredYear(emp?.cuti_akumulasi_expired);
  const explicit = toNumberOrNull(emp?.jatah_cuti_akumulasi ?? emp?.jatah_akumulasi);
  const flag = getCarryoverManualFlag(emp);
  const manualBasis = toNumberOrNull(emp?.sisa_cuti_tahun_lalu);

  const storedYear = expiredYear ?? currentYear;
  const basisYear = expiredYear ?? currentYear;
  const manualYear = toIntegerOrNull(emp?.jatah_cuti_akumulasi_tahun) ?? storedYear;

  // 1. Kuota manual HRD yang dikunci untuk tahun kuota yang bersangkutan.
  if (flag === true && explicit !== null && year === manualYear) {
    return { jatahAkumulasi: Math.max(0, explicit), source: "manual" };
  }

  // 2. Data lama tanpa penanda manual: angka tersimpan > 0 dianggap kuota
  //    manual untuk tahun siklusnya (cuti_akumulasi_expired). Nilai 0 tidak
  //    dianggap override agar basis manual / hitungan otomatis tetap jalan.
  if (flag === null && explicit !== null && explicit > 0 && year === storedYear) {
    return { jatahAkumulasi: explicit, source: "stored" };
  }

  // 3. Basis manual "Sisa Cuti Tahun Lalu" untuk siklus yang sedang disiapkan.
  if (manualBasis !== null && year === basisYear) {
    return {
      jatahAkumulasi: Math.max(0, Math.floor(Math.max(0, manualBasis) * safeRate)),
      source: "manual-basis"
    };
  }

  // 4. Otomatis dari sisa cuti tahunan tahun sebelumnya.
  const prevYear = year - 1;
  if (prevYear > currentYear) {
    // Tahun sebelumnya belum berjalan; carryover belum bisa ditentukan.
    return { jatahAkumulasi: 0, source: "future" };
  }
  const quotaPrev = toNumberOrNull(prevYearQuota);
  const usedPrev = toNumberOrNull(prevYearUsedTahunan);
  if (hasLeaveHistory && quotaPrev !== null && usedPrev !== null) {
    return {
      jatahAkumulasi: computeCarryoverFromLeftover(quotaPrev, usedPrev, safeRate),
      source: "auto"
    };
  }

  // 5. Fallback untuk pemanggil tanpa riwayat cuti.
  if (flag !== false && explicit !== null && year === storedYear) {
    return { jatahAkumulasi: Math.max(0, explicit), source: "stored" };
  }
  return { jatahAkumulasi: 0, source: "none" };
}
