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
 * - Carryover yang sudah melewati batas kedaluwarsa (default 30 Juni tahun
 *   kuota, atau tanggal pada `cuti_akumulasi_expired` bila tahunnya sama)
 *   hangus: kuota dan sisa carryover menjadi 0 sehingga tidak bisa dipakai.
 *
 * Input manual HRD tetap dihormati:
 * - `jatah_cuti_akumulasi` + penanda `jatah_cuti_akumulasi_manual: true`
 *   (opsional `jatah_cuti_akumulasi_tahun`) mengunci kuota carryover untuk
 *   tahun tersebut.
 * - `sisa_cuti_tahun_lalu` menjadi basis manual HANYA bila riwayat cuti
 *   tahunan belum tersedia (fallback). Bila riwayat cuti tersedia, sisa
 *   cuti tahunan aktual tahun sebelumnya selalu menjadi dasar perhitungan.
 * - Penanda `jatah_cuti_akumulasi_manual: false` berarti kuota kembali
 *   dihitung otomatis (nilai tersimpan tidak dianggap manual).
 *
 * Modul murni (tanpa dependensi browser) agar dapat dites otomatis.
 * =====================================================================
 */
import { monthsSinceJoin } from "./leave-entitlement.mjs";

const YEAR_PATTERN = /\b(19|20)\d{2}\b/;
const MONTH_NAMES = {
  januari: 0, jan: 0,
  februari: 1, feb: 1,
  maret: 2, mar: 2,
  april: 3, apr: 3,
  mei: 4, may: 4,
  juni: 5, jun: 5,
  juli: 6, jul: 6,
  agustus: 7, agu: 7, agt: 7, aug: 7,
  september: 8, sep: 8, sept: 8,
  oktober: 9, okt: 9, oct: 9,
  november: 10, nov: 10,
  desember: 11, des: 11, dec: 11
};
const MONTH_LABELS = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember"
];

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

/** Membaca tanggal kedaluwarsa dari teks Indonesia/ISO, Date, atau Firestore Timestamp. */
export function parseExpiredDate(value) {
  if (value === undefined || value === null || value === "") return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : new Date(value.getTime());
  }
  if (typeof value === "object" && typeof value.toDate === "function") {
    try {
      const d = value.toDate();
      return d instanceof Date && !Number.isNaN(d.getTime()) ? new Date(d.getTime()) : null;
    } catch {
      return null;
    }
  }
  const text = String(value).trim();
  if (!text) return null;
  const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    const d = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const named = text.match(/^(\d{1,2})[\s/.-]+([A-Za-z]+)[\s/.-]+(\d{4})$/);
  if (named) {
    const month = MONTH_NAMES[named[2].toLowerCase()];
    if (month !== undefined) {
      const d = new Date(Number(named[3]), month, Number(named[1]));
      return Number.isNaN(d.getTime()) ? null : d;
    }
  }
  const dmy = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (dmy) {
    const d = new Date(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const parsed = Date.parse(text);
  return Number.isNaN(parsed) ? null : new Date(parsed);
}

/** Mengambil tahun dari teks tanggal kedaluwarsa, mis. "30 Juni 2027" -> 2027. */
export function parseExpiredYear(value) {
  if (value === undefined || value === null || value === "") return null;
  const date = parseExpiredDate(value);
  if (date) return date.getFullYear();
  const text = String(value).trim();
  if (!text) return null;
  const match = text.match(YEAR_PATTERN);
  if (match) return parseInt(match[0], 10);
  const n = Number(text);
  if (Number.isInteger(n) && n >= 1900 && n <= 2200) return n;
  return null;
}

/**
 * Batas kedaluwarsa carryover untuk satu tahun kuota.
 * Default sesuai SK: 30 Juni tahun kuota (mis. kuota 2026 hangus 30 Juni 2026,
 * kuota 2027 hangus 30 Juni 2027). Bila `cuti_akumulasi_expired` berisi tahun
 * yang sama dengan tahun kuota, tanggal kustom HRD dipakai.
 */
export function resolveCarryoverExpiry(emp = {}, targetYear) {
  const year = toIntegerOrNull(targetYear);
  if (year === null) return null;
  const parsed = parseExpiredDate(emp?.cuti_akumulasi_expired);
  let date;
  if (parsed && parsed.getFullYear() === year) {
    date = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate(), 23, 59, 59, 999);
  } else {
    date = new Date(year, 5, 30, 23, 59, 59, 999);
  }
  return {
    date,
    label: `${date.getDate()} ${MONTH_LABELS[date.getMonth()]} ${date.getFullYear()}`
  };
}

