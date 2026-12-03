import { db, COL, doc, getDoc, setDoc, query, collection, where, getDocs } from "../firebase-config.js";
import { fsGetAll, fsGetOwnedRecords, openModal, closeModal, toast, fmtDateShort, escapeHtml, genId, toNumber, getCalculatedJatahCuti, confirmDialog, getEmployeeTenureInfo, countLeaveWorkingDays, getLeaveWorkingDaysDetail, isIndonesianNationalHoliday } from "../utils.js";
import { uploadFileToDrive } from "../gas-integration.js";
import { monthsSinceJoin } from "../leave-entitlement.mjs";
import { isDoctorCertifiedSickLeave, isLegacyHalfDayLeave, resolveLeaveDayMode, LEAVE_DAY_MODE } from "../leave-policy.mjs";
import {
  MATERNITY_SELF_SERVICE_TYPE,
  MATERNITY_POLICY,
  MATERNITY_DOCUMENT_GROUPS,
  isMaternityLeave,
  buildMaternityChecklistSummaryHtml,
  maternityEndDate,
  maternityLeaveDays,
  maternityReturnDate
} from "../maternity-leave.mjs";
import { badge } from "../components.js";

const DEFAULT_LEAVE_TYPES = [
  { id: "C - Cuti Tahunan", name: "Cuti Tahunan", potong_jatah: "Tahunan", count: 1 },
  { id: "C1/2 - Cuti Setengah Hari", name: "Cuti Setengah Hari", potong_jatah: "Tahunan", count: 0.5 },
  { id: "CS - Cuti Sisa", name: "Cuti Sisa / Akumulasi Tahun Lalu", potong_jatah: "Akumulasi", count: 1 },
  { id: "C+ - Cuti Khusus", name: "Cuti Khusus / Alasan Penting", potong_jatah: "Khusus", count: 1, has_subcategory: true },
  { id: "S - Sakit dgn Surat Dokter", name: "Sakit dengan Surat Dokter (Tidak Potong Cuti)", potong_jatah: "Tidak Dipotong", count: 0, need_file: true, file_label: "Surat Keterangan Dokter / RS" },
  { id: "S- - Sakit tanpa Surat Dokter", name: "Sakit tanpa Surat Dokter (Potong Cuti)", potong_jatah: "Tahunan", count: 1 },
  { id: "CB - Cuti Bersama", name: "Cuti Bersama", potong_jatah: "Tahunan", count: 1 },
  { ...MATERNITY_SELF_SERVICE_TYPE },
  { id: "C- - Potong Gaji", name: "Cuti Potong Gaji / Unpaid Leave", potong_jatah: "Potong Gaji", count: 1 },
  { id: "C-1/2 - Potong Gaji Setengah Hari", name: "Cuti Potong Gaji Setengah Hari", potong_jatah: "Potong Gaji", count: 0.5, requires_payroll_consent: true },
  { id: "A - Alfa", name: "Alfa / Tidak Hadir Tanpa Keterangan", potong_jatah: "Tidak Dipotong", count: 0, discipline_impact: true, salary_deduction_review: true },
  { id: "C-BESAR - Cuti Besar", name: "Cuti Besar (Umroh / Haji / Masa Kerja)", potong_jatah: "Tidak Dipotong", count: 0, has_subcategory: true },
  { id: "D - Dinas Luar Kota", name: "Dinas Luar Kota / Tugas Lapangan", potong_jatah: "Tidak Dipotong", count: 0 }
];

function withMandatoryLeaveTypes(configured = []) {
  const merged = [...configured];
  DEFAULT_LEAVE_TYPES.forEach(required => {
    const requiredCode = String(required.id || "").split(" - ")[0].trim().toUpperCase();
    if (!merged.some(item => String(item.id || "").split(" - ")[0].trim().toUpperCase() === requiredCode)) merged.push({ ...required });
  });
  return merged;
}

