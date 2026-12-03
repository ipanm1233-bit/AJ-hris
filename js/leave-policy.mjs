function normalized(value) {
  return String(value || "").trim().toLowerCase();
}

/**
 * Mode durasi pengajuan cuti yang dipilih saat input.
 * Jenis cuti tetap menentukan kategori pemotongan saldo, sedangkan mode ini
 * menentukan apakah pengajuan dihitung satu hari penuh atau setengah hari.
 */
export const LEAVE_DAY_MODE = Object.freeze({ FULL: "full", HALF: "half" });

export function normalizeLeaveDayMode(value) {
  const key = normalized(value);
  if (["half", "0.5", "setengah", "setengah hari", "half day"].includes(key)) return LEAVE_DAY_MODE.HALF;
  if (["full", "1", "1.0", "penuh", "hari penuh", "full day"].includes(key)) return LEAVE_DAY_MODE.FULL;
  return "";
}

/**
 * True bila konfigurasi jenis cuti secara historis sudah berupa cuti
 * setengah hari (multiplier 0.5 atau nama mengandung "setengah"/"1/2").
 * Jenis lama ini tetap dikunci setengah hari agar perilaku lama tidak berubah.
 */
export function isLegacyHalfDayLeave(config = {}) {
  const count = Number(config.count ?? config.jumlah_hari ?? config.multiplier);
  if (Number.isFinite(count) && count > 0 && count < 1) return true;
  if (config.isHalfDay || config.is_half_day) return true;
  const id = normalized(config.id || config.kode || config.code || config.type_cuti || config.jenis_cuti || config.kategori_cuti);
  const label = normalized(config.name || config.nama || config.label || config.type_cuti || config.jenis_cuti || config.kategori_cuti);
  return /(setengah|1\/2|half)/.test(`${id} ${label}`) || id === "ct-02";
}

/**
 * Tentukan mode durasi final. Pilihan eksplisit pengguna selalu menang;
 * bila belum dipilih, ikuti default jenis cuti (legacy half-day atau full day).
 */
export function resolveLeaveDayMode(value, config = {}) {
  const explicit = normalizeLeaveDayMode(value);
  if (explicit) return explicit;
  return isLegacyHalfDayLeave(config) ? LEAVE_DAY_MODE.HALF : LEAVE_DAY_MODE.FULL;
}

export function isDoctorCertifiedSickLeave(config = {}) {
  const id = normalized(config.id || config.kode || config.code).toUpperCase();
  const label = normalized(config.name || config.nama || config.label || config.type_cuti || config.jenis_cuti);
  const combined = `${normalized(id)} ${label}`;

  if (/tanpa\s+(surat|keterangan)\s+dokter/.test(combined)) return false;
  if (id === "S") return true;
  return /(sakit).*(dengan|dgn).*(surat|keterangan)\s+dokter/.test(combined)
    || /(surat|keterangan)\s+dokter/.test(combined);
}

export function isSickLeave(config = {}) {
  const id = normalized(config.id || config.kode || config.code).toUpperCase();
  const label = normalized(config.name || config.nama || config.label || config.type_cuti || config.jenis_cuti);
  return id === "S" || id === "S-" || /\bsakit\b/.test(label);
}

export function resolveEffectiveLeaveDeduction(config = {}) {
  if (isDoctorCertifiedSickLeave(config)) return "Tidak Dipotong";
  return config.potong || config.potong_jatah || "Tahunan";
}

export function isAlphaLeave(config = {}) {
  const id = normalized(config.id || config.kode || config.code || config.jenis_cuti).toUpperCase();
  const label = normalized(config.name || config.nama || config.label || config.type_cuti || config.jenis_cuti || config.kategori_cuti);
  return id === "A" || /^a\s*-/.test(label) || /\balfa\b|\bmangkir\b/.test(label);
}

export function isSalaryDeductionLeave(config = {}) {
  const id = normalized(config.id || config.kode || config.code || config.jenis_cuti).toUpperCase();
  const label = normalized(config.name || config.nama || config.label || config.type_cuti || config.jenis_cuti || config.kategori_cuti);
  return id === "C-" || id === "C-1/2" || /potong\s+gaji|unpaid/.test(label);
}
