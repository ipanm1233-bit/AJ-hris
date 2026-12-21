import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  isPermanentEmployee,
  monthsSinceJoin,
  getAutoJatahTahunan,
  resolveJatahTahunan,
  hasManualJatahTahunan,
  describeAnnualLeaveTier
} from "../js/leave-entitlement.mjs";
import { resolveLeaveQuotaContext } from "../js/leave-quota-context.mjs";

const REF = new Date(2026, 9, 17); // 17 Oktober 2026 (tanggal tetap agar tes deterministik)

function empAt(monthsAgo, extra = {}) {
  // tanggal_join DMY + bulan relative thn REF, memvalidasi parser "DD/MM/YYYY"
  const d = new Date(REF.getFullYear(), REF.getMonth() - monthsAgo, 17);
  const dmy = `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
  return { tanggal_join: dmy, ...extra };
}

test("bulan kerja 1-3 (probation / kontrak pertama) belum berhak cuti tahunan", () => {
  assert.equal(getAutoJatahTahunan(empAt(0), REF), 0);
  assert.equal(getAutoJatahTahunan(empAt(1), REF), 0);
  assert.equal(getAutoJatahTahunan(empAt(2), REF), 0);
  assert.equal(getAutoJatahTahunan(empAt(3), REF), 0);
});

test("bulan ke-4 langsung mendapat 3 hari, lalu +1 hari tiap bulan", () => {
  assert.equal(getAutoJatahTahunan(empAt(4), REF), 3);   // bulan kerja ke-4
  assert.equal(getAutoJatahTahunan(empAt(5), REF), 4);   // bulan ke-5
  assert.equal(getAutoJatahTahunan(empAt(7), REF), 6);   // bulan ke-7
  assert.equal(getAutoJatahTahunan(empAt(10), REF), 9);  // bulan ke-10
  assert.equal(getAutoJatahTahunan(empAt(11), REF), 10); // bulan ke-11
});

test("masa kerja >= 1 tahun mendapat jatah penuh 12 hari", () => {
  assert.equal(getAutoJatahTahunan(empAt(12), REF), 12);
  assert.equal(getAutoJatahTahunan(empAt(24), REF), 12);
  assert.equal(getAutoJatahTahunan(empAt(60), REF), 12);
});

test("cuti penghargaan masa kerja tetap berlaku (6/8/10/11 tahun)", () => {
  assert.equal(getAutoJatahTahunan(empAt(72), REF), 13);
  assert.equal(getAutoJatahTahunan(empAt(96), REF), 14);
  assert.equal(getAutoJatahTahunan(empAt(120), REF), 15);
  assert.equal(getAutoJatahTahunan(empAt(132), REF), 16);
});

test("karyawan tetap (PKWTT/KARTAP/TETAP) langsung 12 hari setelah bulan ke-3", () => {
  assert.equal(isPermanentEmployee({ status_karyawan: "PKWTT (Karyawan Tetap)" }), true);
  assert.equal(isPermanentEmployee({ status_karyawan: "KARTAP" }), true);
  assert.equal(isPermanentEmployee({ status: "Tetap" }), true);
  assert.equal(isPermanentEmployee({ status_karyawan: "PKWT" }), false);

  assert.equal(getAutoJatahTahunan(empAt(5, { status_karyawan: "PKWTT" }), REF), 12);
  // bulan 1-3 tetap belum berhak, apapun statusnya (aturan karyawan baru)
  assert.equal(getAutoJatahTahunan(empAt(2, { status_karyawan: "PKWTT" }), REF), 0);
});

test("tanggal_join ISO & Firestore Timestamp tetap terbaca; tanpa join = jatah standar", () => {
  // 17 Sep 2026 -> 17 Okt 2026 = 1 bulan penuh (masa kerja 1-3 bulan: belum berhak)
  assert.equal(getAutoJatahTahunan({ tanggal_join: "2026-09-17" }, REF), 0);
  assert.equal(getAutoJatahTahunan({ tanggal_join: { toDate: () => new Date(2026, 6, 17) } }, REF), 0);
  assert.equal(getAutoJatahTahunan({ tanggal_join: "2025-09-17" }, REF), 12);
  assert.equal(getAutoJatahTahunan({}, REF), 12);
  assert.equal(monthsSinceJoin({ tanggal_join: "bukan-tanggal" }, REF), null);
});

test("describeAnnualLeaveTier mengklasifikasikan NONE / GROWING / FULL", () => {
  assert.equal(describeAnnualLeaveTier(empAt(2), REF).tier, "NONE");
  assert.equal(describeAnnualLeaveTier(empAt(6), REF).tier, "GROWING");
  assert.equal(describeAnnualLeaveTier(empAt(12), REF).tier, "FULL");
  assert.equal(describeAnnualLeaveTier(empAt(6, { status_karyawan: "KARTAP" }), REF).tier, "FULL");
});

test("jatah karyawan belum setahun mengikuti aturan bertahap; kuota lama tidak menahan", () => {
  // Bulan ke-6 -> auto 5 hari.
  const growing = empAt(6);
  const probation = empAt(2);
  assert.equal(getAutoJatahTahunan(growing, REF), 5);

  // Nilai eksplisit lama (mis. default 12) tanpa penanda manual diabaikan:
  // karyawan < 1 tahun selalu mengikuti jatah bertahap otomatis.
  assert.equal(resolveJatahTahunan(growing, 12, REF), 5);
  assert.equal(resolveJatahTahunan(growing, 3, REF), 5);
  assert.equal(resolveJatahTahunan(growing, "8", REF), 5);
  assert.equal(resolveJatahTahunan(probation, 12, REF), 0);

  // Tanpa kuota eksplisit -> murni otomatis.
  assert.equal(resolveJatahTahunan(growing, null, REF), 5);
  assert.equal(resolveJatahTahunan(growing, "", REF), 5);

  // Kuota manual HRD (ditandai) selalu dihormati apa adanya: bisa lebih tinggi
  // maupun lebih rendah dari auto, dan tidak kembali ke 12 / nilai auto.
  const manual = empAt(6, { jatah_cuti_tahunan_manual: true });
  assert.equal(hasManualJatahTahunan(growing), false);
  assert.equal(hasManualJatahTahunan(manual), true);
  assert.equal(resolveJatahTahunan(manual, 12, REF), 12);
  assert.equal(resolveJatahTahunan(manual, 8, REF), 8);
  assert.equal(resolveJatahTahunan(manual, 2, REF), 2);
  assert.equal(resolveJatahTahunan(manual, null, REF), 5);

  // Sudah genap 1 tahun: kuota eksplisit tetap dihormati (mis. penyesuaian HRD).
  const full = empAt(12);
  assert.equal(resolveJatahTahunan(full, 10, REF), 10);
  assert.equal(resolveJatahTahunan(full, null, REF), 12);

  // Karyawan tetap langsung berhak 12 hari sejak bulan ke-4.
  const permanent = empAt(6, { status_karyawan: "PKWTT" });
  assert.equal(resolveJatahTahunan(permanent, 2, REF), 12);
});

test("utils.js & formulir cuti memakai aturan masa kerja baru", () => {
  const utils = readFileSync(new URL("../js/utils.js", import.meta.url), "utf-8");
  assert.ok(
    utils.includes("getAutoJatahTahunan"),
    "getCalculatedJatahCuti harus memakai aturan otomatis dari leave-entitlement.mjs"
  );
  assert.ok(
    utils.includes("resolveJatahTahunan"),
    "kuota terkunci tidak boleh menahan kenaikan masa kerja karyawan yang belum setahun"
  );

  const form = readFileSync(new URL("../js/views/pengajuan-cuti.js", import.meta.url), "utf-8");
  assert.ok(form.includes("monthsSinceJoin"), "Form cuti wajib memiliki gate masa kerja bulan ke-4");

  const banner = readFileSync(new URL("../js/views/pengajuan.js", import.meta.url), "utf-8");
  assert.ok(banner.includes("Aturan Masa Kerja"), "Banner sisa saldo harus menjelaskan aturan masa kerja baru");
});

test("tahun kuota cuti mengikuti tahun tanggal cuti, bukan tahun input", () => {
  const utils = readFileSync(new URL("../js/utils.js", import.meta.url), "utf-8");
  const fnStart = utils.indexOf("export function getCalculatedJatahCuti");
  const fnEnd = utils.indexOf("Daftar Hari Libur Nasional Indonesia", fnStart);
  assert.ok(fnStart > -1 && fnEnd > fnStart, "getCalculatedJatahCuti harus ada di utils.js");
  const fn = utils.slice(fnStart, fnEnd);

  assert.ok(fn.includes("refDate = null"), "getCalculatedJatahCuti harus menerima tanggal acuan opsional");
  assert.ok(fn.includes("const referenceDate = parsedRefDate"), "masa kerja wajib mengikuti tahun/tanggal cuti");
  assert.ok(fn.includes("const now = referenceDate"), "masa kerja tidak boleh selalu memakai new Date()");
  assert.ok(
    fn.includes("const activeYear = targetYearNum || referenceDate.getFullYear()"),
    "tahun pemakaian wajib mengikuti tahun acuan cuti"
  );

  const cuti = readFileSync(new URL("../js/views/cuti.js", import.meta.url), "utf-8");
  assert.ok(cuti.includes("function getSisa(k, targetYear = null, refDate = null)"), "getSisa wajib menerima tahun cuti");
  assert.ok(cuti.includes("sisa = getSisa(k, currentQuotaYear(), d ? inMulai.value : null)"), "preview wajib memakai tahun tanggal mulai");
  assert.ok(cuti.includes("refreshSisa();"), "saldo modal wajib dihitung ulang saat tanggal cuti berubah");
  assert.ok(cuti.includes("syncQuotaYearLabel();"), "modal wajib menampilkan label tahun kuota");
  assert.ok(cuti.includes("Sisa cuti tahunan ${quotaYear} tidak mencukupi"), "validasi wajib memakai saldo tahun cuti");
  assert.ok(
    cuti.includes("const closingYear = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear()"),
    "reset tahunan wajib menutup tahun yang benar"
  );
  assert.ok(cuti.includes("getAutoJatahTahunan"), "reset tahunan wajib memakai tabel masa kerja otomatis");
  assert.ok(
    cuti.includes("jTahunanBaru = (autoStart === autoEnd && autoEnd >= 12) ? autoEnd : null"),
    "reset tidak boleh mengunci jatah karyawan yang belum genap 1 tahun / masih bertumbuh"
  );
  assert.ok(
    cuti.includes("jatah_cuti_tahunan_manual: true"),
    "edit manual jatah tahunan wajib menandai kuota manual agar tidak tertimpa aturan otomatis"
  );
  assert.ok(
    cuti.includes("jatah_cuti_tahunan_manual: false"),
    "reset tahunan wajib melepas penanda manual agar jatah bertahap kembali otomatis"
  );

  const manajemenCuti = readFileSync(new URL("../js/views/manajemen-cuti.js", import.meta.url), "utf-8");
  assert.ok(manajemenCuti.includes("jatah_cuti_tahunan_manual: true"), "edit jatah di manajemen cuti wajib menandai manual");
  assert.ok(manajemenCuti.includes("jatah_cuti_tahunan_manual: false"), "reset di manajemen cuti wajib melepas penanda manual");
  assert.ok(manajemenCuti.includes("getAutoJatahTahunan"), "reset di manajemen cuti wajib memakai tabel masa kerja otomatis");

  const manajemenData = readFileSync(new URL("../js/views/manajemen-data.js", import.meta.url), "utf-8");
  assert.ok(
    manajemenData.includes("updatedData.jatah_cuti_tahunan_manual = true"),
    "edit jatah manual di form karyawan wajib menandai kuota manual hanya saat angkanya diubah"
  );
});

test("konteks kuota cuti per tab: Input ikut tanggal cuti, Riwayat/Edit ikut tahun hari ini", () => {
  const now = new Date(2026, 11, 21); // 21 Desember 2026
  const leave2027 = new Date(2027, 0, 5); // cuti 5 Januari 2027

  const inputCtx = resolveLeaveQuotaContext({ activeTab: "input", leaveDate: leave2027, now });
  assert.equal(inputCtx.targetYear, 2027, "tab Input wajib memakai tahun tanggal cuti");
  assert.equal(inputCtx.refDate, leave2027, "masa kerja tab Input mengikuti tanggal cuti");

  const riwayatCtx = resolveLeaveQuotaContext({ activeTab: "riwayat", leaveDate: leave2027, now });
  assert.equal(riwayatCtx.targetYear, 2026, "tab Riwayat wajib memakai tahun hari ini, bukan tahun cuti yang diinput");
  assert.equal(riwayatCtx.refDate, now, "tab Riwayat memakai tanggal pengecekan");

  const editCtx = resolveLeaveQuotaContext({ activeTab: "edit", leaveDate: leave2027, now });
  assert.equal(editCtx.targetYear, 2026, "tab Edit Jatah wajib memakai tahun hari ini");
  assert.equal(editCtx.refDate, now);

  const inputNoDate = resolveLeaveQuotaContext({ activeTab: "input", leaveDate: null, now });
  assert.equal(inputNoDate.targetYear, 2026, "tanpa tanggal cuti, kuota memakai tahun hari ini");
  assert.equal(inputNoDate.refDate, now);
});

test("modal cuti menghitung ulang ringkasan saldo sesuai tab aktif", () => {
  const cuti = readFileSync(new URL("../js/views/cuti.js", import.meta.url), "utf-8");
  assert.ok(
    cuti.includes('import { resolveLeaveQuotaContext } from "../leave-quota-context.mjs";'),
    "modal cuti wajib memakai helper konteks kuota per tab"
  );
  assert.ok(cuti.includes('let activeTab = canManage ? "input" : "riwayat";'), "tab aktif wajib dilacak");
  assert.ok(cuti.includes("if (activeTab === \"input\") {"), "perhitungan saldo wajib membedakan tab Input");
  assert.ok(cuti.includes("sisa = getSisa(k, ctx.targetYear, ctx.refDate);"), "tab Riwayat/Edit wajib memakai konteks tahun hari ini");
  assert.ok(cuti.includes('id="modal-stat-tahun"'), "ringkasan saldo wajib menampilkan penanda tahun kuota");

  const switchStart = cuti.indexOf("const switchTab = (tab) => {");
  assert.ok(switchStart > -1, "switchTab harus ada");
  const switchBlock = cuti.slice(switchStart, switchStart + 3500);
  assert.ok(switchBlock.includes("activeTab = tab === \"riwayat\""), "switchTab wajib memperbarui tab aktif");
  assert.ok(switchBlock.includes("refreshSisa();"), "switchTab wajib menghitung ulang saldo");
  assert.ok(switchBlock.includes("syncModalStats();"), "switchTab wajib memperbarui ringkasan saldo di layar");
  assert.ok(switchBlock.includes("syncQuotaYearLabel();"), "switchTab wajib memperbarui label tahun kuota");
  assert.ok(cuti.includes('switchTab("riwayat");'), "setelah simpan cuti modal tetap beralih ke Riwayat");
});