export async function mount(container, { session }) {
  const btnOpen = container.querySelector("#btn-open-cuti-modal");
  const tblBody = container.querySelector("#tbl-my-leaves");

  // Balance Card Elements
  const elTahunanJatah = container.querySelector("#bal-tahunan-jatah");
  const elTahunanTerpakai = container.querySelector("#bal-tahunan-terpakai");
  const elTahunanSisa = container.querySelector("#bal-tahunan-sisa");

  const elAkumulasiJatah = container.querySelector("#bal-akumulasi-jatah");
  const elAkumulasiTerpakai = container.querySelector("#bal-akumulasi-terpakai");
  const elAkumulasiSisa = container.querySelector("#bal-akumulasi-sisa");

  const elKhususJatah = container.querySelector("#bal-khusus-jatah");
  const elKhususTerpakai = container.querySelector("#bal-khusus-terpakai");
  const elKhususSisa = container.querySelector("#bal-khusus-sisa");

  let leaveCategories = DEFAULT_LEAVE_TYPES;
  let myLeaveRecords = [];
  let allEmployees = [];
  let calendarEvents = [];
  let currentEmpData = null;
  let employeeTenure = { tenureYears: 0, diffMonths: 0, tenureText: "0 Bulan", maxLeaveDays: 2, bracketLabel: "0 - 5 Tahun" };
  let userBalances = { sisaTahunan: 0, sisaKhusus: 0, sisaAkumulasi: 0 };

  // Load employee's leave balance & history
  async function loadData() {
    try {
      // 1. Fetch Leave Types from Settings if available
      try {
        const setSnap = await getDoc(doc(db, COL.APP_SETTINGS, "leave_types"));
        if (setSnap.exists()) {
          const sData = setSnap.data();
          if (Array.isArray(sData.types) && sData.types.length) {
            leaveCategories = withMandatoryLeaveTypes(sData.types);
          } else if (Array.isArray(sData.items) && sData.items.length) {
            leaveCategories = withMandatoryLeaveTypes(sData.items);
          }
        }
      } catch (e) {
        console.warn("Using default leave categories");
      }

      // 2. Fetch Master Karyawan for Handover selection & current employee's quota & tenure
      allEmployees = await fsGetAll(COL.MASTER_KARYAWAN);
      const curEmp = allEmployees.find(e => 
        (e.nama_karyawan && e.nama_karyawan.toLowerCase() === session.nama.toLowerCase()) ||
        (e.nik && e.nik === session.nik) ||
        (e.username && e.username === session.username)
      );
      currentEmpData = curEmp;
      employeeTenure = getEmployeeTenureInfo(curEmp);

      // Fetch calendar events (for national holidays & agenda)
      calendarEvents = await fsGetAll(COL.KALENDER_HR).catch(() => []);

      // 3. Fetch Master Cuti to compute actual balances
      const allCutiRecords = await fsGetAll(COL.MASTER_CUTI);
      const myCutiDocs = allCutiRecords.filter(c => 
        c.nama_karyawan?.toLowerCase() === session.nama?.toLowerCase() ||
        c.nik === session.nik
      );

      // Calculate Official Balances
      userBalances = getCalculatedJatahCuti(curEmp, myCutiDocs);

      // Update Mini Dashboard Cards
      if (elTahunanJatah) elTahunanJatah.textContent = `${userBalances.jatahTahunan ?? 0}`;
      if (elTahunanTerpakai) elTahunanTerpakai.textContent = `${userBalances.terpakaiTahunan ?? 0} Hari`;
      if (elTahunanSisa) {
        elTahunanSisa.textContent = `${userBalances.sisaTahunan ?? 0}`;
        elTahunanSisa.className = `text-2xl font-black font-mono ${userBalances.sisaTahunan <= 0 ? 'text-rose-600' : 'text-blue-700'}`;
      }

      if (elAkumulasiJatah) elAkumulasiJatah.textContent = `${userBalances.jatahAkumulasi ?? 0}`;
      if (elAkumulasiTerpakai) elAkumulasiTerpakai.textContent = `${userBalances.terpakaiAkumulasi ?? 0} Hari`;
      if (elAkumulasiSisa) {
        elAkumulasiSisa.textContent = `${userBalances.sisaAkumulasi ?? 0}`;
        elAkumulasiSisa.className = `text-2xl font-black font-mono ${userBalances.sisaAkumulasi <= 0 ? 'text-rose-600' : 'text-sky-700'}`;
      }

      if (elKhususJatah) elKhususJatah.textContent = `${userBalances.jatahKhusus ?? 0}`;
      if (elKhususTerpakai) elKhususTerpakai.textContent = `${userBalances.terpakaiKhusus ?? 0} Hari`;
      if (elKhususSisa) {
        elKhususSisa.textContent = `${userBalances.sisaKhusus ?? 0}`;
        elKhususSisa.className = `text-2xl font-black font-mono ${userBalances.sisaKhusus <= 0 ? 'text-rose-600' : 'text-purple-700'}`;
      }

      // 4. Fetch My Leave Submissions (hanya dokumen milik akun ini agar
      //    tidak melanggar Firestore rules untuk akun non-manajemen)
      const allPengajuan = await fsGetOwnedRecords(COL.DATA_PENGAJUAN, session, { fields: ["nik", "nik_pemohon"] });
      myLeaveRecords = allPengajuan.filter(p => {
        const isMe = (p.nama_pemohon?.toLowerCase() === session.nama?.toLowerCase()) || 
                     (p.pemohon?.toLowerCase() === session.nama?.toLowerCase()) ||
                     (p.nik_pemohon && p.nik_pemohon === session.nik) ||
                     (p.nik && p.nik === session.nik);
        const isCuti = p.form_id === "F-ISO-CUTI" || (p.nama_form || "").toLowerCase().includes("cuti") || !!p.kategori_cuti;
        return isMe && isCuti;
      });

      // 4b. Gabungkan catatan cuti resmi dari master_cuti (input HRD) agar
      // riwayat karyawan tetap tampil walau cuti dicatat langsung oleh HRD
      // dan tidak pernah dibuat lewat formulir data_pengajuan.
      const myNik = String(currentEmpData?.nik || currentEmpData?.nik_karyawan || session.nik || "").trim();
      const myName = String(currentEmpData?.nama_karyawan || session.nama || "").trim().toLowerCase();
      const recordedFromMaster = allCutiRecords
        .filter(c => (myNik && String(c.nik || "").trim() === myNik)
          || (myName && String(c.nama_karyawan || "").trim().toLowerCase() === myName))
        .map(c => ({
          id: c.id || `MC-${String(c.nik || myNik || "NIK")}-${String(c.tanggal || c.tanggal_mulai || "").replace(/[^0-9]/g, "")}-${String(c.type_cuti || c.jenis_cuti || "CUTI").replace(/[^A-Za-z0-9]+/g, "-")}`,
          no_referensi: c.no_referensi || c.id || "-",
          sumber: "MASTER_CUTI",
          nama_pemohon: c.nama_karyawan || session.nama,
          nik_pemohon: c.nik || myNik,
          kategori_cuti: c.kategori_cuti || c.jenis_cuti || c.type_cuti || "Cuti",
          jenis_cuti: c.jenis_cuti || c.type_cuti || c.kategori_cuti || "Cuti",
          tanggal_mulai: c.tanggal_mulai || c.tanggal,
          tanggal_selesai: c.tanggal_selesai || c.tanggal,
          jumlah_hari: c.jumlah_hari ?? c.count ?? 1,
          count: c.count ?? c.jumlah_hari ?? 1,
          isHalfDay: c.isHalfDay === true || c.is_half_day === true,
          is_potong_gaji: c.is_potong_gaji === true,
          potong_gaji_hari: c.potong_gaji_hari || 0,
          alasan: c.keterangan_cuti || c.alasan || "-",
          keterangan_cuti: c.keterangan_cuti || c.alasan || "-",
          jam_keluar: c.jam_keluar || "-",
          jam_kembali: c.jam_kembali || "-",
          cabang: c.cabang || currentEmpData?.cabang || "-",
          jabatan: c.jabatan || currentEmpData?.jabatan || "-",
          status_final: "APPROVED",
          status: "APPROVED",
          tgl: c.tanggal || c.createdAt || "",
          createdAt: c.createdAt || "",
          diinput_oleh: c.diinput_oleh || "HRD"
        }));
      const seenLeaveKeys = new Set(myLeaveRecords.map(r => [
        String(r.tanggal_mulai || r.tanggal || r.tgl || "").slice(0, 10),
        String(r.kategori_cuti || r.jenis_cuti || "").toLowerCase(),
        String(r.jumlah_hari ?? r.count ?? 1)
      ].join("|")));
      recordedFromMaster.forEach(row => {
        const key = [
          String(row.tanggal_mulai || row.tgl || "").slice(0, 10),
          String(row.kategori_cuti || "").toLowerCase(),
          String(row.jumlah_hari ?? row.count ?? 1)
        ].join("|");
        if (seenLeaveKeys.has(key)) return;
        seenLeaveKeys.add(key);
        myLeaveRecords.push(row);
      });

      myLeaveRecords.sort((a, b) => new Date(b.tgl || b.createdAt || 0) - new Date(a.tgl || a.createdAt || 0));

      renderTable();
    } catch (err) {
      console.error("Error loading leave module data:", err);
      tblBody.innerHTML = `<tr><td colspan="7" class="p-6 text-center text-rose-500">Gagal memuat data pengajuan cuti: ${escapeHtml(err.message)}</td></tr>`;
    }
  }

  function findLeaveCategoryConfig(value) {
    const text = String(value || "").trim().toLowerCase();
    if (!text) return null;
    const search = (pool) => (pool || [])
      .slice()
      .sort((a, b) => String(b.id || "").length - String(a.id || "").length)
      .find(cfg => {
        const id = String(cfg.id || "").trim().toLowerCase();
        const name = String(cfg.name || "").trim().toLowerCase();
        return (id && (text === id || text.startsWith(`${id} -`))) || (name && (text === name || text.includes(name)));
      }) || null;
    return search(leaveCategories) || search(DEFAULT_LEAVE_TYPES);
  }

  function leaveTypeAllowsForm(row) {
    const cfg = findLeaveCategoryConfig(row?.kategori_cuti || row?.jenis_cuti || row?.type_cuti);
    if (cfg) {
      if (typeof cfg.cetak_form === "boolean") return cfg.cetak_form;
      return !isDoctorCertifiedSickLeave(cfg);
    }
    return !isDoctorCertifiedSickLeave(row || {});
  }

  function renderTable() {
    if (!myLeaveRecords.length) {
      tblBody.innerHTML = `<tr><td colspan="7" class="p-8 text-center text-slate-400">Belum ada riwayat pengajuan cuti. Klik tombol di atas untuk mengajukan.</td></tr>`;
      return;
    }

    tblBody.innerHTML = myLeaveRecords.map(r => {
      const st = (r.status_final || r.status || "MENUNGGU").toUpperCase();
      let stBadge = badge("Menunggu Persetujuan", "amber");
      if (st.includes("APPROVED") || st.includes("SETUJU")) stBadge = badge("Disetujui", "green");
      else if (st.includes("REJECT") || st.includes("TOLAK")) stBadge = badge("Ditolak", "red");

      const allowForm = leaveTypeAllowsForm(r);
      const docLink = (st.includes("APPROVED") || st.includes("SETUJU"))
        ? (allowForm
          ? `<div class="flex items-center gap-2">
            <button type="button" onclick="window.downloadFormCutiPdf(${escapeHtml(JSON.stringify(r))})" class="text-maroon-700 font-bold hover:underline inline-flex items-center gap-1 text-xs">
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
              Download PDF
            </button>
            <button type="button" onclick="window.printFormCutiFisik(${escapeHtml(JSON.stringify(r))})" class="text-slate-500 font-medium hover:underline text-xs">Cetak</button>
          </div>`
          : `<span class="text-[11px] text-slate-400" title="Jenis cuti ini disetel tanpa cetak form">Tanpa form cetak</span>`)
        : r.lampiran_url 
        ? `<a href="${r.lampiran_url}" target="_blank" class="text-maroon-700 font-bold hover:underline">Lihat Lampiran</a>`
        : `<span class="text-slate-400">-</span>`;

      const dt = r.detail || {};
      const isPotongGaji = r.is_potong_gaji || r.potong_gaji || dt.is_potong_gaji || (r.kategori_cuti || "").includes("Potong Gaji");
      const potongGajiHari = r.potong_gaji_hari || dt.potong_gaji_hari || r.jumlah_hari || 1;

      return `
      <tr class="hover:bg-slate-50 transition">
        <td class="p-3 font-mono font-bold text-slate-800">${escapeHtml(r.no_referensi || r.id)}</td>
        <td class="p-3 font-semibold text-slate-800">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span>${escapeHtml(r.kategori_cuti || r.jenis_cuti || dt.jenis_cuti || "Cuti")}</span>
            ${isPotongGaji ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200">Potong Gaji (${potongGajiHari} Hari)</span>` : ''}
            ${r.sumber === "MASTER_CUTI" ? `<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">Catatan HRD</span>` : ''}
          </div>
          ${(r.sub_kategori || dt.sub_kategori) ? `<span class="block text-[11px] font-normal text-slate-500">${escapeHtml(r.sub_kategori || dt.sub_kategori)}</span>` : ''}
        </td>
        <td class="p-3 font-medium text-slate-700">
          ${fmtDateShort(r.tanggal_mulai || dt.tanggal_mulai || r.tgl)} ${(r.tanggal_selesai || dt.tanggal_akhir) && (r.tanggal_selesai || dt.tanggal_akhir) !== (r.tanggal_mulai || dt.tanggal_mulai) ? `s/d ${fmtDateShort(r.tanggal_selesai || dt.tanggal_akhir)}` : ''}
        </td>
        <td class="p-3 font-bold font-mono text-slate-800">${r.jumlah_hari || dt.jumlah_hari || r.count || 1} Hari</td>
        <td class="p-3">${docLink}</td>
        <td class="p-3">${stBadge}</td>
        <td class="p-3 text-center">
          <button data-id="${r.id}" class="btn-view-detail-leave px-2.5 py-1 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg cursor-pointer">
            Detail
          </button>
        </td>
      </tr>`;
    }).join("");

    tblBody.querySelectorAll(".btn-view-detail-leave").forEach(btn => {
      btn.onclick = () => {
        const item = myLeaveRecords.find(x => x.id === btn.dataset.id);
        if (item) openDetailModal(item);
      };
    });
  }

  function openDetailModal(item) {
    const dt = item.detail || {};
    const isPotongGaji = item.is_potong_gaji || item.potong_gaji || dt.is_potong_gaji || (item.kategori_cuti || "").includes("Potong Gaji");
    const potongGajiHari = item.potong_gaji_hari || dt.potong_gaji_hari || item.jumlah_hari || 1;
    const allowForm = leaveTypeAllowsForm(item);

    openModal({
      title: `Detail Pengajuan Cuti — ${item.no_referensi || item.id}`,
      size: "md",
      bodyHtml: `
      <div class="space-y-3 text-left text-xs">
        ${isPotongGaji ? `
        <div class="p-3 bg-rose-50 border border-rose-300 rounded-xl flex items-start gap-2.5 text-rose-950">
          <div class="p-1.5 bg-rose-100 rounded-lg text-rose-700 shrink-0 mt-0.5">
            <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/></svg>
          </div>
          <div>
            <span class="font-bold uppercase block text-rose-900">Perhatian: Pengajuan Cuti Potong Gaji (Unpaid Leave)</span>
            <span class="text-[11px] block mt-0.5 text-rose-800 font-medium leading-relaxed">
              Jatah cuti pemohon telah habis/tidak cukup saat pengajuan. Cuti ini disetujui memotong gaji sebanyak <b>${potongGajiHari} Hari Kerja</b>.
            </span>
          </div>
        </div>
        ` : ''}

        <div class="bg-slate-50 p-3 rounded-xl border border-slate-200/80 space-y-1.5">
          <div class="flex justify-between"><span class="text-slate-500">Pemohon:</span><span class="font-bold text-slate-800">${escapeHtml(item.nama_pemohon || item.pemohon)}</span></div>
          <div class="flex justify-between"><span class="text-slate-500">Jenis Cuti:</span><span class="font-semibold text-maroon-700">${escapeHtml(item.kategori_cuti || item.jenis_cuti || dt.jenis_cuti)}</span></div>
          ${(item.sub_kategori || dt.sub_kategori) ? `<div class="flex justify-between"><span class="text-slate-500">Sub-Kategori:</span><span class="font-semibold text-slate-800">${escapeHtml(item.sub_kategori || dt.sub_kategori)}</span></div>` : ''}
          <div class="flex justify-between"><span class="text-slate-500">Tanggal Cuti:</span><span class="font-bold text-slate-800">${fmtDateShort(item.tanggal_mulai || dt.tanggal_mulai || item.tgl)} ${(item.tanggal_selesai || dt.tanggal_akhir) ? `s/d ${fmtDateShort(item.tanggal_selesai || dt.tanggal_akhir)}` : ''} (${item.jumlah_hari || dt.jumlah_hari || 1} Hari)</span></div>
          <div class="flex justify-between"><span class="text-slate-500">Pejabat Pengganti:</span><span class="font-semibold text-slate-800">${escapeHtml(item.pejabat_pengganti || dt.pejabat_pengganti || '-')}</span></div>
          <div class="flex justify-between"><span class="text-slate-500">No. HP Selama Cuti:</span><span class="font-mono text-slate-800">${escapeHtml(item.no_telepon || dt.no_telepon || '-')}</span></div>
        </div>
        <div class="bg-slate-50 p-3 rounded-xl border border-slate-200/80">
          <span class="text-slate-500 block font-semibold mb-1">Alasan / Keterangan Cuti:</span>
          <p class="text-slate-800 leading-relaxed">${escapeHtml(item.alasan || dt.alasan || '-')}</p>
        </div>
        ${item.lampiran_url ? `
        <div class="bg-blue-50 p-3 rounded-xl border border-blue-200 flex items-center justify-between">
          <span class="font-semibold text-blue-900">Dokumen Lampiran Terlampir:</span>
          <a href="${item.lampiran_url}" target="_blank" class="px-3 py-1 bg-blue-700 text-white rounded-lg font-bold text-[11px] hover:bg-blue-800">
            Buka File
          </a>
        </div>` : ''}
        ${(item.status_final || "").includes("APPROVED") ? (allowForm ? `
        <div class="bg-emerald-50 p-3.5 rounded-xl border border-emerald-200 flex items-center justify-between">
          <div class="text-xs text-emerald-900">
            <p class="font-bold">Dokumen Form Cuti Fisik (Full Approved)</p>
            <p class="text-[11px] text-emerald-700">Form Cuti HR4 resmi telah tergenerate secara otomatis.</p>
          </div>
          <div class="flex items-center gap-2">
            <button type="button" onclick="window.downloadFormCutiPdf(${escapeHtml(JSON.stringify(item))})" class="px-3.5 py-1.5 bg-maroon-700 hover:bg-maroon-800 text-white font-bold text-xs rounded-lg shadow-sm cursor-pointer inline-flex items-center gap-1">
              <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
              Download PDF
            </button>
            <button type="button" onclick="window.printFormCutiFisik(${escapeHtml(JSON.stringify(item))})" class="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium text-xs rounded-lg cursor-pointer">
              Cetak
            </button>
          </div>
        </div>` : `<div class="bg-slate-50 p-3 rounded-xl border border-slate-200 text-[11px] text-slate-500">Jenis cuti ini tidak memerlukan cetak Form Cuti.</div>`) : ''}
      </div>`
    });
  }

  // -------------------------------------------------------------
  // DYNAMIC COMPLEX LEAVE REQUEST FORM MODAL (RESMI ANDELA JAYA)
  // -------------------------------------------------------------
  function openFormCutiModal() {
    const empOptions = allEmployees.map(e => `<option value="${escapeHtml(e.nama_karyawan)}">${escapeHtml(e.nama_karyawan)} (${escapeHtml(e.jabatan || 'Karyawan')})</option>`).join("");

    openModal({
      title: "Formulir Pengajuan Cuti Karyawan (F-ISO-CUTI)",
      size: "lg",
      bodyHtml: `
      <form id="form-cuti-complex" class="space-y-4 text-left">
        <!-- KETENTUAN MASA KERJA & BATAS PENGAMBILAN CUTI -->
        <div class="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
          <div class="flex items-center justify-between flex-wrap gap-2">
            <div class="flex items-center gap-1.5">
              <span class="text-[11px] font-bold text-slate-600 uppercase tracking-wide">Masa Kerja Anda:</span>
              <span class="px-2 py-0.5 rounded text-xs font-black bg-maroon-100 text-maroon-800 font-mono">${escapeHtml(employeeTenure.tenureText)} (${escapeHtml(employeeTenure.bracketLabel)})</span>
            </div>
            <div class="text-xs text-slate-700">
              Batas Maks. Pengambilan Cuti: <b class="font-bold text-maroon-700 font-mono text-sm">${employeeTenure.maxLeaveDays} Hari Kerja</b>
            </div>
          </div>
          <div class="text-[11px] text-slate-500 bg-white p-2 rounded-lg border border-slate-200 leading-relaxed">
            <span class="font-semibold text-slate-700">Ketentuan Batas Cuti per Pengajuan:</span> 0 s/d &lt; 6 thn: <b>maks. 2 hari</b> | 6 s/d &lt; 11 thn: <b>maks. 3 hari</b> | &ge; 11 thn: <b>maks. 5 hari</b> per bulan (tidak termasuk hari Minggu & Libur Nasional/Perusahaan). <i>Pengajuan yang melebihi ketentuan akan otomatis ditolak (Auto Reject).</i>
          </div>
        </div>

        <!-- SALDO CUTI MINI SUMMARY CARDS -->
        <div class="p-3 bg-slate-50 border border-slate-200 rounded-xl">
          <div class="flex items-center justify-between mb-1.5">
            <span class="text-[11px] font-bold text-slate-600 uppercase tracking-wide">Sisa Saldo Jatah Cuti Anda Saat Ini:</span>
          </div>
          <div class="grid grid-cols-3 gap-2">
            <div class="bg-white p-2 rounded-lg border border-slate-200 text-center shadow-2xs">
              <span class="block text-[10px] text-slate-500 font-medium uppercase">Cuti Tahunan</span>
              <span class="block text-sm font-black ${userBalances.sisaTahunan <= 0 ? 'text-rose-600' : 'text-maroon-700'} font-mono" id="fc-info-sisa-tahunan">${userBalances.sisaTahunan || 0} Hari</span>
            </div>
            <div class="bg-white p-2 rounded-lg border border-slate-200 text-center shadow-2xs">
              <span class="block text-[10px] text-slate-500 font-medium uppercase">Cuti Khusus</span>
              <span class="block text-sm font-black ${userBalances.sisaKhusus <= 0 ? 'text-rose-600' : 'text-amber-700'} font-mono" id="fc-info-sisa-khusus">${userBalances.sisaKhusus || 0} Hari</span>
            </div>
            <div class="bg-white p-2 rounded-lg border border-slate-200 text-center shadow-2xs">
              <span class="block text-[10px] text-slate-500 font-medium uppercase">Cuti Sisa/Akumulasi</span>
              <span class="block text-sm font-black ${userBalances.sisaAkumulasi <= 0 ? 'text-rose-600' : 'text-blue-700'} font-mono" id="fc-info-sisa-akumulasi">${userBalances.sisaAkumulasi || 0} Hari</span>
            </div>
          </div>
        </div>

        <!-- KATEGORI CUTI & DURASI SELECTION -->
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-800 mb-1">Pilih Jenis / Kategori Cuti *</label>
            <select id="fc-kategori" required class="w-full px-3 py-2.5 text-xs border border-slate-200 rounded-xl outline-none focus:border-maroon-400 font-semibold text-slate-800 bg-slate-50">
              <option value="">-- Pilih Jenis Cuti --</option>
              ${leaveCategories.map(c => `<option value="${escapeHtml(c.id || c.name)}">${escapeHtml(c.name || c.id)}</option>`).join("")}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-800 mb-1">Durasi Pengajuan *</label>
            <select id="fc-day-type" required disabled class="w-full px-3 py-2.5 text-xs border border-slate-200 rounded-xl outline-none focus:border-maroon-400 font-semibold text-slate-800 bg-slate-50">
              <option value="full">Hari Penuh (1.0 hari)</option>
              <option value="half">Setengah Hari (0.5 hari)</option>
            </select>
            <p id="fc-day-type-hint" class="text-[10px] text-slate-400 mt-1">Pilih jenis cuti dulu, lalu tentukan durasi satu hari penuh atau setengah hari.</p>
          </div>
        </div>

        <!-- PAKET INFORMASI CUTI MELAHIRKAN -->
        <div id="fc-maternity-wrap" class="hidden p-3.5 rounded-xl border-2 border-pink-300 bg-pink-50/70 space-y-2.5">
          <div class="flex items-start gap-2.5">
            <div class="w-8 h-8 rounded-xl bg-pink-200 text-pink-900 flex items-center justify-center shrink-0"><i class="fa-solid fa-baby"></i></div>
            <div class="text-xs">
              <div class="font-black text-pink-950 uppercase tracking-wide">Cuti Melahirkan — ${escapeHtml(MATERNITY_POLICY.regulation)}</div>
              <p class="text-[11px] text-pink-900 mt-0.5 leading-relaxed">
                Durasi <b>3 bulan (${MATERNITY_POLICY.baseDays} hari kalender)</b>, dapat diperpanjang maksimal 3 bulan dengan surat dokter.
                Upah <b>100% bulan ke-1 s/d ke-4</b> dan <b>75% bulan ke-5 s/d ke-6</b>. Tidak memotong cuti tahunan.
              </p>
            </div>
          </div>
          <div>
            <div class="text-[11px] font-bold text-pink-950 mb-1.5">Siapkan & serahkan dokumen berikut kepada HRD:</div>
            <div class="grid grid-cols-1 lg:grid-cols-2 gap-2">${buildMaternityChecklistSummaryHtml()}</div>
          </div>
          <div class="text-[11px] text-pink-900 bg-white/80 border border-pink-200 rounded-lg p-2">
            <b>Wajib unggah:</b> Surat Keterangan Hamil dari dokter/bidan. Setelah melahirkan, lengkapi Surat Keterangan Melahirkan dan Akta Kelahiran paling lambat 7 hari kerja.
          </div>
        </div>

        <!-- DYNAMIC CONDITIONAL SECTION (Sub-Category, Half-Day & File Upload) -->
        <div id="fc-dynamic-wrap" class="space-y-3 p-3.5 bg-amber-50/80 border border-amber-200/80 rounded-xl hidden">
          <!-- HALF-DAY LEAVE INPUTS -->
          <div id="fc-halfday-wrap" class="hidden space-y-3 border-b border-amber-200/60 pb-3">
            <div>
              <label class="block text-xs font-bold text-amber-900 mb-1.5">Pilihan Sesi Cuti Setengah Hari *</label>
              <div class="grid grid-cols-2 gap-2">
                <label class="flex items-center gap-2 p-2.5 bg-white border border-amber-300 rounded-xl cursor-pointer hover:bg-amber-100/50 transition">
                  <input type="radio" name="fc_halfday_session" value="Cuti Pagi" checked class="text-maroon-700 focus:ring-maroon-500">
                  <div>
                    <span class="block text-xs font-bold text-slate-800">Cuti Pagi</span>
                    <span class="block text-[10px] text-slate-500">Masuk Siang (08:00 - 12:00)</span>
                  </div>
                </label>
                <label class="flex items-center gap-2 p-2.5 bg-white border border-amber-300 rounded-xl cursor-pointer hover:bg-amber-100/50 transition">
                  <input type="radio" name="fc_halfday_session" value="Cuti Siang" class="text-maroon-700 focus:ring-maroon-500">
                  <div>
                    <span class="block text-xs font-bold text-slate-800">Cuti Siang</span>
                    <span class="block text-[10px] text-slate-500">Pulang Awal (12:00 - 17:00)</span>
                  </div>
                </label>
              </div>
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="block text-xs font-bold text-amber-900 mb-1">Waktu Keluar / Jam Absen Cuti *</label>
                <input type="time" id="fc-jam-keluar" value="08:00" class="w-full px-3 py-2 text-xs border border-amber-300 rounded-xl outline-none bg-white font-semibold text-slate-800 focus:border-maroon-500">
              </div>
              <div>
                <label class="block text-xs font-bold text-amber-900 mb-1">Waktu Masuk / Jam Kembali Kerja *</label>
                <input type="time" id="fc-jam-masuk" value="12:00" class="w-full px-3 py-2 text-xs border border-amber-300 rounded-xl outline-none bg-white font-semibold text-slate-800 focus:border-maroon-500">
              </div>
            </div>
          </div>

          <div id="fc-subcat-wrap" class="hidden">
            <label class="block text-xs font-bold text-amber-900 mb-1" id="fc-subcat-label">Pilih Sub-Kategori Cuti *</label>
            <select id="fc-subcat" class="w-full px-3 py-2 text-xs border border-amber-300 rounded-lg outline-none bg-white font-medium text-slate-800">
              <!-- Dynamically populated -->
            </select>
          </div>

          <div id="fc-upload-wrap" class="hidden">
            <label class="block text-xs font-bold text-amber-900 mb-1" id="fc-upload-label">Upload Lampiran Dokumen Bukti *</label>
            <p id="fc-upload-hint" class="text-[11px] text-amber-800 mb-1.5">Wajib melampirkan berkas bukti fisik dalam format PDF/Gambar (Maks 10MB).</p>
            <input type="file" id="fc-file" accept="image/*,.pdf" multiple class="w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-maroon-700 file:text-white hover:file:bg-maroon-800">
          </div>
        </div>

        <!-- DATES & DURATION -->
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-800 mb-1">Tanggal Mulai *</label>
            <input type="date" id="fc-tgl-mulai" required class="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl outline-none focus:border-maroon-400">
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-800 mb-1">Tanggal Selesai *</label>
            <input type="date" id="fc-tgl-selesai" required class="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl outline-none focus:border-maroon-400">
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-800 mb-1">Hitungan Hari Kerja</label>
            <input type="text" id="fc-durasi" readonly class="w-full px-3 py-2 text-xs border border-slate-200 bg-slate-100 rounded-xl font-bold font-mono text-slate-800" value="0 Hari">
            <div id="fc-detail-hari" class="text-[11px] text-slate-500 mt-1"></div>
          </div>
        </div>

        <!-- QUOTA EXHAUSTED / POTONG GAJI REAL-TIME WARNING BANNER -->
        <div id="fc-quota-warning-wrap" class="hidden"></div>

        <!-- HANDOVER & PHONE -->
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold text-slate-800 mb-1">Pejabat / Rekan Pengganti (Handover)</label>
            <select id="fc-pengganti" class="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl outline-none focus:border-maroon-400">
              <option value="">-- Pilih Rekan Kerja --</option>
              ${empOptions}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-800 mb-1">No. Telepon / WA Aktif Selama Cuti *</label>
            <input type="text" id="fc-phone" required class="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl outline-none focus:border-maroon-400" placeholder="081234567890">
          </div>
        </div>

        <!-- ALASAN DETAIL -->
        <div>
          <label class="block text-xs font-bold text-slate-800 mb-1">Alasan & Keterangan Lengkap Cuti *</label>
          <textarea id="fc-alasan" rows="3" required class="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl outline-none focus:border-maroon-400" placeholder="Jelaskan alasan pengajuan cuti secara lengkap..."></textarea>
        </div>

        <div class="pt-3 flex justify-end gap-2 border-t border-slate-100">
          <button type="button" onclick="closeModal()" class="px-4 py-2 text-xs font-semibold text-slate-500 hover:bg-slate-100 rounded-xl cursor-pointer">Batal</button>
          <button type="submit" id="btn-submit-cuti" class="px-5 py-2.5 text-xs font-bold text-white bg-maroon-700 hover:bg-maroon-800 rounded-xl transition shadow-xs flex items-center gap-2 cursor-pointer">
            Kirim Pengajuan Cuti
          </button>
        </div>
      </form>`
    });

    const catSelect = document.getElementById("fc-kategori");
    const dayTypeSelect = document.getElementById("fc-day-type");
    const dayTypeHint = document.getElementById("fc-day-type-hint");
    const dynWrap = document.getElementById("fc-dynamic-wrap");
    const maternityWrap = document.getElementById("fc-maternity-wrap");
    const halfdayWrap = document.getElementById("fc-halfday-wrap");
    const subcatWrap = document.getElementById("fc-subcat-wrap");
    const subcatLabel = document.getElementById("fc-subcat-label");
    const subcatSelect = document.getElementById("fc-subcat");
    const uploadWrap = document.getElementById("fc-upload-wrap");
    const uploadLabel = document.getElementById("fc-upload-label");
    const uploadHint = document.getElementById("fc-upload-hint");
    const fileInput = document.getElementById("fc-file");

    const jamKeluar = document.getElementById("fc-jam-keluar");
    const jamMasuk = document.getElementById("fc-jam-masuk");

    const tglMulai = document.getElementById("fc-tgl-mulai");
    const tglSelesai = document.getElementById("fc-tgl-selesai");
    const txtDurasi = document.getElementById("fc-durasi");
    const warnWrap = document.getElementById("fc-quota-warning-wrap");

    let forcedHalfByType = false;
    const isHalfDaySelected = () => (dayTypeSelect ? resolveLeaveDayMode(dayTypeSelect.value, {}) === LEAVE_DAY_MODE.HALF : false);
    const isMaternitySelected = () => {
      const val = catSelect ? catSelect.value || "" : "";
      const catObj = leaveCategories.find(c => c.id === val || c.name === val) || {};
      return isMaternityLeave(catObj) || isMaternityLeave(val);
    };

    const syncDayTypeFromCategory = (val, catObj = {}) => {
      if (!dayTypeSelect) return;
      if (isMaternityLeave(catObj) || isMaternityLeave(val)) {
        dayTypeSelect.value = LEAVE_DAY_MODE.FULL;
        dayTypeSelect.disabled = true;
        forcedHalfByType = false;
        if (dayTypeHint) dayTypeHint.textContent = "Cuti melahirkan selalu dihitung hari penuh (3 bulan) dan tidak memotong cuti tahunan.";
        return;
      }
      const legacyHalf = isLegacyHalfDayLeave(catObj) || String(val).includes("Setengah Hari") || String(val).includes("1/2");
      if (legacyHalf) {
        dayTypeSelect.value = LEAVE_DAY_MODE.HALF;
        dayTypeSelect.disabled = true;
        forcedHalfByType = true;
      } else {
        if (forcedHalfByType) dayTypeSelect.value = LEAVE_DAY_MODE.FULL;
        dayTypeSelect.disabled = !val;
        forcedHalfByType = false;
      }
      if (dayTypeHint) {
        dayTypeHint.textContent = legacyHalf
          ? "Jenis cuti ini memang setengah hari, durasi dikunci setengah hari."
          : "Pilih Setengah Hari bila pengajuan hanya separuh hari kerja; tidak perlu membuat jenis cuti baru.";
      }
    };

    const syncHalfDayPanel = () => {
      const isHalf = isHalfDaySelected();
      if (isHalf) {
        dynWrap.classList.remove("hidden");
        halfdayWrap.classList.remove("hidden");
        if (tglMulai.value) tglSelesai.value = tglMulai.value;
        syncHalfdayTimes();
        return;
      }
      halfdayWrap.classList.add("hidden");
      const otherDynamic = (uploadWrap && !uploadWrap.classList.contains("hidden"))
        || (subcatWrap && !subcatWrap.classList.contains("hidden"));
      if (!otherDynamic) dynWrap.classList.add("hidden");
    };

    if (dayTypeSelect) {
      dayTypeSelect.onchange = () => {
        syncHalfDayPanel();
        calcDays();
        checkQuotaAndAlert();
      };
    }

    function syncHalfdayTimes() {
      const selectedSesi = document.querySelector('input[name="fc_halfday_session"]:checked')?.value || "Cuti Pagi";
      if (selectedSesi === "Cuti Pagi") {
        if (!jamKeluar.value || jamKeluar.value === "12:00") jamKeluar.value = "08:00";
        if (!jamMasuk.value || jamMasuk.value === "17:00") jamMasuk.value = "12:00";
      } else {
        if (!jamKeluar.value || jamKeluar.value === "08:00") jamKeluar.value = "12:00";
        if (!jamMasuk.value || jamMasuk.value === "12:00") jamMasuk.value = "17:00";
      }
    }

    document.querySelectorAll('input[name="fc_halfday_session"]').forEach(radio => {
      radio.onchange = () => {
        syncHalfdayTimes();
        checkQuotaAndAlert();
      };
    });

    // Dynamic Date Calculation (Excluding Sundays and Indonesian National Holidays)
    function calcDays() {
      const detailEl = document.getElementById("fc-detail-hari");
      if (!tglMulai.value) {
        if (detailEl) detailEl.textContent = "";
        return 0;
      }
      if (isHalfDaySelected()) {
        tglSelesai.value = tglMulai.value;
        txtDurasi.value = "0.5 Hari Kerja";
        if (detailEl) detailEl.innerHTML = `<span class="text-blue-600 font-medium">Cuti Setengah Hari (0.5 Hari Kerja)</span>`;
        return 0.5;
      }
      if (isMaternitySelected()) {
        if (!tglSelesai.value) tglSelesai.value = maternityEndDate(tglMulai.value, MATERNITY_POLICY.baseMonths);
        const hariKalender = maternityLeaveDays(tglMulai.value, tglSelesai.value) || MATERNITY_POLICY.baseDays;
        txtDurasi.value = `${MATERNITY_POLICY.baseDays} Hari Kalender (${MATERNITY_POLICY.baseMonths} Bulan)`;
        if (detailEl) detailEl.innerHTML = `<span class="text-pink-700 font-semibold"><i class="fa-solid fa-baby"></i> Cuti Melahirkan: ${hariKalender} hari kalender</span> <span class="text-slate-500">(3 bulan, tidak memotong cuti tahunan)</span>`;
        return hariKalender;
      }
      if (!tglSelesai.value) {
        if (detailEl) detailEl.textContent = "";
        return 0;
      }
      const d1 = new Date(tglMulai.value);
      const d2 = new Date(tglSelesai.value);
      if (d2 < d1) {
        txtDurasi.value = "Tanggal Tidak Valid";
        if (detailEl) detailEl.innerHTML = `<span class="text-rose-600 font-medium">Tanggal selesai tidak boleh sebelum tanggal mulai</span>`;
        return 0;
      }

      const detail = getLeaveWorkingDaysDetail(tglMulai.value, tglSelesai.value, calendarEvents);
      txtDurasi.value = `${detail.totalWorkingDays} Hari Kerja`;
      if (detailEl) {
        if (detail.sundaysCount > 0 || detail.holidaysCount > 0) {
          const holList = detail.skippedHolidays.map(h => `${h.name} (${h.date})`).join(", ");
          detailEl.innerHTML = `<span class="text-emerald-700 font-semibold"><i class='fa-solid fa-check' aria-hidden='true'></i> ${detail.totalWorkingDays} Hari Kerja Dihitung</span> <span class="text-slate-500">(Melewatkan ${detail.sundaysCount > 0 ? `${detail.sundaysCount} hari Minggu` : ''}${detail.sundaysCount > 0 && detail.holidaysCount > 0 ? ' & ' : ''}${detail.holidaysCount > 0 ? `${detail.holidaysCount} libur: ${holList}` : ''})</span>`;
        } else {
          detailEl.innerHTML = `<span class="text-slate-500 font-medium">Total: ${detail.totalWorkingDays} Hari Kerja (tidak termasuk Minggu & Libur Nasional/Perusahaan)</span>`;
        }
      }
      return detail.totalWorkingDays;
    }

    // Check Quota and Display Real-time Alert
    function checkQuotaAndAlert() {
      const val = catSelect.value || "";
      if (!val) {
        warnWrap.classList.add("hidden");
        warnWrap.innerHTML = "";
        return;
      }

      const isHalf = isHalfDaySelected();
      const durasiNum = isHalf ? 0.5 : (countLeaveWorkingDays(tglMulai.value, tglSelesai.value, calendarEvents) || (parseFloat(txtDurasi.value) || 0));

      // 1. CEK KETENTUAN MASA KERJA (AUTO REJECT JIKA MELEBIHI BATAS MAKSIMAL)
      // Cuti melahirkan dikecualikan: durasinya mengikuti Pasal 41, bukan batas cuti bulanan.
      if (!isMaternitySelected() && durasiNum > employeeTenure.maxLeaveDays) {
        warnWrap.classList.remove("hidden");
        warnWrap.innerHTML = `
          <div class="p-3.5 bg-rose-50 border-2 border-rose-500 rounded-xl space-y-2 text-left animate-pulse-once">
            <div class="flex items-start gap-2.5">
              <div class="p-2 bg-rose-100 rounded-xl text-rose-700 shrink-0 mt-0.5">
                <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636"/>
                </svg>
              </div>
              <div class="flex-1">
                <h4 class="text-xs font-black text-rose-900 uppercase tracking-wide flex items-center gap-1.5">
                   MELEBIHI BATAS MAKSIMAL CUTI (AUTO REJECT SISTEM)
                </h4>
                <div class="text-[11.5px] text-rose-800 mt-1 leading-relaxed space-y-1.5">
                  <p>
                    Masa kerja Anda: <b class="font-mono text-rose-950 px-1.5 py-0.5 bg-white rounded border border-rose-200">${escapeHtml(employeeTenure.tenureText)} (${escapeHtml(employeeTenure.bracketLabel)})</b>.
                  </p>
                  <p>
                    Batas maksimal cuti berturut-turut per bulan: <b class="font-mono text-rose-950 px-1.5 py-0.5 bg-white rounded border border-rose-200">${employeeTenure.maxLeaveDays} Hari Kerja</b> (tidak termasuk hari Minggu & Libur Nasional/Perusahaan).
                  </p>
                  <p>
                    Durasi yang Anda ajukan saat ini: <b class="font-mono text-rose-950 px-1.5 py-0.5 bg-white rounded border border-rose-300 font-bold">${durasiNum} Hari Kerja</b>.
                  </p>
                  <div class="p-2 bg-rose-100 rounded-lg border border-rose-300 font-bold text-rose-950 text-xs">
                    <i class='fa-solid fa-triangle-exclamation' aria-hidden='true'></i> Pengajuan ini melebihi batas ketentuan SOP cuti perusahaan (${durasiNum} &gt; ${employeeTenure.maxLeaveDays} Hari) dan akan <u>OTOMATIS DITOLAK (AUTO REJECT)</u> oleh sistem jika dikirimkan.
                  </div>

                  <!-- TABEL KETENTUAN MASA KERJA -->
                  <div class="mt-2 overflow-x-auto rounded-lg border border-rose-200 bg-white">
                    <div class="px-2 py-1 bg-rose-100/70 border-b border-rose-200 text-[10.5px] font-bold text-rose-900">
                      Tabel Batas Cuti Berdasarkan Masa Kerja (Lampiran SOP):
                    </div>
                    <table class="w-full text-[11px] text-left">
                      <thead class="bg-rose-50 text-rose-900 border-b border-rose-100 text-[10px]">
                        <tr>
                          <th class="p-1.5">Masa Kerja</th>
                          <th class="p-1.5 text-center">Tambahan Cuti</th>
                          <th class="p-1.5 text-center">Batas Maks. / Bln</th>
                        </tr>
                      </thead>
                      <tbody class="divide-y divide-rose-100 text-rose-800 text-[10.5px]">
                        <tr class="${employeeTenure.ambangTahun === 0 ? 'bg-rose-100/80 font-bold text-rose-950' : ''}">
                          <td class="p-1.5">0 s/d &lt; 6 Tahun ${employeeTenure.ambangTahun === 0 ? '← (Anda)' : ''}</td>
                          <td class="p-1.5 text-center">0 Hari</td>
                          <td class="p-1.5 text-center font-bold">Maks 2 Hari</td>
                        </tr>
                        <tr class="${employeeTenure.ambangTahun === 6 ? 'bg-rose-100/80 font-bold text-rose-950' : ''}">
                          <td class="p-1.5">6 s/d &lt; 8 Tahun ${employeeTenure.ambangTahun === 6 ? '← (Anda)' : ''}</td>
                          <td class="p-1.5 text-center">+1 Hari</td>
                          <td class="p-1.5 text-center font-bold">Maks 3 Hari</td>
                        </tr>
                        <tr class="${employeeTenure.ambangTahun === 8 ? 'bg-rose-100/80 font-bold text-rose-950' : ''}">
                          <td class="p-1.5">8 s/d &lt; 10 Tahun ${employeeTenure.ambangTahun === 8 ? '← (Anda)' : ''}</td>
                          <td class="p-1.5 text-center">+2 Hari</td>
                          <td class="p-1.5 text-center font-bold">Maks 3 Hari</td>
                        </tr>
                        <tr class="${employeeTenure.ambangTahun === 10 ? 'bg-rose-100/80 font-bold text-rose-950' : ''}">
                          <td class="p-1.5">10 s/d &lt; 11 Tahun ${employeeTenure.ambangTahun === 10 ? '← (Anda)' : ''}</td>
                          <td class="p-1.5 text-center">+3 Hari</td>
                          <td class="p-1.5 text-center font-bold">Maks 3 Hari</td>
                        </tr>
                        <tr class="${employeeTenure.ambangTahun === 11 ? 'bg-rose-100/80 font-bold text-rose-950' : ''}">
                          <td class="p-1.5">&ge; 11 Tahun ${employeeTenure.ambangTahun === 11 ? '← (Anda)' : ''}</td>
                          <td class="p-1.5 text-center">+4 Hari</td>
                          <td class="p-1.5 text-center font-bold">Maks 5 Hari</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          </div>
        `;
        return;
      }

      const catObj = leaveCategories.find(c => c.id === val || c.name === val) || {};
      const isAlphaCategory = catObj.discipline_impact === true || val.startsWith("A -") || val.toLowerCase().includes("alfa");
      const catPotong = catObj.potong_jatah || (
        val.includes("Khusus") || val.startsWith("C+ -") ? "Khusus" :
        val.includes("Akumulasi") || val.includes("Cuti Sisa") || val.startsWith("CS -") ? "Akumulasi" :
        val.includes("Potong Gaji") || val.startsWith("C- -") ? "Potong Gaji" :
        val.includes("Surat Dokter") || val.startsWith("S -") || val.includes("Dinas") || val.startsWith("D -") || val.includes("Cuti Besar") || val.startsWith("C-BESAR") ? "Tidak Dipotong" : "Tahunan"
      );

      // GATE MASA KERJA (Aturan Andela): Cuti Tahunan hanya boleh diambil
      // mulai bulan kerja ke-4. Bulan ke-1 s/d ke-3 (probation / kontrak
      // pertama 3 bulan) belum berhak. Sakit tetap bisa dicatat (mengalir
      // ke jalur verifikasi HRD/potong gaji yang sudah ada).
      if (catPotong === "Tahunan" && !/sakit/i.test(val)) {
        const joinMonths = monthsSinceJoin(currentEmpData || {});
        if (joinMonths !== null && joinMonths < 4) {
          warnWrap.classList.remove("hidden");
          warnWrap.innerHTML = `
            <div class="p-3.5 bg-amber-50 border-2 border-amber-400 rounded-xl text-left">
              <p class="text-xs font-black text-amber-950 uppercase">Belum Berhak Cuti Tahunan (Masa Kerja Bulan ke-${joinMonths + 1} dari 12)</p>
              <p class="mt-1 text-[11.5px] leading-relaxed text-amber-900">
                Aturan Masa Kerja Andela: bulan ke-1 s/d ke-3 (probation / kontrak pertama 3 bulan) <b>belum berhak</b> mengambil cuti tahunan.
                Hak cuti tahunan membuka pada <b>bulan kerja ke-4</b> dengan jatah langsung <b>3 hari</b>, lalu bertambah
                <b>+1 hari setiap bulan</b> hingga mencapai <b>12 hari penuh</b> setelah masa kerja 1 tahun.
              </p>
            </div>`;
          return;
        }
      }

      if (isAlphaCategory) {
        warnWrap.classList.remove("hidden");
        warnWrap.innerHTML = `
          <div class="p-3.5 bg-amber-50 border-2 border-amber-300 rounded-xl text-left">
            <p class="text-xs font-black text-amber-950 uppercase">Alfa — Catatan Kedisiplinan</p>
            <p class="mt-1 text-[11.5px] leading-relaxed text-amber-900">Alfa tidak mengurangi jatah cuti. Record ini masuk ke indikator kedisiplinan kinerja dan akan ditinjau HRD/Payroll karena berpotensi menimbulkan pemotongan gaji.</p>
          </div>`;
        return;
      }

      // If category is "Tidak Dipotong", hide warning
      if (catPotong === "Tidak Dipotong") {
        warnWrap.classList.add("hidden");
        warnWrap.innerHTML = "";
        return;
      }

      // If explicitly chosen Potong Gaji
      if (catPotong === "Potong Gaji" || val.includes("Potong Gaji")) {
        warnWrap.classList.remove("hidden");
        warnWrap.innerHTML = `
          <div class="p-3.5 bg-rose-50 border-2 border-rose-300 rounded-xl space-y-2 text-left">
            <div class="flex items-start gap-2.5">
              <div class="p-1.5 bg-rose-100 rounded-lg text-rose-700 shrink-0 mt-0.5">
                <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/></svg>
              </div>
              <div>
                <p class="text-xs font-black text-rose-900 uppercase">PENGAJUAN CUTI POTONG GAJI (UNPAID LEAVE)</p>
                <p class="text-[11.5px] text-rose-800 mt-0.5 leading-relaxed">
                  Pengajuan ini adalah cuti tidak berbayar dan akan <b>MEMOTONG GAJI BULANAN ANDA</b> secara prorata sebesar durasi pengajuan (<b class="font-mono">${durasiNum} Hari</b>).
                </p>
              </div>
            </div>
            <label class="flex items-start gap-2 p-2 bg-white/90 border border-rose-200 rounded-lg cursor-pointer hover:bg-white transition">
              <input type="checkbox" id="fc-force-potong-gaji" checked class="mt-0.5 w-4 h-4 text-rose-600 rounded cursor-pointer accent-rose-600">
              <span class="text-[11px] font-bold text-rose-900">Saya memahami dan menyetujui pemotongan gaji (Unpaid Leave) untuk pengajuan ini.</span>
            </label>
          </div>
        `;
        return;
      }

      // Check balance for quota-deducting categories
      let available = 0;
      let quotaLabel = "Cuti Tahunan";
      if (catPotong === "Khusus") {
        available = userBalances.sisaKhusus || 0;
        quotaLabel = "Cuti Khusus";
      } else if (catPotong === "Akumulasi") {
        available = userBalances.sisaAkumulasi || 0;
        quotaLabel = "Cuti Sisa/Akumulasi";
      } else {
        available = userBalances.sisaTahunan || 0;
        quotaLabel = "Cuti Tahunan";
      }

      if (available <= 0 || (durasiNum > 0 && durasiNum > available)) {
        const isHabis = available <= 0;
        const excessDays = isHabis ? durasiNum : (durasiNum - available);
        warnWrap.classList.remove("hidden");
        warnWrap.innerHTML = `
          <div class="p-3.5 bg-rose-50 border-2 border-rose-400 rounded-xl space-y-2.5 text-left animate-pulse-once">
            <div class="flex items-start gap-2.5">
              <div class="p-2 bg-rose-100 rounded-xl text-rose-700 shrink-0 mt-0.5">
                <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/>
                </svg>
              </div>
              <div class="flex-1">
                <h4 class="text-xs font-black text-rose-900 uppercase tracking-wide">
                   PERINGATAN: JATAH ${quotaLabel.toUpperCase()} ${isHabis ? 'TELAH HABIS (0 HARI)' : 'TIDAK MENCUKUPI'}!
                </h4>
                <div class="text-[11.5px] text-rose-800 mt-1 leading-relaxed space-y-1">
                  <p>
                    Sisa jatah ${quotaLabel} Anda: <b class="font-mono text-rose-950 px-1.5 py-0.5 bg-white rounded border border-rose-200">${available} Hari</b> • Durasi yang diajukan: <b class="font-mono text-rose-950 px-1.5 py-0.5 bg-white rounded border border-rose-200">${durasiNum} Hari</b>.
                  </p>
                  <p class="font-bold text-rose-950 bg-rose-100/90 p-2 rounded-lg border border-rose-200">
                    ${isHabis 
                      ? `Karena jatah cuti Anda habis, jika tetap memaksa mengajukan, maka SELURUH pengajuan (${durasiNum} Hari) otomatis dialihkan sebagai CUTI POTONG GAJI (Unpaid Leave).`
                      : `Terdapat kelebihan ${excessDays} Hari yang tidak tercover saldo cuti Anda. Kelebihan ini otomatis diproses sebagai CUTI POTONG GAJI (Unpaid Leave).`}
                  </p>
                </div>
              </div>
            </div>

            <label class="flex items-start gap-2.5 p-2.5 bg-white border-2 border-rose-300 rounded-xl cursor-pointer hover:bg-rose-50/70 transition shadow-2xs">
              <input type="checkbox" id="fc-force-potong-gaji" class="mt-0.5 w-4 h-4 text-rose-600 rounded cursor-pointer accent-rose-600">
              <div class="text-[11px] text-rose-950">
                <span class="font-bold block">Saya MENYETUJUI pemotongan gaji (Unpaid Leave) untuk ${isHabis ? durasiNum : excessDays} hari kerja ini.</span>
                <span class="text-[10px] text-slate-500 block">Saya memahami konsekuensi pemotongan gaji bulanan sesuai peraturan ketenagakerjaan dan SOP HRD CV Andela Jaya.</span>
              </div>
            </label>
          </div>
        `;
      } else {
        warnWrap.classList.add("hidden");
        warnWrap.innerHTML = "";
      }
    }

    tglMulai.onchange = () => {
      if (isMaternitySelected() && tglMulai.value) {
        tglSelesai.value = maternityEndDate(tglMulai.value, MATERNITY_POLICY.baseMonths);
      }
      calcDays();
      checkQuotaAndAlert();
    };
    tglSelesai.onchange = () => {
      calcDays();
      checkQuotaAndAlert();
    };

    // Handle Dynamic Category Change & Rules
    catSelect.onchange = () => {
      const val = catSelect.value || "";
      const catObj = leaveCategories.find(c => c.id === val || c.name === val) || {};
      dynWrap.classList.add("hidden");
      halfdayWrap.classList.add("hidden");
      maternityWrap?.classList.add("hidden");
      subcatWrap.classList.add("hidden");
      uploadWrap.classList.add("hidden");
      fileInput.required = false;

      syncDayTypeFromCategory(val, catObj);

      const maternitySelected = isMaternityLeave(catObj) || isMaternityLeave(val);
      if (maternitySelected) {
        maternityWrap?.classList.remove("hidden");
        if (tglMulai.value) tglSelesai.value = maternityEndDate(tglMulai.value, MATERNITY_POLICY.baseMonths);
      }

      calcDays();

      const isHalfDay = isHalfDaySelected();
      if (isHalfDay) {
        dynWrap.classList.remove("hidden");
        halfdayWrap.classList.remove("hidden");
        if (tglMulai.value) tglSelesai.value = tglMulai.value;
        syncHalfdayTimes();
      }

      if (maternitySelected) {
        dynWrap.classList.remove("hidden");
        uploadWrap.classList.remove("hidden");
        uploadLabel.textContent = "Upload Surat Keterangan Hamil dari Dokter/Bidan *";
        uploadHint.textContent = "Wajib melampirkan surat keterangan hamil yang memuat usia kehamilan dan perkiraan tanggal lahir (HPL).";
        fileInput.required = true;
      }
      else if (val.includes("Sakit dgn Surat Dokter") || val.includes("SAKIT_DOKTER") || val.startsWith("S -")) {
        dynWrap.classList.remove("hidden");
        uploadWrap.classList.remove("hidden");
        uploadLabel.textContent = "Upload Surat Keterangan Dokter / Klinik *";
        uploadHint.textContent = "Wajib melampirkan foto/PDF surat keterangan sakit resmi dari dokter/rumah sakit.";
        fileInput.required = true;
      } 
      else if (val.includes("Cuti Besar") || val.includes("CUTI_BESAR")) {
        dynWrap.classList.remove("hidden");
        subcatWrap.classList.remove("hidden");
        subcatLabel.textContent = "Kategori Cuti Besar *";
        subcatSelect.innerHTML = `
          <option value="Cuti Besar Umroh / Haji">Cuti Besar Umroh / Haji</option>
          <option value="Masa Kerja 10+ Tahun">Masa Kerja Panjang (10+ Tahun)</option>
          <option value="Lainnya">Lainnya</option>
        `;
        handleSubcatChange();
        subcatSelect.onchange = handleSubcatChange;
      }
      else if (val.includes("Cuti Khusus") || val.includes("CUTI_KHUSUS") || val.startsWith("C+ -")) {
        dynWrap.classList.remove("hidden");
        subcatWrap.classList.remove("hidden");
        uploadWrap.classList.remove("hidden");
        subcatLabel.textContent = "Kategori Cuti Khusus / Alasan Penting *";
        subcatSelect.innerHTML = `
          <option value="Pernikahan Karyawan [3 Hari]">Pernikahan Karyawan (3 Hari)</option>
          <option value="Pernikahan Anak [2 Hari]">Pernikahan Anak Karyawan (2 Hari)</option>
          <option value="Istri Melahirkan / Keguguran [2 Hari]">Istri Melahirkan / Keguguran (2 Hari)</option>
          <option value="Khitanan / Pembaptisan Anak [2 Hari]">Khitanan / Pembaptisan Anak (2 Hari)</option>
          <option value="Duka Anggota Keluarga Inti [2 Hari]">Duka Anggota Keluarga Inti (2 Hari)</option>
          <option value="Duka Anggota Keluarga Serumah [1 Hari]">Duka Anggota Keluarga Serumah (1 Hari)</option>
        `;
        uploadLabel.textContent = "Upload Bukti Pendukung (Undangan / Surat Ket. Dokter / Surat Duka) *";
        uploadHint.textContent = "Melampirkan bukti fisik pendukung untuk verifikasi jatah cuti khusus.";
        fileInput.required = true;
      }

      checkQuotaAndAlert();
    };

    function handleSubcatChange() {
      if (subcatSelect.value.includes("Umroh") || subcatSelect.value.includes("Haji")) {
        uploadWrap.classList.remove("hidden");
        uploadLabel.textContent = "Upload Bukti Pendaftaran Haji / Umroh *";
        uploadHint.textContent = "Wajib melampirkan tanda bukti pendaftaran resmi dari travel umroh/Kemenag.";
        fileInput.required = true;
      } else {
        uploadWrap.classList.add("hidden");
        fileInput.required = false;
      }
    }

    // Submit Handler
    document.getElementById("form-cuti-complex").onsubmit = async (e) => {
      e.preventDefault();

      const catVal = catSelect.value;
      const catObj = leaveCategories.find(c => c.id === catVal || c.name === catVal) || {};
      const catName = catObj.name || catObj.id || catVal;
      const isHalfDay = isHalfDaySelected();
      const isMaternity = isMaternityLeave(catObj) || isMaternityLeave(catVal);
      const isAlphaCategory = catObj.discipline_impact === true || catVal.startsWith("A -") || catName.toLowerCase().includes("alfa");

      let count = 0;
      if (isHalfDay) {
        count = 0.5;
        tglSelesai.value = tglMulai.value;
      } else if (isMaternity) {
        if (!tglSelesai.value) tglSelesai.value = maternityEndDate(tglMulai.value, MATERNITY_POLICY.baseMonths);
        count = maternityLeaveDays(tglMulai.value, tglSelesai.value) || MATERNITY_POLICY.baseDays;
      } else {
        count = countLeaveWorkingDays(tglMulai.value, tglSelesai.value, calendarEvents);
        if (count === 0) count = 1;
      }

      // KETENTUAN MASA KERJA - AUTO REJECT IF EXCEEDED
      // Cuti melahirkan mengikuti Pasal 41 (3 bulan), bukan batas cuti bulanan.
      const isAutoReject = !isMaternity && count > employeeTenure.maxLeaveDays;
      if (isAutoReject) {
        const confirmAutoReject = await confirmDialog(
          ` PERINGATAN AUTO REJECT SISTEM\n\n` +
          `Sesuai ketentuan SOP Perusahaan:\n` +
          `• Masa Kerja Anda: ${employeeTenure.tenureText} (${employeeTenure.bracketLabel})\n` +
          `• Batas Maksimal Pengambilan Cuti: ${employeeTenure.maxLeaveDays} Hari Kerja (tidak termasuk Minggu & Libur Nasional)\n` +
          `• Jumlah Hari yang Diajukan: ${count} Hari Kerja\n\n` +
          `Pengajuan ini MELEBIHI KETENTUAN dan akan DITOLAK OTOMATIS (AUTO REJECT) oleh sistem dengan status REJECTED.\n\n` +
          `Apakah Anda ingin tetap memproses pengajuan ini (langsung tercatat ditolak di riwayat)?`,
          { title: "Konfirmasi Auto Reject", danger: true }
        );
        if (!confirmAutoReject) {
          toast("Pengajuan cuti dibatalkan.", "info");
          return;
        }
      }

      const catPotong = catObj.potong_jatah || (
        catVal.includes("Khusus") || catVal.startsWith("C+ -") ? "Khusus" :
        catVal.includes("Akumulasi") || catVal.includes("Cuti Sisa") || catVal.startsWith("CS -") ? "Akumulasi" :
        catVal.includes("Potong Gaji") || catVal.startsWith("C- -") ? "Potong Gaji" :
        catVal.includes("Surat Dokter") || catVal.startsWith("S -") || catVal.includes("Dinas") || catVal.startsWith("D -") || catVal.includes("Cuti Besar") || catVal.startsWith("C-BESAR") ? "Tidak Dipotong" : "Tahunan"
      );

      // GATE MASA KERJA (Aturan Andela): blokir keras pengajuan Cuti Tahunan
      // pada bulan kerja ke-1 s/d ke-3. Sakit tetap bisa dicatat (jalur HRD).
      if (catPotong === "Tahunan" && !/sakit/i.test(catVal)) {
        const joinMonths = monthsSinceJoin(currentEmpData || {});
        if (joinMonths !== null && joinMonths < 4) {
          toast(
            `Pengajuan diblokir Aturan Masa Kerja: bulan kerja ke-1 s/d ke-3 (probation/kontrak pertama) belum berhak cuti tahunan. Hak cuti terbuka di bulan kerja ke-4 (jatah 3 hari), bertambah +1/bulan hingga 12 hari setelah 1 tahun.`,
            "warning"
          );
          return;
        }
      }

      let availableQuota = 0;
      if (catPotong === "Khusus") availableQuota = userBalances.sisaKhusus || 0;
      else if (catPotong === "Akumulasi") availableQuota = userBalances.sisaAkumulasi || 0;
      else if (catPotong === "Tahunan") availableQuota = userBalances.sisaTahunan || 0;

      const isDirectPotongGaji = catPotong === "Potong Gaji" || catVal.includes("Potong Gaji");
      const isQuotaExceeded = (catPotong !== "Tidak Dipotong" && !isDirectPotongGaji) && (availableQuota <= 0 || count > availableQuota);
      const isPotongGajiApplied = isQuotaExceeded || isDirectPotongGaji;
      const excessDays = isDirectPotongGaji ? count : (availableQuota <= 0 ? count : (count - availableQuota));

      // VALIDATION ALERT & CONFIRMATION DIALOG IF QUOTA EXHAUSTED OR INSUFFICIENT
      if (!isAutoReject && isPotongGajiApplied) {
        const chkAgree = document.getElementById("fc-force-potong-gaji");
        if (!chkAgree || !chkAgree.checked) {
          const okConfirm = await confirmDialog(
            ` PERINGATAN PEMOTONGAN GAJI (UNPAID LEAVE)\n\n` +
            `Jatah cuti Anda ${availableQuota <= 0 ? 'telah HABIS (0 Hari)' : 'tidak mencukupi (Sisa jatah: ' + availableQuota + ' Hari)'}.\n` +
            `Total durasi yang diajukan: ${count} Hari Kerja\n` +
            `Jumlah hari yang akan MEMOTONG GAJI: ${excessDays} Hari Kerja\n\n` +
            `Apakah Anda tetap ingin memaksakan pengajuan cuti ini dengan konsekuensi PEMOTONGAN GAJI BULANAN?`,
            { title: "Konfirmasi Pemotongan Gaji", danger: true }
          );
          if (!okConfirm) {
            toast("Pengajuan cuti dibatalkan karena tidak menyetujui pemotongan gaji.", "info");
            return;
          }
        }
      }

      const btnSubmit = document.getElementById("btn-submit-cuti");
      btnSubmit.disabled = true;
      btnSubmit.textContent = isAutoReject ? "Sedang Memproses Penolakan Otomatis..." : "Sedang Mengupload & Menyimpan...";

      try {
        const subCat = !subcatWrap.classList.contains("hidden") ? subcatSelect.value : "";

        let uploadedUrls = [];
        if (fileInput.files && fileInput.files.length > 0) {
          for (let i = 0; i < fileInput.files.length; i++) {
            const url = await uploadFileToDrive(fileInput.files[i], `Cuti/${session.username}`);
            if (url) uploadedUrls.push(url);
          }
        }
        const uploadedUrl = uploadedUrls.join(", ");

        const selectedSesi = isHalfDay ? (document.querySelector('input[name="fc_halfday_session"]:checked')?.value || "Cuti Pagi") : "";
        const waktuKeluar = isHalfDay ? (jamKeluar.value || "08:00") : "";
        const waktuMasuk = isHalfDay ? (jamMasuk.value || "12:00") : "";

        const refNo = genId("CUTI");
        const nowIso = new Date().toISOString();
        const approvalFlow = ["ATASAN", "HRD"];

        const autoRejectNote = isAutoReject
          ? `[AUTO REJECT SISTEM]: Jumlah hari cuti yang diajukan (${count} hari kerja, tidak termasuk Minggu & Libur Nasional) melebihi batas maksimal ketentuan masa kerja (${employeeTenure.maxLeaveDays} hari untuk kategori ${employeeTenure.bracketLabel} [${employeeTenure.tenureText}]). Sesuai ketentuan SOP perusahaan, pengajuan ini otomatis ditolak.`
          : null;

        const potongGajiNote = isPotongGajiApplied
          ? `Jatah cuti ${availableQuota <= 0 ? 'habis (0 hari)' : 'tidak mencukupi (sisa ' + availableQuota + ' hari)'}. Diajukan potong gaji sebanyak ${excessDays} hari kerja.`
          : null;

        const payload = {
          id: refNo,
          no_referensi: refNo,
          tgl: nowIso,
          nik: session.nik || "-",
          nik_pemohon: session.nik || "-",
          nama_pemohon: session.nama,
          pemohon: session.nama,
          cabang: session.cabang || "-",
          form_id: "F-ISO-CUTI",
          id_form: "F-ISO-CUTI",
          tipe_form: "FORM_CUTI",
          nama_form: "Pengajuan Cuti Karyawan",
          kategori_cuti: catName,
          jenis_cuti: catVal,
          sub_kategori: subCat,
          sesi_cuti: selectedSesi,
          jam_keluar: waktuKeluar,
          jam_masuk: waktuMasuk,
          jam_kembali: waktuMasuk,
          waktu_keluar: waktuKeluar,
          waktu_masuk: waktuMasuk,
          tanggal_mulai: tglMulai.value,
          tanggal_selesai: isHalfDay ? tglMulai.value : tglSelesai.value,
          jumlah_hari: count,
          isHalfDay,
          is_half_day: isHalfDay,
          tipe_hari: isHalfDay ? "Setengah Hari" : "Hari Penuh",
          is_maternity: isMaternity,
          maternity_documents_required: isMaternity ? MATERNITY_DOCUMENT_GROUPS.flatMap(g => g.items.filter(i => i.required).map(i => i.id)) : null,
          rencana_kembali_kerja: isMaternity ? maternityReturnDate(tglMulai.value, MATERNITY_POLICY.baseMonths) : null,
          pejabat_pengganti: document.getElementById("fc-pengganti").value,
          no_telepon: document.getElementById("fc-phone").value.trim(),
          alasan: document.getElementById("fc-alasan").value.trim(),
          lampiran_url: uploadedUrl || null,
          sisa_tahunan: userBalances.sisaTahunan || 0,
          sisa_khusus: userBalances.sisaKhusus || 0,
          sisa_akumulasi: userBalances.sisaAkumulasi || 0,

          // Masa Kerja & Validasi Ketentuan
          masa_kerja: employeeTenure.tenureText,
          masa_kerja_tahun: employeeTenure.tenureYears,
          kategori_masa_kerja: employeeTenure.bracketLabel,
          max_cuti_diperbolehkan: employeeTenure.maxLeaveDays,
          is_auto_reject: isAutoReject,
          auto_reject_reason: autoRejectNote,

          // Status & Detail Potong Gaji
          is_potong_gaji: isPotongGajiApplied,
          potong_gaji: isPotongGajiApplied,
          potong_gaji_hari: isPotongGajiApplied ? excessDays : 0,
          tipe_potong: isPotongGajiApplied ? "Potong Gaji" : catPotong,
          catatan_potong_gaji: potongGajiNote,
          payroll_consent: isPotongGajiApplied,
          payroll_consent_at: isPotongGajiApplied ? nowIso : null,
          payroll_consent_text: isPotongGajiApplied ? `Saya memahami dan menyetujui pemotongan gaji secara proporsional sebesar ${excessDays} hari kerja.` : null,
          is_alfa: isAlphaCategory,
          discipline_impact: isAlphaCategory,
          salary_deduction_review_required: isAlphaCategory,

          detail: {
            jenis_cuti: catVal,
            sub_kategori: subCat,
            sesi_cuti: selectedSesi,
            jam_keluar: waktuKeluar,
            jam_masuk: waktuMasuk,
            jam_kembali: waktuMasuk,
            waktu_keluar: waktuKeluar,
            waktu_masuk: waktuMasuk,
            tanggal_mulai: tglMulai.value,
            tanggal_akhir: isHalfDay ? tglMulai.value : tglSelesai.value,
            jumlah_hari: count,
            isHalfDay,
            is_half_day: isHalfDay,
            tipe_hari: isHalfDay ? "Setengah Hari" : "Hari Penuh",
            is_maternity: isMaternity,
            rencana_kembali_kerja: isMaternity ? maternityReturnDate(tglMulai.value, MATERNITY_POLICY.baseMonths) : null,
            alasan: document.getElementById("fc-alasan").value.trim(),
            pejabat_pengganti: document.getElementById("fc-pengganti").value,
            no_telepon: document.getElementById("fc-phone").value.trim(),
            cabang: session.cabang || "-",
            sisa_tahunan: userBalances.sisaTahunan || 0,
            sisa_khusus: userBalances.sisaKhusus || 0,
            sisa_akumulasi: userBalances.sisaAkumulasi || 0,
            masa_kerja: employeeTenure.tenureText,
            kategori_masa_kerja: employeeTenure.bracketLabel,
            max_cuti_diperbolehkan: employeeTenure.maxLeaveDays,
            is_auto_reject: isAutoReject,
            auto_reject_reason: autoRejectNote,
            is_potong_gaji: isPotongGajiApplied,
            potong_gaji: isPotongGajiApplied,
            potong_gaji_hari: isPotongGajiApplied ? excessDays : 0,
            catatan_potong_gaji: potongGajiNote,
            payroll_consent: isPotongGajiApplied,
            payroll_consent_at: isPotongGajiApplied ? nowIso : null,
            is_alfa: isAlphaCategory,
            discipline_impact: isAlphaCategory,
            salary_deduction_review_required: isAlphaCategory
          },
          approval_flow: approvalFlow,
          approval_steps: isAutoReject ? ["REJECTED", "REJECTED"] : ["PENDING", "PENDING"],
          status_final: isAutoReject ? "REJECTED" : "MENUNGGU",
          status: isAutoReject ? "REJECTED" : "MENUNGGU",
          notification_status: "MENUNGGU_PENGIRIMAN_MANUAL",
          catatan_penolakan: isAutoReject ? [autoRejectNote] : [],
          createdAt: nowIso
        };

        await setDoc(doc(db, COL.DATA_PENGAJUAN, refNo), payload);

        if (isAutoReject) {
          toast(` Pengajuan Cuti Ditolak Otomatis (Auto Reject): Durasi ${count} hari kerja melebihi batas maksimal masa kerja Anda (${employeeTenure.maxLeaveDays} hari).`, "error");
        } else {
          toast(isPotongGajiApplied 
            ? "Pengajuan cuti potong gaji tersimpan. Email dan notifikasi menunggu dikirim manual oleh HRD."
            : "Pengajuan cuti tersimpan. Email dan notifikasi menunggu dikirim manual oleh HRD.",
            "success"
          );
        }

        closeModal();
        await loadData();
      } catch (err) {
        console.error("Error submitting leave request:", err);
        toast(`Gagal mengirim pengajuan cuti: ${err.message}`, "error");
        btnSubmit.disabled = false;
        btnSubmit.textContent = "Kirim Pengajuan Cuti";
      }
    };
  }

  btnOpen.onclick = openFormCutiModal;
  await loadData();

  return { unmount() {} };
}