/** Apakah carryover untuk tahun kuota sudah kedaluwarsa pada tanggal acuan? */
export function isCarryoverExpired(emp = {}, targetYear, refDate = new Date()) {
  const expiry = resolveCarryoverExpiry(emp, targetYear);
  if (!expiry) return false;
  const ref = refDate instanceof Date ? refDate : (parseExpiredDate(refDate) || new Date(refDate));
  if (!ref || Number.isNaN(ref.getTime())) return false;
  return ref.getTime() > expiry.date.getTime();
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
 * @param {Date|string|number|null} [opts.refDate] Tanggal acuan pengecekan
 *   kedaluwarsa (mis. tanggal cuti yang dipilih atau hari ini). Bila kosong,
 *   dipakai akhir tahun `nowYear` agar hasil tetap deterministik.
 * @returns {{ jatahAkumulasi: number, source: string }}
 */
export function resolveCarryoverQuota({
  emp = {},
  targetYear,
  nowYear = new Date().getFullYear(),
  rate = 0,
  prevYearQuota = null,
  prevYearUsedTahunan = null,
  hasLeaveHistory = false,
  refDate = null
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

  // 0. Carryover yang sudah melewati tanggal kedaluwarsa hangus total, baik
  //    nilai otomatis, tersimpan, maupun kunci manual HRD. Tahun berikutnya
  //    tetap dihitung dari sisa cuti tahunan tahun sebelumnya (bukan dari
  //    carryover yang sudah hangus ini).
  const expiryRefDate = (refDate !== null && refDate !== undefined)
    ? refDate
    : new Date(currentYear, 11, 31, 23, 59, 59, 999);
  if (isCarryoverExpired(emp, year, expiryRefDate)) {
    return { jatahAkumulasi: 0, source: "expired" };
  }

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

  // 3. Otomatis dari sisa cuti tahunan tahun sebelumnya (sumber utama).
  //    Riwayat cuti aktual selalu menang atas angka lama `sisa_cuti_tahun_lalu`
  //    agar kuota 2027 = sisa cuti tahunan 2026 yang sebenarnya.
  const prevYear = year - 1;
  const quotaPrev = toNumberOrNull(prevYearQuota);
  const usedPrev = toNumberOrNull(prevYearUsedTahunan);
  if (prevYear <= currentYear && hasLeaveHistory && quotaPrev !== null && usedPrev !== null) {
    return {
      jatahAkumulasi: computeCarryoverFromLeftover(quotaPrev, usedPrev, safeRate),
      source: "auto"
    };
  }

  // 4. Fallback basis manual "Sisa Cuti Tahun Lalu" bila riwayat cuti belum
  //    tersedia (mis. pemanggil tanpa data MASTER_CUTI).
  if (manualBasis !== null && year === basisYear) {
    return {
      jatahAkumulasi: Math.max(0, Math.floor(Math.max(0, manualBasis) * safeRate)),
      source: "manual-basis"
    };
  }

  if (prevYear > currentYear) {
    // Tahun sebelumnya belum berjalan; carryover belum bisa ditentukan.
    return { jatahAkumulasi: 0, source: "future" };
  }

  // 5. Fallback untuk pemanggil tanpa riwayat cuti.
  if (flag !== false && explicit !== null && year === storedYear) {
    return { jatahAkumulasi: Math.max(0, explicit), source: "stored" };
  }
  return { jatahAkumulasi: 0, source: "none" };
}
