/**
 * =====================================================================
 * LEAVE-QUOTA-CONTEXT.MJS — Konteks tahun kuota cuti per tab modal
 * =====================================================================
 * - Tab Input Cuti Baru: kuota mengikuti tahun tanggal mulai cuti yang
 *   dipilih (mis. cuti Januari 2027 diinput Desember 2026 -> kuota 2027).
 * - Tab Riwayat Cuti / Edit Jatah Cuti / mode lihat saja: kuota mengikuti
 *   tahun hari ini (tanggal pengecekan), bukan tahun cuti yang terakhir
 *   diinput. Jadi saat mengecek di Desember 2026, ringkasan tetap 2026
 *   meskipun baru saja menginput cuti untuk 2027.
 *
 * Modul ini murni (tanpa dependensi browser) agar dapat dites otomatis.
 * =====================================================================
 */

function toValidDate(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (value && typeof value.toDate === "function") {
    try {
      const d = value.toDate();
      return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
    } catch {
      return null;
    }
  }
  if (typeof value === "string" && value.trim()) {
    const ymd = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (ymd) {
      const d = new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]));
      return Number.isNaN(d.getTime()) ? null : d;
    }
  }
  return null;
}

/**
 * Menentukan tahun kuota dan tanggal acuan perhitungan saldo cuti.
 *
 * @param {object} opts
 * @param {"input"|"riwayat"|"edit"|string} [opts.activeTab]
 * @param {Date|string|null} [opts.leaveDate] Tanggal mulai cuti yang dipilih di form input.
 * @param {Date} [opts.now] Tanggal pengecekan (default: hari ini).
 * @returns {{ targetYear: number, refDate: Date }}
 */
export function resolveLeaveQuotaContext({ activeTab = "riwayat", leaveDate = null, now = new Date() } = {}) {
  const today = toValidDate(now) || new Date();
  const parsedLeave = toValidDate(leaveDate);
  if (activeTab === "input" && parsedLeave) {
    return { targetYear: parsedLeave.getFullYear(), refDate: parsedLeave };
  }
  return { targetYear: today.getFullYear(), refDate: today };
}
