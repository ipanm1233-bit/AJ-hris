import { db, COL, collection, getDocs, doc, setDoc, getDoc, updateDoc, query, where } from "../firebase-config.js";
import { fsGetAll, fsAdd, fsUpdate, fsDelete, openModal, closeModal, toast, toNumber, escapeHtml, genId, fmtDateShort, confirmDialog, sendEmailNotif, buildStandardEmailHtml, notifyUser, getTargetsForRole, generateAndSaveCutiDocument, printFormCutiFisik, downloadFormCutiPdf, generateStandardFormCutiHtml, smartParseDate, getCalculatedJatahCuti, calculateLeaveHistoryBalances, getCarryoverPercentage, calculateCarryoverJatah, ensureXlsxLoaded, getCutiDeductionCategory, getEmployeeTenureInfo, countLeaveWorkingDays, getLeaveWorkingDaysDetail, isIndonesianNationalHoliday, TABEL_CUTI_PENGHARGAAN_MASA_KERJA, generateHtmlAsPdfBase64, downloadHtmlAsPdf, getBranchEmailNotificationSettings } from "../utils.js";
import { avatar, emptyState, skeletonRows, badge } from "../components.js";
import { FULL_ACCESS_ROLES, ATASAN_VIEW_ROLES, getBawahanNames, hasPermission } from "../auth.js";
import { COMPANY_NAME, logoImgTag, isoDocHeaderTable } from "../branding.js";
import { generateCutiDocViaGAS, uploadFileToDrive } from "../gas-integration.js";
import { isSickLeave, isDoctorCertifiedSickLeave, resolveEffectiveLeaveDeduction, isLegacyHalfDayLeave, resolveLeaveDayMode, LEAVE_DAY_MODE } from "../leave-policy.mjs";
import {
  MATERNITY_LEAVE_TYPE,
  MATERNITY_POLICY,
  MATERNITY_DOCUMENT_GROUPS,
  isMaternityLeave,
  buildMaternityChecklistSummaryHtml,
  buildMaternityLeaveFormHtml,
  buildMaternityCertificateHtml,
  buildMaternityChecklistHtml,
  buildMaternityDocumentPackageHtml,
  maternityEndDate,
  maternityLeaveDays,
  maternityReturnDate
} from "../maternity-leave.mjs";
import { leaveInputDate, leaveInputDisplay, matchesLeaveExportPeriod } from "../leave-export.mjs";
import { getAutoJatahTahunan } from "../leave-entitlement.mjs";
import { getCarryoverRate, computeCarryoverFromLeftover } from "../leave-carryover.mjs";
import { resolveLeaveQuotaContext } from "../leave-quota-context.mjs";
import { resolveLeaveBranchScope, filterEmployeesForLeaveBranch, filterLeaveRowsForBranch, filterLeaveRowsForEmployees, filterActiveLeaveEmployees } from "../leave-scope.mjs";
import { leaveApprovalSelectHtml } from "../leave-approval-ui.js";
import { applyMasterCutiApprovalStatus } from "../leave-approval-service.js";

const DEFAULT_LEAVE_TYPES = [
 { id: "C", name: "Cuti Tahunan", potong: "Tahunan", count: 1 },
 { id: "C1/2", name: "Cuti Setengah Hari", potong: "Tahunan", count: 0.5 },
 { id: "C+", name: "Cuti Khusus", potong: "Khusus", count: 1 },
 { id: "C+I", name: "Izin (Cuti Khusus)", potong: "Tidak Dipotong", count: 0 },
 { id: "S", name: "Sakit dgn Surat Dokter", potong: "Tidak Dipotong", count: 0 },
 { id: "S-", name: "Sakit tanpa Surat Dokter", potong: "Tahunan", count: 1 },
 { id: "CB", name: "Cuti Bersama", potong: "Tahunan", count: 1 },
 { ...MATERNITY_LEAVE_TYPE },
 { id: "C-", name: "Cuti Potong Gaji", potong: "Potong Gaji", count: 1 },
 { id: "C-1/2", name: "Cuti Potong Gaji Setengah Hari", potong: "Potong Gaji", count: 0.5, requires_payroll_consent: true },
 { id: "A", name: "Alfa", potong: "Tidak Dipotong", count: 0, discipline_impact: true, salary_deduction_review: true },
 { id: "CS", name: "Cuti Sisa", potong: "Akumulasi", count: 1 },
 { id: "C+1/2", name: "Cuti Khusus Setengah Hari", potong: "Khusus", count: 0.5 },
 { id: "D", name: "Dinas Luar Kota", potong: "Tidak Dipotong", count: 0 },
 { id: "C-BESAR", name: "Cuti Besar", potong: "Tidak Dipotong", count: 0 }
];

function withMandatoryLeaveTypes(configured = []) {
 const merged = [...configured];
 DEFAULT_LEAVE_TYPES.forEach(required => {
  if (!merged.some(item => String(item.id || "").trim().toUpperCase() === required.id)) merged.push({ ...required });
 });
 return merged;
}

/**
 * Kontak pada Form Cuti selalu memakai alamat domisili karyawan.
 * Alamat KTP tidak boleh dipakai sebagai fallback.
 */
function leaveFormContact(employee, data = {}, fallback = "-") {
  const clean = (value) => {
    const text = String(value ?? "").trim();
    return text && text !== "-" ? text : "";
  };
  const existing = (clean(data.alamat_dan_hp) || clean(data.kontak))
    .replace(/^\s*\/\s*/, "")
    .replace(/\s*\/\s*$/, "")
    .trim();
  if (existing && /[A-Za-z]/.test(existing)) return existing;
  const address = clean(employee?.alamat) || clean(employee?.alamat_domisili);
  const phone = clean(data.no_telepon) || clean(data.no_hp)
    || clean(employee?.no_hp_aktif) || clean(employee?.no_hp)
    || (!/[A-Za-z]/.test(existing) ? existing : "");
  if (address && phone) return `${address} / ${phone}`;
  return address || phone || fallback;
}

export function checkIsHalfDay(cfgOrNameOrId) {
  if (!cfgOrNameOrId) return false;
  if (typeof cfgOrNameOrId === "object") return isLegacyHalfDayLeave(cfgOrNameOrId);
  return isLegacyHalfDayLeave({ name: String(cfgOrNameOrId) });
}

export async function mount(container, { session }) {
 // Load library XLSX jika belum ter-load untuk fitur import Excel
 if (!window.XLSX) {
 const script = document.createElement('script');
 script.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
 document.head.appendChild(script);
 }

 const role = (session.role || "").toUpperCase();
 const isFullAccess = FULL_ACCESS_ROLES.includes(role);
 const isAtasanView = !isFullAccess && ATASAN_VIEW_ROLES.includes(role);
 const canViewAll = isFullAccess || role === "GM" || await hasPermission("cuti.view_all", session);
 const leaveBranchScope = resolveLeaveBranchScope({ role, branch: session?.cabang, canViewAll });
 const isBranchScopedPic = Boolean(leaveBranchScope);
 const canManage = isFullAccess; // hanya HRD/SUPERADMIN/DIREKTUR yang boleh atasi/edit/import/reset

 container.innerHTML = `
 <div class="max-w-7xl mx-auto space-y-6 pb-10">
 <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 pb-4">
 <div>
 <h1 class="text-2xl font-bold text-slate-800">Manajemen Cuti</h1>
 <p class="text-sm text-slate-500 mt-1">${canManage ? "Kelola jatah cuti, input izin manual, cetak form fisik, ekspor data Excel, serta kalkulasi reset & import." : isBranchScopedPic ? `Mode PIC Cabang ${escapeHtml(leaveBranchScope)} — hanya menampilkan karyawan cabang ini.` : canViewAll ? "Mode lihat saja (read-only) — menampilkan seluruh data cuti karyawan." : "Mode lihat saja — hanya menampilkan data dalam lingkup akun Anda."}</p>
 </div>
 <div class="flex flex-wrap items-center gap-2">
 ${canManage ? `
 <button id="btn-maternity-package" class="bg-pink-600 hover:bg-pink-700 text-white px-3.5 py-2 rounded-lg text-xs font-bold transition shadow-sm flex items-center gap-2">
 <i class="fa-solid fa-baby"></i>
 Paket Cuti Melahirkan
 </button>
 <button id="btn-setting-cuti" class="bg-slate-800 hover:bg-slate-900 text-white px-3.5 py-2 rounded-lg text-xs font-bold transition shadow-sm flex items-center gap-2">
 <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"/><path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/></svg>
 Atur Jenis Cuti
 </button>` : ""}
 </div>
 </div>

 <!-- FILTER & EXPORT BAR (TARIK RIWAYAT & JATAH EXCEL SESUAI FILTER CABANG & PERIODE TANGGAL) -->
 <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
   <div class="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
     <!-- FILTER CONTROLS -->
     <div class="flex flex-wrap items-end gap-3">
       <div>
         <label class="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
           <i class="fa-solid fa-building-user text-slate-400 mr-1"></i> Filter Cabang
         </label>
         <select id="cuti-filter-cabang" class="bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 pl-3 pr-8 py-2 rounded-xl border border-slate-200 focus:border-maroon-500 outline-none transition cursor-pointer min-w-[170px]">
           <option value="">Semua Cabang</option>
         </select>
       </div>

       <div>
         <label class="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">Dasar Periode Riwayat</label>
         <select id="cuti-filter-date-basis" class="bg-slate-50 text-xs font-semibold text-slate-700 px-3 py-2 rounded-xl border border-slate-200 focus:border-maroon-500 outline-none cursor-pointer">
           <option value="leave">Tanggal Pelaksanaan Cuti</option>
           <option value="input">Waktu Input HRD</option>
         </select>
       </div>

       <div>
         <label class="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
           <i class="fa-solid fa-calendar-days text-slate-400 mr-1"></i> Dari Tanggal
         </label>
         <input type="date" id="cuti-filter-start-date" class="bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 px-3 py-2 rounded-xl border border-slate-200 focus:border-maroon-500 outline-none transition cursor-pointer">
       </div>

       <div>
         <label class="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
           <i class="fa-solid fa-calendar-days text-slate-400 mr-1"></i> Sampai Tanggal
         </label>
         <input type="date" id="cuti-filter-end-date" class="bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 px-3 py-2 rounded-xl border border-slate-200 focus:border-maroon-500 outline-none transition cursor-pointer">
       </div>

       <button id="btn-reset-filter" class="px-3 py-2 text-xs font-semibold text-slate-500 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition flex items-center gap-1.5" title="Reset filter cabang dan tanggal">
         <i class="fa-solid fa-rotate-left"></i> Reset
       </button>
     </div>

     <!-- TOMBOL EXPORT EXCEL -->
     <div class="flex flex-wrap items-center gap-2.5 pt-2 xl:pt-0 border-t xl:border-t-0 border-slate-100">
       <!-- TARIK RIWAYAT CUTI EXCEL -->
       <button id="btn-export-riwayat-excel" class="bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white px-3.5 py-2 rounded-xl text-xs font-bold transition shadow-sm flex items-center gap-2" title="Tarik riwayat cuti Excel berdasarkan periode pelaksanaan atau waktu penginputan HRD">
         <i class="fa-solid fa-file-excel text-sm"></i>
         <span>Tarik Riwayat Cuti (Excel)</span>
       </button>

       <!-- TARIK JATAH CUTI TERAKHIR EXCEL -->
       <button id="btn-export-jatah-excel" class="bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white px-3.5 py-2 rounded-xl text-xs font-bold transition shadow-sm flex items-center gap-2" title="Tarik data jatah dan saldo cuti karyawan terakhir format Excel (.xlsx) berdasarkan filter cabang">
         <i class="fa-solid fa-table-list text-sm"></i>
         <span>Tarik Jatah Cuti (Excel)</span>
       </button>
     </div>
   </div>
 </div>

 ${(canManage || canViewAll) ? `
 <!-- TAB NAVIGASI UTAMA -->
 <div class="ui-tabs">
 <button id="tab-mode-cards" class="ui-tab active">
 <i class="fa-solid fa-address-card text-sm"></i> Daftar Card Karyawan
 </button>
 ${canManage ? `
 <button id="tab-mode-table" class="ui-tab">
 <i class="fa-solid fa-file-excel text-sm"></i> Atur Jatah &amp; Import Excel (SK 018)
 </button>` : ""}
 <button id="tab-mode-global" class="ui-tab">
 <i class="fa-solid fa-table-list text-sm"></i> Daftar Semua Cuti
 </button>
 </div>` : ""}

 <!-- PANEL 1: CARDS GRID (DAFTAR CARD KARYAWAN) -->
 <div id="panel-view-cards" class="space-y-4">
 <div class="flex flex-wrap items-center justify-between gap-3">
 <div class="relative w-full sm:w-72">
 <input type="text" id="cuti-search" placeholder="Cari nama karyawan / jabatan..." class="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg outline-none focus:border-maroon-400">
 <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4 text-slate-400 absolute left-3 top-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg>
 </div>
 </div>
 <div id="cuti-cards-wrap" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
 <div class="col-span-full">${skeletonRows(3)}</div>
 </div>
 </div>

 <!-- PANEL 2: TABEL EXCEL & RESET OTOMATIS (SK 018) -->
 ${canManage ? `
 <div id="panel-view-table" class="hidden space-y-4">
 <div class="bg-blue-50 border border-blue-200 p-4 rounded-xl text-blue-900 text-xs leading-relaxed space-y-2">
 <p class="font-bold text-sm"> Pengaturan & Reset Otomatis Jatah Cuti (SK No.018/HRGA-AJ/XII/2024)</p>
 <p>HRD dapat menginput <strong>Sisa Cuti Tahun Lalu</strong> secara manual di tabel di bawah ini atau melalui file Excel. Perhitungan carryover (akumulasi) kini berjalan otomatis per tahun kuota: sisa cuti tahunan tahun sebelumnya &times; persentase masa kerja (0% / 50% / 100%) langsung terupdate untuk tahun berjalan, 2027, dan tahun-tahun berikutnya. Tombol <strong>Reset Otomatis</strong> menyimpan snapshot carryover tahun berikutnya sesuai basis manual/riwayat saat ini.</p>
 <p class="font-mono bg-white px-2 py-1 rounded border border-blue-100 text-[11px] inline-block">Format Kolom Excel: NIK | Nama Karyawan | Jatah Cuti Tahunan | Jatah Cuti Khusus | Jatah Cuti Akumulasi | Sisa Cuti Tahun Lalu</p>
 </div>

 <div class="flex flex-wrap items-center justify-between gap-3">
 <div class="relative w-full sm:w-72">
 <input type="text" id="cuti-table-search" placeholder="Cari nama karyawan..." class="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg outline-none focus:border-maroon-400">
 <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4 text-slate-400 absolute left-3 top-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg>
 </div>
 <div class="flex items-center gap-2">
 <input type="file" id="excel-upload" accept=".xlsx, .xls" class="hidden">
 <button id="btn-import-excel" class="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-3.5 py-2 rounded-lg transition shadow-sm">
 <i class="fa-solid fa-file-import"></i> Import Excel
 </button>
 <button id="btn-reset-tahunan" class="flex items-center gap-2 bg-maroon-700 hover:bg-maroon-800 text-white text-xs font-bold px-3.5 py-2 rounded-lg transition shadow-sm">
 <i class="fa-solid fa-rotate"></i> Reset Otomatis
 </button>
 </div>
 </div>

 <div class="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
 <div class="overflow-x-auto">
 <table class="w-full text-xs text-left">
 <thead class="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold uppercase">
 <tr>
 <th class="py-3 px-4">Karyawan</th>
 <th class="py-3 px-4">Masa Kerja</th>
 <th class="py-3 px-4 text-center">Cuti Tahunan<br><span class="font-normal normal-case text-[10px] text-slate-400">(Awal / Pakai / Sisa)</span></th>
 <th class="py-3 px-4 text-center">Cuti Khusus<br><span class="font-normal normal-case text-[10px] text-slate-400">(Awal / Pakai / Sisa)</span></th>
 <th class="py-3 px-4 text-center">Carryover (Akumulasi)<br><span class="font-normal normal-case text-[10px] text-slate-400">(Awal / Pakai / Sisa)</span></th>
 <th class="py-3 px-4 text-center">Sisa Cuti Thn Lalu<br><span class="font-normal normal-case text-[10px] text-slate-400">(Manual HRD)</span></th>
 <th class="py-3 px-4 text-center">Aksi</th>
 </tr>
 </thead>
 <tbody id="cuti-tbody" class="divide-y divide-slate-100">
 <tr><td colspan="7" class="py-10 text-center text-slate-400">Memuat data karyawan...</td></tr>
 </tbody>
 </table>
 </div>
 </div>
 </div>` : ""}

 <!-- PANEL 3: DAFTAR SEMUA CUTI -->
 ${(canManage || canViewAll) ? `
 <div id="panel-view-global" class="hidden space-y-4">
 <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
 <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-3">
 <div>
 <h2 class="text-sm font-bold text-slate-800">Daftar Semua Cuti Karyawan</h2>
 <p class="text-[11px] text-slate-400">Seluruh riwayat cuti sesuai cabang, divisi, periode, dan pencarian.</p>
 </div>
 <span id="global-cuti-count" class="text-[11px] font-bold text-slate-500 bg-slate-100 px-2.5 py-1 rounded-full">0 data</span>
 </div>
 <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
 <label class="text-xs font-semibold text-slate-600">Dari tanggal<input id="global-cuti-from" type="date" class="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"></label>
 <label class="text-xs font-semibold text-slate-600">Sampai tanggal<input id="global-cuti-to" type="date" class="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"></label>
 <label class="text-xs font-semibold text-slate-600">Cabang<select id="global-cuti-branch" class="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs bg-white"><option value="">Semua cabang</option></select></label>
 <label class="text-xs font-semibold text-slate-600">Divisi<select id="global-cuti-division" class="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs bg-white"><option value="">Semua divisi</option></select></label>
 <label class="text-xs font-semibold text-slate-600">Cari<input id="global-cuti-search" type="search" placeholder="Nama, NIK, jenis cuti..." class="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"></label>
 </div>
 </div>
 <div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
 <div class="max-h-[65vh] overflow-auto">
 <table class="w-full">
 <thead class="bg-slate-50 text-slate-600 uppercase sticky top-0">
 <tr>
 <th class="px-3 py-2 text-left text-xs">Nama</th>
 <th class="px-3 py-2 text-left text-xs">NIK</th>
 <th class="px-3 py-2 text-left text-xs">Jenis Cuti</th>
 <th class="px-3 py-2 text-left text-xs">Tanggal Mulai</th>
 <th class="px-3 py-2 text-left text-xs">Cabang</th>
 <th class="px-3 py-2 text-left text-xs">Divisi</th>
 </tr>
 </thead>
 <tbody id="global-cuti-body"></tbody>
 </table>
 </div>
 </div>
 </div>` : ""}
 </div>
 `;

 // TABS SWITCHER (Cards vs Table vs Daftar Semua Cuti)
 const tabCards = container.querySelector("#tab-mode-cards");
 const tabTable = container.querySelector("#tab-mode-table");
 const tabGlobal = container.querySelector("#tab-mode-global");
 const panelCards = container.querySelector("#panel-view-cards");
 const panelTable = container.querySelector("#panel-view-table");
 const panelGlobal = container.querySelector("#panel-view-global");

 const activateCutiTab = (tabKey) => {
  const tabMap = { cards: tabCards, table: tabTable, global: tabGlobal };
  const panelMap = { cards: panelCards, table: panelTable, global: panelGlobal };
  Object.entries(tabMap).forEach(([key, button]) => {
   if (button) button.classList.toggle("active", key === tabKey);
  });
  Object.entries(panelMap).forEach(([key, panel]) => {
   if (panel) panel.classList.toggle("hidden", key !== tabKey);
  });
  if (tabKey === "global") renderGlobalCutiPanel();
 };

 tabCards?.addEventListener("click", () => activateCutiTab("cards"));
 tabTable?.addEventListener("click", () => activateCutiTab("table"));
 tabGlobal?.addEventListener("click", () => activateCutiTab("global"));

 const wrap = container.querySelector("#cuti-cards-wrap");
 const searchInput = container.querySelector("#cuti-search");
 const searchTableInput = container.querySelector("#cuti-table-search");
 const filterCabang = container.querySelector("#cuti-filter-cabang");
 const filterDateBasis = container.querySelector("#cuti-filter-date-basis");
 const filterStartDate = container.querySelector("#cuti-filter-start-date");
 const filterEndDate = container.querySelector("#cuti-filter-end-date");
 const btnResetFilter = container.querySelector("#btn-reset-filter");
 const btnExportRiwayat = container.querySelector("#btn-export-riwayat-excel");
 const btnExportJatah = container.querySelector("#btn-export-jatah-excel");

 // Default tanggal filter
 const curYear = new Date().getFullYear();
 if (filterStartDate && !filterStartDate.value) {
   filterStartDate.value = `${curYear}-01-01`;
 }
 if (filterEndDate && !filterEndDate.value) {
   const today = new Date();
   const mm = String(today.getMonth() + 1).padStart(2, '0');
   const dd = String(today.getDate()).padStart(2, '0');
   filterEndDate.value = `${curYear}-${mm}-${dd}`;
 }

 function toDateYmd(val) {
   if (!val) return null;
   if (typeof val === "string") {
     const trimmed = val.trim();
     const m = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
     if (m) return `${m[1]}-${m[2]}-${m[3]}`;
     const d = smartParseDate(trimmed);
     if (d && !isNaN(d.getTime())) {
       const y = d.getFullYear();
       const mm = String(d.getMonth() + 1).padStart(2, '0');
       const dd = String(d.getDate()).padStart(2, '0');
       return `${y}-${mm}-${dd}`;
     }
     return trimmed.substring(0, 10);
   }
   if (typeof val === "object") {
     if (val.toDate && typeof val.toDate === "function") {
       const d = val.toDate();
       if (!isNaN(d.getTime())) {
         const y = d.getFullYear();
         const mm = String(d.getMonth() + 1).padStart(2, '0');
         const dd = String(d.getDate()).padStart(2, '0');
         return `${y}-${mm}-${dd}`;
       }
     }
     if (val instanceof Date && !isNaN(val.getTime())) {
       const y = val.getFullYear();
       const mm = String(val.getMonth() + 1).padStart(2, '0');
       const dd = String(val.getDate()).padStart(2, '0');
       return `${y}-${mm}-${dd}`;
     }
   }
   return null;
 }

 function populateCabangDropdown() {
   if (!filterCabang) return;
   if (isBranchScopedPic) {
     filterCabang.innerHTML = `<option value="${escapeHtml(leaveBranchScope)}">${escapeHtml(leaveBranchScope)} (${allKaryawan.length} Karyawan)</option>`;
     filterCabang.value = leaveBranchScope;
     filterCabang.disabled = true;
     filterCabang.title = `Akses dibatasi untuk Cabang ${leaveBranchScope}`;
     return;
   }
   const currentVal = filterCabang.value;
   const branches = [...new Set(allKaryawan.map(k => (k.cabang || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "id", { sensitivity: "base" }));
   
   filterCabang.innerHTML = `<option value="">Semua Cabang (${allKaryawan.length} Karyawan)</option>` + 
     branches.map(b => {
       const count = allKaryawan.filter(k => (k.cabang || "").trim().toUpperCase() === b.toUpperCase()).length;
       return `<option value="${escapeHtml(b)}">${escapeHtml(b)} (${count} Karyawan)</option>`;
     }).join("");
   
   if (currentVal && branches.includes(currentVal)) {
     filterCabang.value = currentVal;
   }
 }

 function applyFilters() {
   const selectedCabang = (filterCabang?.value || "").trim().toUpperCase();
   const cardTerm = (searchInput?.value || "").trim().toLowerCase();
   const tableTerm = (searchTableInput?.value || "").trim().toLowerCase();

   const filteredForCards = allKaryawan.filter(k => {
     const matchCabang = !selectedCabang || (k.cabang || "").trim().toUpperCase() === selectedCabang;
     const matchSearch = !cardTerm || 
       (k.nama_karyawan || "").toLowerCase().includes(cardTerm) || 
       (k.jabatan || "").toLowerCase().includes(cardTerm) || 
       (k.nik || k.nik_karyawan || "").toLowerCase().includes(cardTerm);
     return matchCabang && matchSearch;
   });

   const filteredForTable = allKaryawan.filter(k => {
     const matchCabang = !selectedCabang || (k.cabang || "").trim().toUpperCase() === selectedCabang;
     const matchSearch = !tableTerm || 
       (k.nama_karyawan || "").toLowerCase().includes(tableTerm) || 
       (k.nik || k.nik_karyawan || "").toLowerCase().includes(tableTerm) ||
       (k.jabatan || "").toLowerCase().includes(tableTerm);
     return matchCabang && matchSearch;
   });

   renderCards(filteredForCards);
   renderTable(filteredForTable);
 }

  // Helper untuk menyimpan perubahan jatah cuti karyawan ke Firestore secara konsisten & sinkron
  async function syncSaveEmployeeLeave(emp, payload) {
    const cleanPayload = {};
    for (const [k, v] of Object.entries(payload)) {
      if (v !== undefined) {
        cleanPayload[k] = v;
      }
    }

    if (emp.id) {
      await updateDoc(doc(db, COL.MASTER_KARYAWAN, String(emp.id)), cleanPayload);
    }

    try {
      const empNik = (emp.nik || emp.nik_karyawan || "").toString().trim();
      const empName = (emp.nama_karyawan || "").toString().trim();
      if (empNik || empName) {
        const qColl = collection(db, COL.MASTER_KARYAWAN);
        const matches = [];
        if (empNik) {
          const snapNik = await getDocs(query(qColl, where("nik_karyawan", "==", empNik)));
          snapNik.forEach(d => { if (d.id !== emp.id) matches.push(d.id); });
          const snapNikAlt = await getDocs(query(qColl, where("nik", "==", empNik)));
          snapNikAlt.forEach(d => { if (d.id !== emp.id) matches.push(d.id); });
        }
        if (empName) {
          const snapName = await getDocs(query(qColl, where("nama_karyawan", "==", empName)));
          snapName.forEach(d => { if (d.id !== emp.id) matches.push(d.id); });
        }
        const uniqueOtherDocIds = [...new Set(matches)];
        for (const otherId of uniqueOtherDocIds) {
          await updateDoc(doc(db, COL.MASTER_KARYAWAN, otherId), cleanPayload).catch(() => {});
        }
      }
    } catch (err) {
      console.warn("Sinkronisasi doc alternatif:", err);
    }

    Object.assign(emp, cleanPayload);
    for (const other of allKaryawan) {
      if (other !== emp) {
        const oNik = (other.nik || other.nik_karyawan || "").toString().trim();
        const oName = (other.nama_karyawan || "").toString().trim();
        const empNik = (emp.nik || emp.nik_karyawan || "").toString().trim();
        const empName = (emp.nama_karyawan || "").toString().trim();
        if ((empNik && oNik === empNik) || (empName && oName === empName)) {
          Object.assign(other, cleanPayload);
        }
      }
    }
  }

  let allKaryawan = [], allCuti = [], leaveConfig = [];
  let calendarEvents = [];
 let terpakaiMap = {};
 let bawahanNames = null;

 async function loadData() {
 try {
 const [snapK, snapC, snapCfg, snapCal] = await Promise.all([
 fsGetAll(COL.MASTER_KARYAWAN),
 fsGetAll(COL.MASTER_CUTI),
 getDoc(doc(db, COL.APP_SETTINGS, "leave_types")),
 fsGetAll(COL.KALENDER_HR).catch(() => [])
 ]);
 calendarEvents = snapCal || [];
 
 if (isAtasanView && bawahanNames === null) {
 bawahanNames = await getBawahanNames(session.nama);
 }

    const rawActive = filterActiveLeaveEmployees(snapK);
    const uniqueMap = new Map();
    for (const k of rawActive) {
      const nikKey = (k.nik_karyawan || k.nik || "").toString().trim().toUpperCase();
      const nameKey = (k.nama_karyawan || "").toString().trim().toUpperCase();
      const key = nikKey || nameKey;
      if (!uniqueMap.has(key)) {
        uniqueMap.set(key, k);
      } else {
        const existing = uniqueMap.get(key);
        if (k.jatah_cuti_tahunan !== undefined) existing.jatah_cuti_tahunan = k.jatah_cuti_tahunan;
        if (k.jatah_tahunan !== undefined) existing.jatah_tahunan = k.jatah_tahunan;
        if (k.jatah_cuti_tahunan_manual !== undefined) existing.jatah_cuti_tahunan_manual = k.jatah_cuti_tahunan_manual;
        if (k.jatah_cuti_khusus !== undefined) existing.jatah_cuti_khusus = k.jatah_cuti_khusus;
        if (k.jatah_khusus !== undefined) existing.jatah_khusus = k.jatah_khusus;
        if (k.jatah_cuti_akumulasi !== undefined) existing.jatah_cuti_akumulasi = k.jatah_cuti_akumulasi;
        if (k.jatah_akumulasi !== undefined) existing.jatah_akumulasi = k.jatah_akumulasi;
        if (k.sisa_cuti_tahun_lalu !== undefined) existing.sisa_cuti_tahun_lalu = k.sisa_cuti_tahun_lalu;
      }
    }
    allKaryawan = Array.from(uniqueMap.values());
 // canViewAll (mis. GM) harus melihat SELURUH karyawan, bukan hanya dirinya sendiri.
 const canSeeAllEmployees = isFullAccess || canViewAll;
 if (isBranchScopedPic) {
  allKaryawan = filterEmployeesForLeaveBranch(allKaryawan, leaveBranchScope);
 } else if (isAtasanView) {
  const bset = new Set(bawahanNames || []);
  if (session?.nama) bset.add(session.nama);
 allKaryawan = allKaryawan.filter(k => bset.has(k.nama_karyawan));
 } else if (!canSeeAllEmployees) {
  const sessionNik = String(session?.nik || '').trim().toUpperCase();
  const sessionName = String(session?.nama || '').trim().toUpperCase();
  allKaryawan = allKaryawan.filter(k =>
    (sessionNik && String(k.nik || k.nik_karyawan || '').trim().toUpperCase() === sessionNik) ||
    (sessionName && String(k.nama_karyawan || '').trim().toUpperCase() === sessionName)
  );
 }
 allKaryawan.sort((a, b) => (a.nama_karyawan || "").localeCompare(b.nama_karyawan || "", "id", { sensitivity: "base" }));

 allCuti = isBranchScopedPic
  ? filterLeaveRowsForBranch(snapC, allKaryawan, leaveBranchScope)
  : canSeeAllEmployees ? snapC : filterLeaveRowsForEmployees(snapC, allKaryawan);
 
 if (snapCfg.exists() && snapCfg.data().types) {
 leaveConfig = withMandatoryLeaveTypes(snapCfg.data().types);
 } else {
 leaveConfig = [...DEFAULT_LEAVE_TYPES];
 }

 populateCabangDropdown();
 calculateBalances();
 applyFilters();
 if (panelGlobal && !panelGlobal.classList.contains("hidden")) renderGlobalCutiPanel();
 } catch(e) { 
 if (wrap) wrap.innerHTML = `<div class="col-span-full text-red-500">Error: ${e.message}</div>`; 
 }
 }

  function calculateBalances() {
    terpakaiMap = {};
    const currentYear = new Date().getFullYear();
    allCuti.forEach(r => {
      const key = r.nama_karyawan;
      if (!key) return;
      const st = (r.status_final || r.status || "").toUpperCase();
      if (st.includes("REJECT") || st.includes("TOLAK") || st.includes("BATAL") || st.includes("CANCEL")) return;

      const rowYear = parseInt(r.tahun) || (r.tanggal ? new Date(r.tanggal).getFullYear() : currentYear);
      if (rowYear !== currentYear) return;
      if (!terpakaiMap[key]) terpakaiMap[key] = { Tahunan: 0, Khusus: 0, Akumulasi: 0 };
      
      const deduction = getCutiDeductionCategory(r);
      if (!deduction.isDeducted || deduction.count <= 0) return;

      if (deduction.category === "Tahunan") {
        terpakaiMap[key].Tahunan += deduction.count;
      } else if (deduction.category === "Khusus") {
        terpakaiMap[key].Khusus += deduction.count;
      } else if (deduction.category === "Akumulasi") {
        terpakaiMap[key].Akumulasi += deduction.count;
      }
    });
  }

 function getSisa(k, targetYear = null, refDate = null) {
 const empCuti = allCuti.filter(c => c.nama_karyawan === k.nama_karyawan || (k.nik && c.nik === k.nik));
 const calc = getCalculatedJatahCuti(k, empCuti, targetYear, refDate);
 return {
 jatahTahunan: calc.jatahTahunan,
 jatahKhusus: calc.jatahKhusus,
 jatahAkumulasi: calc.jatahAkumulasi,
 Tahunan: calc.sisaTahunan,
 Khusus: calc.sisaKhusus,
 Akumulasi: calc.sisaAkumulasi,
 used: {
   Tahunan: calc.usedTahunan,
   Khusus: calc.usedKhusus,
   Akumulasi: calc.usedAkumulasi
 }
 };
 }

 function renderCards(list) {
 if (!wrap) return;
 if (!list.length) { wrap.innerHTML = `<div class="col-span-full">${emptyState("Karyawan tidak ditemukan")}</div>`; return; }
 
 wrap.innerHTML = list.map(k => {
 const sisa = getSisa(k);
 return `
 <div data-karyawan-id="${k.id}" class="bg-white rounded-2xl border border-slate-200 shadow-sm hover:shadow-md hover:border-maroon-300 transition cursor-pointer overflow-hidden flex flex-col">
 <div class="p-4 flex items-center gap-3 border-b border-slate-100 bg-slate-50/50">
 ${avatar(k.nama_karyawan, "w-12 h-12 text-sm")}
 <div class="flex-1 min-w-0">
 <p class="font-bold text-slate-800 truncate">${escapeHtml(k.nama_karyawan)}</p>
 <p class="text-[11px] text-slate-500 truncate">${escapeHtml(k.jabatan || "-")} • ${escapeHtml(k.cabang || "-")}</p>
 </div>
 </div>
 
 <div class="p-3 bg-white grid grid-cols-3 gap-2 text-center flex-1">
 <!-- TAHUNAN -->
 <div class="p-2 bg-blue-50/80 rounded-xl border border-blue-100 flex flex-col justify-between">
 <div>
 <p class="text-[9px] text-blue-900 font-bold uppercase tracking-wider mb-1">Tahunan</p>
 <div class="text-[10px] text-slate-500 flex justify-between px-1 mb-1">
 <span>Awal: <strong>${sisa.jatahTahunan}</strong></span>
 <span>Pakai: <strong class="text-amber-700">${sisa.used.Tahunan}</strong></span>
 </div>
 </div>
 <div class="pt-1 border-t border-blue-200/60">
 <p class="text-[9px] text-slate-400 font-medium">Sisa Saldo</p>
 <p class="text-base font-black text-blue-700">${sisa.Tahunan} <span class="text-[10px] font-normal text-slate-500">Hari</span></p>
 </div>
 </div>

 <!-- KHUSUS -->
 <div class="p-2 bg-emerald-50/80 rounded-xl border border-emerald-100 flex flex-col justify-between">
 <div>
 <p class="text-[9px] text-emerald-900 font-bold uppercase tracking-wider mb-1">Khusus</p>
 <div class="text-[10px] text-slate-500 flex justify-between px-1 mb-1">
 <span>Awal: <strong>${sisa.jatahKhusus}</strong></span>
 <span>Pakai: <strong class="text-amber-700">${sisa.used.Khusus}</strong></span>
 </div>
 </div>
 <div class="pt-1 border-t border-emerald-200/60">
 <p class="text-[9px] text-slate-400 font-medium">Sisa Saldo</p>
 <p class="text-base font-black text-emerald-700">${sisa.Khusus} <span class="text-[10px] font-normal text-slate-500">Hari</span></p>
 </div>
 </div>

 <!-- AKUMULASI -->
 <div class="p-2 bg-amber-50/80 rounded-xl border border-amber-100 flex flex-col justify-between">
 <div>
 <p class="text-[9px] text-amber-900 font-bold uppercase tracking-wider mb-1">Akumulasi</p>
 <div class="text-[10px] text-slate-500 flex justify-between px-1 mb-1">
 <span>Awal: <strong>${sisa.jatahAkumulasi}</strong></span>
 <span>Pakai: <strong class="text-amber-700">${sisa.used.Akumulasi}</strong></span>
 </div>
 </div>
 <div class="pt-1 border-t border-amber-200/60">
 <p class="text-[9px] text-slate-400 font-medium">Sisa Saldo</p>
 <p class="text-base font-black text-amber-700">${sisa.Akumulasi} <span class="text-[10px] font-normal text-slate-500">Hari</span></p>
 </div>
 </div>
 </div>

 <div class="px-3.5 py-2 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
 <span>Kelola Cuti & Izin</span>
 <span class="font-bold text-maroon-700">Detail &rarr;</span>
 </div>
 </div>
 `;
 }).join("");

 wrap.querySelectorAll("[data-karyawan-id]").forEach(card => {
 card.onclick = () => openEmployeeModal(allKaryawan.find(x => x.id === card.dataset.karyawanId));
 });
 }

 function renderTable(list) {
		const tbody = container.querySelector("#cuti-tbody");
		if (!tbody) return;

		if (!list.length) {
			tbody.innerHTML = `<tr><td colspan="7" class="p-6 text-center text-slate-400">Belum ada data karyawan aktif.</td></tr>`;
			return;
		}

		const now = new Date();
		tbody.innerHTML = list.map(k => {
			let masaKerjaStr = "-";
			if (k.tanggal_join) {
				const join = smartParseDate(k.tanggal_join);
				if (join) {
					const diffMonths = (now.getFullYear() - join.getFullYear()) * 12 + (now.getMonth() - join.getMonth());
					const yrs = Math.floor(diffMonths / 12);
					const mths = diffMonths % 12;
					masaKerjaStr = yrs > 0 ? `${yrs} Thn ${mths} Bln` : `${mths} Bln`;
				}
			}

			const sisa = getSisa(k);

			return `
			<tr class="hover:bg-slate-50/50 transition">
				<td class="py-3 px-4">
					<p class="font-bold text-slate-800">${escapeHtml(k.nama_karyawan)}</p>
					<p class="text-[11px] text-slate-400 font-medium">${escapeHtml(k.nik || k.nik_karyawan || "-")}</p>
				</td>
				<td class="py-3 px-4 text-slate-600 font-medium text-xs">${masaKerjaStr}</td>
				
				<!-- CUTI TAHUNAN -->
				<td class="py-3 px-4 text-center">
					<div class="inline-flex flex-col items-center gap-1">
						<div class="flex items-center gap-1">
							<span class="text-[10px] text-slate-500 font-medium">Awal:</span>
							<input type="number" step="0.5" min="0" data-edit-tahunan="${k.id}" value="${sisa.jatahTahunan}" title="Edit Jatah Tahunan Awal (Manual HRD)" class="w-14 text-center px-1 py-0.5 border border-slate-200 rounded text-xs font-bold text-blue-800 bg-blue-50/40 focus:bg-white focus:border-blue-500 outline-none">
						</div>
						<div class="flex items-center gap-1">
							<span class="bg-blue-100 text-blue-900 font-black px-2 py-0.5 rounded text-[11px]">Sisa: ${sisa.Tahunan} Hari</span>
							<span class="text-[10px] text-slate-400 font-mono">(${sisa.used.Tahunan} pki)</span>
						</div>
					</div>
				</td>

				<!-- CUTI KHUSUS -->
				<td class="py-3 px-4 text-center">
					<div class="inline-flex flex-col items-center gap-1">
						<div class="flex items-center gap-1">
							<span class="text-[10px] text-slate-500 font-medium">Awal:</span>
							<input type="number" step="0.5" min="0" data-edit-khusus="${k.id}" value="${sisa.jatahKhusus}" title="Edit Jatah Khusus Awal (Manual HRD)" class="w-14 text-center px-1 py-0.5 border border-slate-200 rounded text-xs font-bold text-emerald-800 bg-emerald-50/40 focus:bg-white focus:border-emerald-500 outline-none">
						</div>
						<div class="flex items-center gap-1">
							<span class="bg-emerald-100 text-emerald-900 font-black px-2 py-0.5 rounded text-[11px]">Sisa: ${sisa.Khusus} Hari</span>
							<span class="text-[10px] text-slate-400 font-mono">(${sisa.used.Khusus} pki)</span>
						</div>
					</div>
				</td>

				<!-- CARRYOVER AKUMULASI -->
				<td class="py-3 px-4 text-center">
					<div class="inline-flex flex-col items-center gap-1">
						<div class="flex items-center gap-1">
							<span class="text-[10px] text-slate-500 font-medium">Awal:</span>
							<input type="number" step="0.5" min="0" data-edit-akumulasi="${k.id}" value="${sisa.jatahAkumulasi}" title="Edit Jatah Akumulasi Awal (Manual HRD)" class="w-14 text-center px-1 py-0.5 border border-slate-200 rounded text-xs font-bold text-amber-800 bg-amber-50/40 focus:bg-white focus:border-amber-500 outline-none">
						</div>
						<div class="flex items-center gap-1">
							<span class="bg-amber-100 text-amber-900 font-black px-2 py-0.5 rounded text-[11px]">Sisa: ${sisa.Akumulasi} Hari</span>
							<span class="text-[10px] text-slate-400 font-mono">(${sisa.used.Akumulasi} pki)</span>
						</div>
						${k.cuti_akumulasi_expired ? `<p class="text-[9px] text-amber-600 font-medium">Hangus ${escapeHtml(k.cuti_akumulasi_expired)}</p>` : ""}
					</div>
				</td>

				<!-- SISA CUTI TAHUN LALU (INPUT MANUAL) -->
				<td class="py-3 px-4 text-center">
					<div class="flex flex-col items-center gap-1">
						<input type="number" step="0.5" min="0" data-sisa-lalu="${k.id}"
							value="${k.sisa_cuti_tahun_lalu ?? ""}" placeholder="-" title="Input Sisa Cuti Tahun Lalu (Manual HRD)"
							class="w-16 text-center px-1.5 py-1 border border-slate-200 rounded text-xs font-semibold text-slate-700 bg-slate-50 focus:bg-white focus:border-maroon-400 outline-none">
						${(k.sisa_cuti_tahun_lalu === undefined || k.sisa_cuti_tahun_lalu === null) ? `<span class="text-[9px] text-slate-400">Kosong</span>` : ""}
					</div>
				</td>

				<!-- AKSI -->
				<td class="py-3 px-4 text-center">
					<button type="button" data-btn-edit-karyawan-jatah="${k.id}" class="bg-maroon-50 hover:bg-maroon-100 text-maroon-700 hover:text-maroon-800 px-2.5 py-1.5 rounded-lg font-bold text-[11px] border border-maroon-200 transition inline-flex items-center gap-1 shadow-2xs" title="Edit Rinci Jatah Cuti Karyawan">
						<i class="fa-solid fa-pen-to-square"></i> Edit
					</button>
				</td>
			</tr>
			`;
		}).join("");

		// Event listener inline edit tahunan
		tbody.querySelectorAll("[data-edit-tahunan]").forEach(inp => {
			inp.addEventListener("change", async () => {
				const id = inp.dataset.editTahunan;
				const val = parseFloat(inp.value) || 0;
				try {
					const emp = allKaryawan.find(k => k.id === id);
					if (emp) {
						await syncSaveEmployeeLeave(emp, { 
							jatah_cuti_tahunan: val,
							jatah_tahunan: val,
							jatah_cuti_tahunan_manual: true
						});
					}
					calculateBalances();
					renderTable(allKaryawan);
					renderCards(allKaryawan);
					toast(`Jatah Cuti Tahunan ${emp?.nama_karyawan || ''} diperbarui: ${val} Hari`, "success");
				} catch (e) {
					toast("Gagal menyimpan: " + e.message, "error");
				}
			});
		});

		// Event listener inline edit khusus
		tbody.querySelectorAll("[data-edit-khusus]").forEach(inp => {
			inp.addEventListener("change", async () => {
				const id = inp.dataset.editKhusus;
				const val = parseFloat(inp.value) || 0;
				try {
					const emp = allKaryawan.find(k => k.id === id);
					if (emp) {
						await syncSaveEmployeeLeave(emp, { 
							jatah_cuti_khusus: val,
							jatah_khusus: val
						});
					}
					calculateBalances();
					renderTable(allKaryawan);
					renderCards(allKaryawan);
					toast(`Jatah Cuti Khusus ${emp?.nama_karyawan || ''} diperbarui: ${val} Hari`, "success");
				} catch (e) {
					toast("Gagal menyimpan: " + e.message, "error");
				}
			});
		});

		// Event listener inline edit akumulasi
		tbody.querySelectorAll("[data-edit-akumulasi]").forEach(inp => {
			inp.addEventListener("change", async () => {
				const id = inp.dataset.editAkumulasi;
				const val = parseFloat(inp.value) || 0;
				try {
					const emp = allKaryawan.find(k => k.id === id);
					if (emp) {
						await syncSaveEmployeeLeave(emp, { 
							jatah_cuti_akumulasi: val,
							jatah_akumulasi: val,
							jatah_cuti_akumulasi_manual: true,
							jatah_cuti_akumulasi_tahun: new Date().getFullYear()
						});
					}
					calculateBalances();
					renderTable(allKaryawan);
					renderCards(allKaryawan);
					toast(`Jatah Cuti Akumulasi ${emp?.nama_karyawan || ''} diperbarui: ${val} Hari`, "success");
				} catch (e) {
					toast("Gagal menyimpan: " + e.message, "error");
				}
			});
		});

		// Event listener inline edit sisa cuti tahun lalu
		tbody.querySelectorAll("[data-sisa-lalu]").forEach(inp => {
			inp.addEventListener("change", async () => {
				const id = inp.dataset.sisaLalu;
				const val = inp.value === "" ? null : (parseFloat(inp.value) || 0);
				try {
					const emp = allKaryawan.find(k => k.id === id);
					let jAkumulasiBaru = 0;
					if (val !== null && val > 0 && emp) {
						jAkumulasiBaru = calculateCarryoverJatah(val, emp.tanggal_join);
					}
					if (emp) {
						await syncSaveEmployeeLeave(emp, { 
							sisa_cuti_tahun_lalu: val,
							jatah_cuti_akumulasi: jAkumulasiBaru,
							jatah_akumulasi: jAkumulasiBaru,
							jatah_cuti_akumulasi_manual: false
						});
					}
					calculateBalances();
					renderTable(allKaryawan);
					renderCards(allKaryawan);
					toast("Sisa cuti tahun lalu dan jatah akumulasi berhasil diperbarui", "success");
				} catch (e) {
					toast("Gagal menyimpan: " + e.message, "error");
				}
			});
		});

		// Tombol edit modal
		tbody.querySelectorAll("[data-btn-edit-karyawan-jatah]").forEach(btn => {
			btn.onclick = () => {
				const emp = allKaryawan.find(k => k.id === btn.dataset.btnEditKaryawanJatah);
				if (emp) openEmployeeModal(emp, { defaultTab: "edit" });
			};
		});
	}

	if (filterCabang) {
 filterCabang.onchange = applyFilters;
 }

 if (searchInput) {
 searchInput.oninput = applyFilters;
 }

 if (searchTableInput) {
 searchTableInput.oninput = applyFilters;
 }

 if (btnResetFilter) {
 btnResetFilter.onclick = () => {
 if (filterCabang) filterCabang.value = isBranchScopedPic ? leaveBranchScope : "";
 if (filterDateBasis) filterDateBasis.value = "leave";
 if (filterStartDate) filterStartDate.value = `${curYear}-01-01`;
 if (filterEndDate) {
 const today = new Date();
 const mm = String(today.getMonth() + 1).padStart(2, '0');
 const dd = String(today.getDate()).padStart(2, '0');
 filterEndDate.value = `${curYear}-${mm}-${dd}`;
 }
 if (searchInput) searchInput.value = "";
 if (searchTableInput) searchTableInput.value = "";
 applyFilters();
 toast("Filter telah direset", "info");
 };
 }

 // EKSPOR RIWAYAT CUTI (EXCEL)
 async function exportRiwayatCutiExcel() {
 try {
 await ensureXlsxLoaded();
 if (!window.XLSX) throw new Error("Library Excel (SheetJS) belum siap. Silakan coba beberapa detik lagi.");

 const selectedCabang = (filterCabang?.value || "").trim();
 const startDate = (filterStartDate?.value || "").trim();
 const endDate = (filterEndDate?.value || "").trim();
 const dateBasis = filterDateBasis?.value === "input" ? "input" : "leave";

 // Saring riwayat cuti
 const filtered = allCuti.filter(c => {
 // Mode bawahan untuk atasan
 if (isAtasanView && bawahanNames && !bawahanNames.includes(c.nama_karyawan)) {
 return false;
 }

 // Filter Cabang
 const emp = allKaryawan.find(k => k.nama_karyawan === c.nama_karyawan || (k.nik && c.nik === k.nik));
 if (selectedCabang) {
 const empCabang = (emp?.cabang || c.cabang || "").trim().toUpperCase();
 if (empCabang !== selectedCabang.toUpperCase()) return false;
 }

 // Filter Rentang Tanggal
 const cStart = toDateYmd(c.tanggal || c.tanggal_mulai || c.tgl_mulai);
 const cEnd = toDateYmd(c.tanggal_selesai || c.tgl_selesai || c.tanggal || c.tanggal_mulai) || cStart;
 return matchesLeaveExportPeriod(c, { basis: dateBasis, start: startDate, end: endDate, leaveStart: cStart, leaveEnd: cEnd });
 });

 if (filtered.length === 0) {
 toast("Tidak ada data riwayat cuti yang sesuai dengan filter cabang dan periode tanggal yang dipilih.", "warning");
 return;
 }

 // Urutkan data berdasarkan tanggal terbaru
 filtered.sort((a, b) => {
 const da = dateBasis === "input" ? leaveInputDate(a) : toDateYmd(a.tanggal || a.tanggal_mulai);
 const db = dateBasis === "input" ? leaveInputDate(b) : toDateYmd(b.tanggal || b.tanggal_mulai);
 return (db || "").localeCompare(da || "");
 });

 const exportRows = filtered.map((c, idx) => {
 const emp = allKaryawan.find(k => k.nama_karyawan === c.nama_karyawan || (k.nik && c.nik === k.nik)) || {};
 const tglMulai = toDateYmd(c.tanggal || c.tanggal_mulai || c.tgl_mulai) || c.tanggal || "-";
 const tglSelesai = toDateYmd(c.tanggal_selesai || c.tgl_selesai) || tglMulai;
 const tglPengajuan = leaveInputDisplay(c);

 return {
 "No": idx + 1,
 "NIK": emp.nik || emp.nik_karyawan || c.nik || "-",
 "Nama Karyawan": c.nama_karyawan || emp.nama_karyawan || "-",
 "Cabang": emp.cabang || c.cabang || "-",
 "Jabatan": emp.jabatan || c.jabatan || "-",
 "Divisi": emp.divisi || c.divisi || "-",
 "Jenis Cuti / Izin": c.type_cuti || c.kategori_cuti || "-",
 "Kategori Pemotongan": getCutiDeductionCategory(c).category,
 "Tanggal Mulai": tglMulai,
 "Tanggal Selesai": tglSelesai,
 "Sesi Cuti": c.sesi || (c.type_cuti && c.type_cuti.includes("1/2") ? "Setengah Hari" : "Full Day"),
 "Durasi (Hari)": parseFloat(c.count || c.jumlah_hari) || 0,
 "Keterangan / Alasan": c.keterangan_cuti || c.alasan || "-",
 "Status Pengajuan": c.status_final || c.status || "APPROVED",
 "Waktu Input HRD": tglPengajuan,
 "Diinput Oleh": c.diinput_oleh || c.created_by || "-",
 "Disetujui Oleh": c.disetujui_oleh || c.atasan || "-"
 };
 });

 const ws = window.XLSX.utils.json_to_sheet(exportRows);
 ws['!cols'] = [
 { wch: 6 },  // No
 { wch: 15 }, // NIK
 { wch: 28 }, // Nama Karyawan
 { wch: 18 }, // Cabang
 { wch: 22 }, // Jabatan
 { wch: 16 }, // Divisi
 { wch: 26 }, // Jenis Cuti / Izin
 { wch: 20 }, // Kategori Pemotongan
 { wch: 15 }, // Tanggal Mulai
 { wch: 15 }, // Tanggal Selesai
 { wch: 15 }, // Sesi Cuti
 { wch: 14 }, // Durasi (Hari)
 { wch: 36 }, // Keterangan / Alasan
 { wch: 18 }, // Status Pengajuan
 { wch: 24 }, // Waktu Input HRD
 { wch: 20 }, // Diinput Oleh
 { wch: 24 }  // Disetujui Oleh
 ];

 const wb = window.XLSX.utils.book_new();
 window.XLSX.utils.book_append_sheet(wb, ws, "Riwayat Cuti");

 const cabangTag = (selectedCabang || "SEMUA_CABANG").replace(/[^a-zA-Z0-9_-]/g, '_');
 const startTag = startDate || "AWAL";
 const endTag = endDate || "AKHIR";
 const filename = `Riwayat_Cuti_${dateBasis === "input" ? "INPUT_HRD" : "PELAKSANAAN"}_${cabangTag}_${startTag}_sd_${endTag}.xlsx`;

 window.XLSX.writeFile(wb, filename);
 toast(`Berhasil menarik ${exportRows.length} data riwayat cuti (${filename})`, "success");
 } catch (err) {
 console.error(err);
 toast("Gagal mengekspor riwayat cuti: " + err.message, "error");
 }
 }

 // EKSPOR JATAH CUTI TERAKHIR (EXCEL)
 async function exportJatahCutiExcel() {
 try {
 await ensureXlsxLoaded();
 if (!window.XLSX) throw new Error("Library Excel (SheetJS) belum siap. Silakan coba beberapa detik lagi.");

 const selectedCabang = (filterCabang?.value || "").trim();

 let targetEmployees = allKaryawan;
 if (selectedCabang) {
 targetEmployees = targetEmployees.filter(k => (k.cabang || "").trim().toUpperCase() === selectedCabang.toUpperCase());
 }

 if (targetEmployees.length === 0) {
 toast("Tidak ada data karyawan pada cabang yang dipilih.", "warning");
 return;
 }

 const now = new Date();
 const exportRows = targetEmployees.map((k, idx) => {
 const sisa = getSisa(k);
 let masaKerjaStr = "-";
 if (k.tanggal_join) {
 const join = smartParseDate(k.tanggal_join);
 if (join) {
 const diffMonths = (now.getFullYear() - join.getFullYear()) * 12 + (now.getMonth() - join.getMonth());
 const yrs = Math.floor(diffMonths / 12);
 const mths = diffMonths % 12;
 masaKerjaStr = yrs > 0 ? `${yrs} Thn ${mths} Bln` : `${mths} Bln`;
 }
 }
 const totalSisa = (sisa.Tahunan || 0) + (sisa.Khusus || 0) + (sisa.Akumulasi || 0);

 return {
 "No": idx + 1,
 "NIK": k.nik || k.nik_karyawan || "-",
 "Nama Karyawan": k.nama_karyawan || "-",
 "Cabang": k.cabang || "-",
 "Jabatan": k.jabatan || "-",
 "Divisi": k.divisi || "-",
 "Tanggal Join": k.tanggal_join || "-",
 "Masa Kerja": masaKerjaStr,
 "Jatah Tahunan (Awal)": sisa.jatahTahunan ?? 0,
 "Cuti Tahunan Terpakai": sisa.used.Tahunan ?? 0,
 "Sisa Cuti Tahunan": sisa.Tahunan ?? 0,
 "Jatah Khusus (Awal)": sisa.jatahKhusus ?? 0,
 "Cuti Khusus Terpakai": sisa.used.Khusus ?? 0,
 "Sisa Cuti Khusus": sisa.Khusus ?? 0,
 "Jatah Akumulasi (Carryover)": sisa.jatahAkumulasi ?? 0,
 "Akumulasi Terpakai": sisa.used.Akumulasi ?? 0,
 "Sisa Cuti Akumulasi": sisa.Akumulasi ?? 0,
 "Sisa Cuti Tahun Lalu (Manual HRD)": k.sisa_cuti_tahun_lalu ?? "-",
 "Total Sisa Cuti Aktif": totalSisa
 };
 });

 const ws = window.XLSX.utils.json_to_sheet(exportRows);
 ws['!cols'] = [
 { wch: 6 },  // No
 { wch: 15 }, // NIK
 { wch: 28 }, // Nama Karyawan
 { wch: 18 }, // Cabang
 { wch: 22 }, // Jabatan
 { wch: 16 }, // Divisi
 { wch: 15 }, // Tanggal Join
 { wch: 16 }, // Masa Kerja
 { wch: 20 }, // Jatah Tahunan (Awal)
 { wch: 20 }, // Cuti Tahunan Terpakai
 { wch: 18 }, // Sisa Cuti Tahunan
 { wch: 18 }, // Jatah Khusus (Awal)
 { wch: 18 }, // Cuti Khusus Terpakai
 { wch: 16 }, // Sisa Cuti Khusus
 { wch: 26 }, // Jatah Akumulasi (Carryover)
 { wch: 18 }, // Akumulasi Terpakai
 { wch: 18 }, // Sisa Cuti Akumulasi
 { wch: 30 }, // Sisa Cuti Tahun Lalu (Manual HRD)
 { wch: 20 }  // Total Sisa Cuti Aktif
 ];

 const wb = window.XLSX.utils.book_new();
 window.XLSX.utils.book_append_sheet(wb, ws, "Jatah & Sisa Cuti");

 const cabangTag = (selectedCabang || "SEMUA_CABANG").replace(/[^a-zA-Z0-9_-]/g, '_');
 const filename = `Rekap_Jatah_Cuti_${cabangTag}_${now.getFullYear()}.xlsx`;

 window.XLSX.writeFile(wb, filename);
 toast(`Berhasil menarik ${exportRows.length} data jatah cuti karyawan (${filename})`, "success");
 } catch (err) {
 console.error(err);
 toast("Gagal mengekspor data jatah cuti: " + err.message, "error");
 }
 }

 if (btnExportRiwayat) {
 btnExportRiwayat.onclick = exportRiwayatCutiExcel;
 }

 if (btnExportJatah) {
 btnExportJatah.onclick = exportJatahCutiExcel;
 }

 // WIRING EXCEL IMPORT & RESET OTOMATIS
	const btnImport = container.querySelector("#btn-import-excel");
	const fileInput = container.querySelector("#excel-upload");
	if (btnImport && fileInput) {
		btnImport.onclick = () => fileInput.click();
		fileInput.onchange = (e) => {
			const file = e.target.files[0];
			if (!file) return;

			const reader = new FileReader();
			reader.onload = async (event) => {
				try {
					if (!window.XLSX) throw new Error("Library Excel (SheetJS) sedang dimuat, coba beberapa detik lagi.");
					const data = new Uint8Array(event.target.result);
					const workbook = XLSX.read(data, {type: 'array'});
					const worksheet = workbook.Sheets[workbook.SheetNames[0]];
					const json = XLSX.utils.sheet_to_json(worksheet);

					if (json.length === 0) throw new Error("File Excel kosong atau format tidak terbaca.");

					btnImport.disabled = true;
					btnImport.textContent = "Memproses...";

					// Helper flexible matching column name
					const getVal = (row, names) => {
						const rowKeys = Object.keys(row);
						for (const n of names) {
							const cleanN = n.toLowerCase().replace(/[^a-z0-9]/g, "");
							for (const k of rowKeys) {
								const cleanK = k.toLowerCase().replace(/[^a-z0-9]/g, "");
								if (cleanK === cleanN) return row[k];
							}
						}
						for (const n of names) {
							const cleanN = n.toLowerCase().replace(/[^a-z0-9]/g, "");
							if (!cleanN) continue;
							for (const k of rowKeys) {
								const cleanK = k.toLowerCase().replace(/[^a-z0-9]/g, "");
								if (cleanK.includes(cleanN) || cleanN.includes(cleanK)) return row[k];
							}
						}
						return undefined;
					};

					const parseNum = (v) => {
						if (v === undefined || v === null || v === "") return null;
						if (typeof v === "number") return isNaN(v) ? null : v;
						const str = String(v).trim().replace(",", ".");
						const m = str.match(/-?\d+(\.\d+)?/);
						if (m) {
							const res = parseFloat(m[0]);
							return isNaN(res) ? null : res;
						}
						return null;
					};

					let updateCount = 0;
					let unmatched = [];

					for (const row of json) {
						const nikRaw = getVal(row, ["nik", "no induk", "no. induk", "nomor induk", "id karyawan", "nip", "no karyawan", "kode karyawan", "id"]);
						const namaRaw = getVal(row, ["nama karyawan", "nama", "nama lengkap", "karyawan", "nama_karyawan", "nama pemohon"]);

						const cleanNik = nikRaw !== undefined && nikRaw !== null ? String(nikRaw).trim() : "";
						const cleanNama = namaRaw !== undefined && namaRaw !== null ? String(namaRaw).trim().toLowerCase().replace(/\s+/g, " ") : "";

						if (!cleanNik && !cleanNama) continue;

						let targetEmp = null;
						if (cleanNik) {
							const pureNik = cleanNik.replace(/^0+/, "");
							targetEmp = allKaryawan.find(k => {
								const kNik = (k.nik || k.nik_karyawan || "").toString().trim();
								return kNik && (kNik === cleanNik || kNik.replace(/^0+/, "") === pureNik);
							});
						}
						if (!targetEmp && cleanNama) {
							targetEmp = allKaryawan.find(k => (k.nama_karyawan || "").trim().toLowerCase().replace(/\s+/g, " ") === cleanNama);
							if (!targetEmp && cleanNama.length >= 4) {
								targetEmp = allKaryawan.find(k => {
									const kN = (k.nama_karyawan || "").trim().toLowerCase().replace(/\s+/g, " ");
									return kN.includes(cleanNama) || cleanNama.includes(kN);
								});
							}
						}

						if (!targetEmp) {
							unmatched.push(cleanNama || cleanNik);
							continue;
						}

						const jTahunan = parseNum(getVal(row, ["jatah cuti tahunan", "jatah tahunan", "jatah tahunan awal", "jatah cuti tahunan awal", "cuti tahunan", "tahunan", "hak cuti tahunan", "saldo cuti tahunan", "sisa cuti tahunan"]));
						const jKhusus = parseNum(getVal(row, ["jatah cuti khusus", "jatah khusus", "jatah khusus awal", "jatah cuti khusus awal", "cuti khusus", "khusus", "hak cuti khusus", "saldo cuti khusus", "sisa cuti khusus"]));
						const jAkumulasi = parseNum(getVal(row, ["jatah cuti akumulasi", "jatah akumulasi", "jatah akumulasi carryover", "carryover akumulasi", "carryover", "akumulasi", "cuti akumulasi", "hak cuti akumulasi", "saldo cuti akumulasi", "sisa cuti akumulasi"]));
						const sisaLalu = parseNum(getVal(row, ["sisa cuti tahun lalu", "sisa cuti tahun lalu manual hrd", "sisa cuti tahun lalu input manual hrd", "sisa tahun lalu", "sisa cuti lalu", "sisa lalu", "sisa cuti tahun sebelumnya", "cuti tahun lalu"]));

						const payload = {};
						let hasChange = false;

						if (jTahunan !== null) {
							payload.jatah_cuti_tahunan = jTahunan;
							payload.jatah_tahunan = jTahunan;
							payload.jatah_cuti_tahunan_manual = true;
							hasChange = true;
						}
						if (jKhusus !== null) {
							payload.jatah_cuti_khusus = jKhusus;
							payload.jatah_khusus = jKhusus;
							hasChange = true;
						}
						if (jAkumulasi !== null) {
							payload.jatah_cuti_akumulasi = jAkumulasi;
							payload.jatah_akumulasi = jAkumulasi;
							payload.jatah_cuti_akumulasi_manual = true;
							payload.jatah_cuti_akumulasi_tahun = new Date().getFullYear();
							hasChange = true;
						}
						if (sisaLalu !== null) {
							payload.sisa_cuti_tahun_lalu = sisaLalu;
							if (jAkumulasi === null) {
								const calcAkum = calculateCarryoverJatah(sisaLalu, targetEmp.tanggal_join);
								payload.jatah_cuti_akumulasi = calcAkum;
								payload.jatah_akumulasi = calcAkum;
								payload.jatah_cuti_akumulasi_manual = false;
							}
							hasChange = true;
						}

						if (hasChange) {
							await syncSaveEmployeeLeave(targetEmp, payload);
							updateCount++;
						}
					}

					calculateBalances();
					renderCards(allKaryawan);
					renderTable(allKaryawan);

					if (updateCount > 0) {
						let msg = `Berhasil mengupdate jatah cuti ${updateCount} karyawan dari file Excel!`;
						if (unmatched.length > 0) {
							msg += ` (${unmatched.length} baris tidak ditemukan di data karyawan aktif)`;
						}
						toast(msg, "success");
					} else {
						toast("Tidak ada data karyawan yang cocok untuk diupdate dari file Excel.", "warning");
					}
				} catch (err) {
					console.error(err);
					toast("Gagal membaca Excel: " + err.message, "error");
				} finally {
					btnImport.disabled = false;
					btnImport.innerHTML = `<i class="fa-solid fa-file-import"></i> Import Excel`;
					fileInput.value = ""; 
				}
			};
			reader.readAsArrayBuffer(file);
		};
	}

	const btnReset = container.querySelector("#btn-reset-tahunan");
  if (btnReset) {
    btnReset.onclick = async () => {
      const now = new Date();
      // Tutup tahun berjalan. Bila dijalankan pada Januari, yang ditutup adalah
      // tahun sebelumnya. Skema kuota mengikuti tahun tanggal cuti, sehingga
      // reset menyiapkan jatah untuk tahun berikutnya.
      const closingYear = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
      const nextYear = closingYear + 1;

      if (!confirm(`Apakah Anda yakin ingin me-reset jatah cuti seluruh karyawan aktif?\n\nSistem akan menutup pemakaian cuti tahun ${closingYear} dan menyiapkan kuota tahun ${nextYear}, menggunakan 'Sisa Cuti Tahun Lalu' (input manual HRD / Import Excel) dikalikan persentase masa kerja sebagai basis carryover cuti akumulasi (sesuai SK No.018/HRGA-AJ/XII/2024):\n- 0 s/d < 3 tahun: 0%\n- 3 s/d < 5 tahun: 50%\n- 5 tahun ke atas: 100%\n\nKaryawan yang belum genap 1 tahun tetap dihitung otomatis (+1 hari per bulan masa kerja), tidak dikunci di awal tahun. Catatan: carryover tahunan sudah dihitung otomatis; tombol ini mengunci snapshot carryover tahun ${nextYear} dari basis/riwayat saat ini.\n\nLanjutkan?`)) return;

      btnReset.disabled = true;
      btnReset.textContent = "Mengkalkulasi...";

      try {
        const nextYearRef = new Date(nextYear, 11, 31);

        const allCutiLog = await fsGetAll(COL.MASTER_CUTI);
        const terpakaiTahunLalu = {};
        allCutiLog.forEach(r => {
          const key = r.nama_karyawan;
          if (!key) return;
          const st = (r.status_final || r.status || "").toUpperCase();
          if (st.includes("REJECT") || st.includes("TOLAK") || st.includes("BATAL") || st.includes("CANCEL")) return;
          const rowYear = parseInt(r.tahun) || (r.tanggal ? new Date(r.tanggal).getFullYear() : null);
          if (rowYear !== closingYear) return;
          if (!terpakaiTahunLalu[key]) terpakaiTahunLalu[key] = { Tahunan: 0, Akumulasi: 0, Khusus: 0 };
          const deduction = getCutiDeductionCategory(r);
          if (deduction.isDeducted && deduction.category) {
            terpakaiTahunLalu[key][deduction.category] = (terpakaiTahunLalu[key][deduction.category] || 0) + deduction.count;
          }
        });

        const startOfNextYear = new Date(nextYear, 0, 1);

        for (const emp of allKaryawan) {
          // null = biarkan getAutoJatahTahunan menghitung otomatis. Ini penting
          // untuk karyawan yang belum genap 1 tahun: jatahnya harus terus naik
          // +1 hari setiap bulan masa kerja, bukan dikunci sekali di awal tahun.
          let jTahunanBaru = null;
          let jKhusus = 4;
          let jAkumulasiBaru = 0;

          const explicitTahunanLama = emp.jatah_cuti_tahunan ?? emp.jatah_tahunan;
          const adaJatahManualLama = explicitTahunanLama !== undefined && explicitTahunanLama !== null && explicitTahunanLama !== "";
          const closingYearRef = new Date(closingYear, 11, 31);
          const jatahTahunanLama = adaJatahManualLama
            ? toNumber(explicitTahunanLama)
            : getAutoJatahTahunan(emp, closingYearRef);
          const usedEntry = terpakaiTahunLalu[emp.nama_karyawan];
          const used = usedEntry || { Tahunan: 0, Akumulasi: 0 };
          const hasUsedHistory = Boolean(usedEntry);

          const sisaLaluManual = emp.sisa_cuti_tahun_lalu;
          const adaInputManual = sisaLaluManual !== undefined && sisaLaluManual !== null && sisaLaluManual !== "";
          const sisaTahunanAktual = Math.max(jatahTahunanLama - used.Tahunan, 0);
          // Sisa cuti tahunan aktual (jatah - pemakaian) selalu menjadi dasar
          // carryover; sisa_cuti_tahun_lalu hanya fallback bila belum ada riwayat.
          const totalSisaUntukCarry = hasUsedHistory
            ? sisaTahunanAktual
            : (adaInputManual ? toNumber(sisaLaluManual) : sisaTahunanAktual);

          // Jatah tahunan hanya dikunci eksplisit bila karyawan sudah mencapai
          // jatah penuh dan tidak melewati ambang masa kerja selama tahun kuota.
          // Selain itu tetap otomatis agar penambahan masa kerja langsung terpakai.
          const autoStart = getAutoJatahTahunan(emp, startOfNextYear);
          const autoEnd = getAutoJatahTahunan(emp, nextYearRef);
          jTahunanBaru = (autoStart === autoEnd && autoEnd >= 12) ? autoEnd : null;

          // Persentase carryover sesuai masa kerja pada akhir tahun kuota:
          // - 0 s/d < 3 tahun: 0%, 3 s/d < 5 tahun: 50%, 5 tahun ke atas: 100%.
          const rateCarry = getCarryoverRate(emp, nextYearRef);
          jAkumulasiBaru = computeCarryoverFromLeftover(totalSisaUntukCarry, 0, rateCarry);

          await syncSaveEmployeeLeave(emp, {
            jatah_cuti_tahunan: jTahunanBaru, jatah_tahunan: jTahunanBaru,
            jatah_cuti_tahunan_manual: false,
            jatah_cuti_khusus: jKhusus, jatah_khusus: jKhusus,
            jatah_cuti_akumulasi: jAkumulasiBaru, jatah_akumulasi: jAkumulasiBaru,
            jatah_cuti_akumulasi_manual: true,
            jatah_cuti_akumulasi_tahun: nextYear,
            sisa_cuti_tahun_lalu: null,
            cuti_akumulasi_expired: `30 Juni ${nextYear}`
          });
        }

 toast("Kalkulasi & Reset Tahunan Selesai Berhasil (mengacu SK No.018/HRGA-AJ/XII/2024)!", "success");
 await loadData();
 } catch (err) {
 console.error(err);
 toast("Terjadi kesalahan saat mereset data.", "error");
 } finally {
 btnReset.disabled = false;
 btnReset.innerHTML = `<i class="fa-solid fa-rotate"></i> Reset Otomatis`;
 }
 };
 }

  /**
   * Cari konfigurasi jenis cuti dari sebuah baris/master cuti.
   * Dipakai untuk membaca opsi `cetak_form` (apakah Form Cuti perlu dicetak).
   */
  function findLeaveTypeConfig(rowOrType) {
    const text = String(
      typeof rowOrType === "string"
        ? rowOrType
        : (rowOrType?.type_cuti || rowOrType?.jenis_cuti || rowOrType?.kategori_cuti || rowOrType?.id || "")
    ).trim().toLowerCase();
    if (!text) return null;
    const search = (pool) => (pool || [])
      .slice()
      .sort((a, b) => String(b.id || "").length - String(a.id || "").length)
      .find(cfg => {
        const id = String(cfg.id || "").trim().toLowerCase();
        const name = String(cfg.name || "").trim().toLowerCase();
        return (id && (text === id || text.startsWith(`${id} -`))) || (name && (text === name || text.includes(name)));
      }) || null;
    return search(leaveConfig) || search(DEFAULT_LEAVE_TYPES);
  }

  function leaveTypeAllowsForm(rowOrType) {
    const cfg = findLeaveTypeConfig(rowOrType);
    if (cfg) {
      if (typeof cfg.cetak_form === "boolean") return cfg.cetak_form;
      return !isDoctorCertifiedSickLeave(cfg);
    }
    if (rowOrType && typeof rowOrType === "object") return !isDoctorCertifiedSickLeave(rowOrType);
    return true;
  }

  function renderRiwayatRows(myLeaves) {
    if (!myLeaves.length) return `<tr><td colspan="6" class="p-6 text-center text-slate-400">Belum ada riwayat cuti.</td></tr>`;
    return myLeaves.map(c => {
      const ded = getCutiDeductionCategory(c);
      const sickRecord = isDoctorCertifiedSickLeave({ type_cuti: c.type_cuti || c.jenis_cuti });
      const allowForm = leaveTypeAllowsForm(c);
      let badgeClass = "bg-blue-50 text-blue-700 border-blue-200";
      let badgeLabel = `${c.count} Hari (Tahunan)`;

      if (ded.category === "Khusus") {
        badgeClass = "bg-emerald-50 text-emerald-700 border-emerald-200";
        badgeLabel = `${c.count} Hari (Khusus)`;
      } else if (ded.category === "Akumulasi") {
        badgeClass = "bg-amber-50 text-amber-800 border-amber-200";
        badgeLabel = `${c.count} Hari (Akumulasi)`;
      } else if (ded.category === "Potong Gaji") {
        badgeClass = "bg-rose-50 text-rose-700 border-rose-200";
        badgeLabel = `${c.count} Hari (Potong Gaji)`;
      } else if (ded.category === "Tidak Dipotong") {
        badgeClass = "bg-slate-100 text-slate-600 border-slate-200";
        badgeLabel = `Bebas Potongan`;
      }

      return `
  <tr class="hover:bg-slate-50" data-cuti-id="${c.id}">
  <td class="p-3 font-medium">${fmtDateShort(c.tanggal)}</td>
  <td class="p-3">${escapeHtml(c.type_cuti)}</td>
  <td class="p-3">${escapeHtml(c.keterangan_cuti || "-")}</td>
  <td class="p-3 text-center"><span class="inline-block border px-2.5 py-0.5 rounded-full text-[11px] font-bold ${badgeClass}">${badgeLabel}</span></td>
  <td class="p-3 min-w-[160px]">${canManage ? leaveApprovalSelectHtml(c, { className: "w-full px-2 py-1.5 text-[11px] font-semibold rounded-lg border border-slate-200 bg-white focus:border-maroon-400 outline-none transition" }) : `<span class="text-[11px] text-slate-500">-</span>`}</td>
  <td class="p-3 text-right">
  <div class="flex flex-wrap items-center justify-start gap-2 max-w-[390px]">
  ${(sickRecord && !allowForm) ? (c.dokumen_sakit_url ? `<a href="${escapeHtml(c.dokumen_sakit_url)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100 font-bold transition"><i class="fa-solid fa-file-medical"></i> Surat Dokter</a>` : `<span class="text-[11px] text-slate-500 px-2.5">Catatan sakit • tanpa dokumen</span>`) : allowForm ? `
  <button type="button" data-pdf-cuti="${c.id}" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 font-bold transition" title="Unduh Form Cuti PDF">
   <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
   PDF
 </button>
 <button type="button" data-print-cuti="${c.id}" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 font-semibold transition"><i class="fa-solid fa-print"></i> Cetak</button>
  ` : `<span class="inline-flex items-center gap-1 px-1 text-[11px] text-slate-400" title="Jenis cuti ini disetel tanpa cetak form"><i class="fa-solid fa-ban"></i> Tanpa form cetak</span>`}
  ${canManage ? `
  <button type="button" data-email-cuti="${c.id}" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-100 font-bold transition disabled:opacity-60 disabled:cursor-wait" title="Pilih penerima email cuti"><i class="fa-solid fa-paper-plane"></i> Kirim Email</button>
  <button type="button" data-edit-cuti="${c.id}" class="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-blue-700 hover:bg-blue-50 font-semibold transition"><i class="fa-solid fa-pen"></i> Edit</button>
  <button type="button" data-del-cuti="${c.id}" class="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-red-600 hover:bg-red-50 font-semibold transition"><i class="fa-solid fa-trash"></i> Hapus</button>
  ` : ''}
  </div>
  </td>
  </tr>
  `;
    }).join("");
  }

 function wireRiwayatActions(m, k) {
    const tbody = m.querySelector("#tbody-riwayat-cuti");
    if (!tbody) return;

    tbody.querySelectorAll("[data-pdf-cuti]").forEach(btn => {
      btn.onclick = () => {
        const rowId = btn.dataset.pdfCuti;
        const row = allCuti.find(c => String(c.id) === String(rowId));
        if (row) {
          const isRowHalf = checkIsHalfDay(row) || checkIsHalfDay(row.type_cuti);
          downloadFormCutiPdf({
            ...row,
            kData: k,
            nama_pemohon: k.nama_karyawan,
            nik: k.nik || "-",
            divisi: k.divisi || k.departemen || k.bagian || "-",
            jabatan: k.jabatan || "-",
            cabang: k.cabang || "-",
            kategori_cuti: row.type_cuti,
            tanggal_mulai: row.tanggal,
            tanggal_selesai: isRowHalf ? row.tanggal : (row.tanggal_selesai || row.tanggal),
            jumlah_hari: isRowHalf ? 0.5 : row.count,
            count: isRowHalf ? 0.5 : row.count,
            isHalfDay: isRowHalf,
            is_half_day: isRowHalf,
            tipe_hari: isRowHalf ? "Setengah Hari" : "Hari Penuh",
            jam_keluar: row.jam_keluar || row.jam_mulai || "-",
            jam_kembali: row.jam_kembali || row.jam_selesai || "-",
            alasan: row.keterangan_cuti,
            status_final: "APPROVED FINAL"
          });
        } else {
          toast("Data riwayat cuti tidak ditemukan", "error");
        }
      };
    });

    tbody.querySelectorAll("[data-print-cuti]").forEach(btn => {
      btn.onclick = () => {
        const rowId = btn.dataset.printCuti;
        const row = allCuti.find(c => String(c.id) === String(rowId));
        if (row) {
          const isRowHalf = checkIsHalfDay(row) || checkIsHalfDay(row.type_cuti);
          printFormCutiFisik({
            ...row,
            kData: k,
            nama_pemohon: k.nama_karyawan,
            nik: k.nik || "-",
            divisi: k.divisi || k.departemen || k.bagian || "-",
            jabatan: k.jabatan || "-",
            cabang: k.cabang || "-",
            kategori_cuti: row.type_cuti,
            tanggal_mulai: row.tanggal,
            tanggal_selesai: isRowHalf ? row.tanggal : (row.tanggal_selesai || row.tanggal),
            jumlah_hari: isRowHalf ? 0.5 : row.count,
            count: isRowHalf ? 0.5 : row.count,
            isHalfDay: isRowHalf,
            is_half_day: isRowHalf,
            tipe_hari: isRowHalf ? "Setengah Hari" : "Hari Penuh",
            jam_keluar: row.jam_keluar || row.jam_mulai || "-",
            jam_kembali: row.jam_kembali || row.jam_selesai || "-",
            alasan: row.keterangan_cuti,
            status_final: "APPROVED FINAL"
          });
        } else {
          toast("Data riwayat cuti tidak ditemukan", "error");
        }
      };
    });

    if (!canManage) return;

    const refreshRiwayat = () => {
      const leaves = allCuti
        .filter(c => c.nama_karyawan === k.nama_karyawan)
        .sort((a, b) => new Date(b.tanggal) - new Date(a.tanggal));
      tbody.innerHTML = renderRiwayatRows(leaves);
      wireRiwayatActions(m, k);
    };

    // Dropdown status approval HRD langsung pada tabel Riwayat Cuti.
    tbody.querySelectorAll("[data-leave-approval-status]").forEach(sel => {
      sel.onchange = async () => {
        const row = allCuti.find(c => String(c.id) === String(sel.dataset.leaveApprovalStatus));
        if (!row) return toast("Data cuti tidak ditemukan", "error");
        sel.disabled = true;
        try {
          const result = await applyMasterCutiApprovalStatus({ record: row, status: sel.value, session });
          const idx = allCuti.findIndex(c => String(c.id) === String(row.id));
          if (idx >= 0) allCuti[idx] = result.updated;
          calculateBalances();
          renderCards(allKaryawan);
          renderTable(allKaryawan);
          toast("Status approval cuti berhasil diperbarui.", "success");
          refreshRiwayat();
        } catch (err) {
          console.error("Gagal memperbarui status cuti:", err);
          toast("Gagal memperbarui status: " + err.message, "error");
          refreshRiwayat();
        }
      };
    });

    // Satu tombol email dengan popup pilihan penerima.
    tbody.querySelectorAll("[data-email-cuti]").forEach(btn => {
      btn.onclick = () => {
        const row = allCuti.find(c => String(c.id) === String(btn.dataset.emailCuti));
        if (!row) return toast("Data cuti tidak ditemukan", "error");
        openCutiEmailPicker(row, k);
      };
    });

    tbody.querySelectorAll("[data-del-cuti]").forEach(btn => {
      btn.onclick = async () => {
        const id = btn.dataset.delCuti;
        const ok = await confirmDialog("Hapus data cuti ini secara permanen? Saldo cuti karyawan akan otomatis terhitung ulang.", { title: "Hapus Riwayat Cuti" });
        if (!ok) return;
        try {
          await fsDelete(COL.MASTER_CUTI, id);
          toast("Riwayat cuti berhasil dihapus", "success");
          allCuti = allCuti.filter(c => String(c.id) !== String(id));
          calculateBalances();
          renderCards(allKaryawan);
          renderTable(allKaryawan);
          closeModal();
          const refreshed = allKaryawan.find(x => x.id === k.id);
          if (refreshed) openEmployeeModal(refreshed, { defaultTab: "riwayat" });
        } catch (e) {
          toast("Gagal menghapus: " + e.message, "error");
        }
      };
    });

    tbody.querySelectorAll("[data-edit-cuti]").forEach(btn => {
      btn.onclick = () => {
        const rowId = btn.dataset.editCuti;
        const row = allCuti.find(c => String(c.id) === String(rowId));
        if (row) {
          openEditCutiModal(row, k);
        } else {
          toast("Data cuti tidak ditemukan", "error");
        }
      };
    });
  }

  function cutiPdfDataForRow(k, row) {
    const isRowHalf = checkIsHalfDay(row) || checkIsHalfDay(row.type_cuti);
    return {
      ...row,
      id: row.id,
      type_cuti: row.type_cuti || row.jenis_cuti || row.kategori_cuti,
      tanggal: row.tanggal || row.tanggal_mulai,
      tgl_akhir: isRowHalf ? (row.tanggal || row.tanggal_mulai) : (row.tanggal_selesai || row.tanggal || row.tanggal_mulai),
      count: isRowHalf ? 0.5 : (row.count || row.jumlah_hari || 1),
      isHalfDay: isRowHalf,
      jam_keluar: row.jam_keluar || row.jam_mulai || "-",
      jam_kembali: row.jam_kembali || row.jam_selesai || "-",
      alasan: row.keterangan_cuti || row.alasan || "-",
      kontak: leaveFormContact(k, row)
    };
  }

  async function resolveBranchPicEmail(cabang) {
    try {
      const cfg = await getBranchEmailNotificationSettings();
      const branches = cfg.branches || {};
      const target = String(cabang || "").trim().toLowerCase();
      const key = Object.keys(branches).find(name => name.trim().toLowerCase() === target);
      return key ? String(branches[key]?.pic_email || "").trim() : "";
    } catch (err) {
      console.warn("Gagal membaca email PIC cabang:", err);
      return "";
    }
  }

  /**
   * Popup kecil untuk memilih penerima email cuti: karyawan, atasan, rekan
   * se-divisi, dan PIC cabang (penerima dokumen Form Cuti).
   */
  async function openCutiEmailPicker(row, k) {
    const picEmail = await resolveBranchPicEmail(k.cabang);
    const audienceCards = [
      { value: "employee", label: "Karyawan", icon: "fa-user", desc: "Rincian cuti ke email karyawan.", checked: true },
      { value: "supervisor", label: "Atasan", icon: "fa-user-tie", desc: "Info cuti + Form Cuti PDF ke atasan.", checked: true },
      { value: "peers", label: "Rekan Se-Divisi", icon: "fa-users", desc: "Jadwal cuti ke rekan satu divisi.", checked: false },
      { value: "pic", label: "PIC Cabang", icon: "fa-building", desc: picEmail ? `Form Cuti PDF ke ${picEmail}` : `PIC cabang ${k.cabang || "-"} belum diatur di Konfigurasi.`, checked: Boolean(picEmail), disabled: !picEmail }
    ];

    openModal({
      title: `Kirim Email Cuti — ${escapeHtml(k.nama_karyawan)}`,
      size: "md",
      bodyHtml: `
        <div class="space-y-3">
          <p class="text-xs text-slate-500">Pilih penerima email untuk cuti <b>${escapeHtml(row.type_cuti || "Cuti")}</b> tanggal <b>${escapeHtml(fmtDateShort(row.tanggal))}</b>. Form Cuti PDF dilampirkan untuk atasan dan PIC cabang.</p>
          <div class="space-y-2">
            ${audienceCards.map(card => `
              <label class="flex items-start gap-3 p-3 rounded-xl border ${card.disabled ? "border-slate-100 bg-slate-50 opacity-60" : "border-slate-200 hover:border-maroon-300 hover:bg-maroon-50/30"} cursor-pointer transition">
                <input type="checkbox" class="cuti-email-audience mt-0.5 rounded border-slate-300 text-maroon-700" value="${card.value}" ${card.checked && !card.disabled ? "checked" : ""} ${card.disabled ? "disabled" : ""}>
                <span class="w-8 h-8 rounded-lg bg-white border border-slate-200 text-slate-600 flex items-center justify-center shrink-0"><i class="fa-solid ${card.icon}"></i></span>
                <span class="min-w-0">
                  <span class="block text-sm font-bold text-slate-800">${card.label}</span>
                  <span class="block text-[11px] text-slate-500">${escapeHtml(card.desc)}</span>
                </span>
              </label>
            `).join("")}
          </div>
          <p class="text-[11px] text-slate-400">Email PIC cabang dapat diatur pada menu Konfigurasi → Email Pemberitahuan Cuti & Izin per Cabang.</p>
        </div>`,
      footerHtml: `
        <button id="cuti-email-cancel" class="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-100 transition">Batal</button>
        <button id="cuti-email-send" class="px-4 py-2 rounded-lg text-sm font-medium text-white bg-maroon-700 hover:bg-maroon-800 transition"><i class="fa-solid fa-paper-plane mr-1"></i> Kirim Email</button>`,
      onMount: (modal) => {
        modal.querySelector("#cuti-email-cancel").onclick = closeModal;
        modal.querySelector("#cuti-email-send").onclick = async () => {
          const audiences = [...modal.querySelectorAll(".cuti-email-audience:checked")].map(el => el.value);
          if (!audiences.length) return toast("Pilih minimal satu penerima email.", "warning");
          const sendBtn = modal.querySelector("#cuti-email-send");
          sendBtn.disabled = true;
          sendBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-1"></i> Mengirim...`;
          try {
            await generatePdfAndNotify(k, cutiPdfDataForRow(k, row), getSisa(k, parseInt(row.tahun) || (row.tanggal ? new Date(row.tanggal).getFullYear() : null), row.tanggal || null), {
              recordSubmission: false,
              publishDocument: false,
              cetakForm: leaveTypeAllowsForm(row),
              audiences
            });
            const stamp = new Date().toISOString();
            const actor = session?.nama || session?.username || "HRD";
            const updates = {};
            audiences.forEach(aud => {
              updates[`manual_notification_${aud}_at`] = stamp;
              updates[`manual_notification_${aud}_by`] = actor;
            });
            await fsUpdate(COL.MASTER_CUTI, row.id, updates).catch(() => {});
            closeModal();
          } catch (err) {
            console.error("Gagal mengirim email cuti:", err);
            sendBtn.disabled = false;
            sendBtn.innerHTML = `<i class="fa-solid fa-paper-plane mr-1"></i> Kirim Email`;
          }
        };
      }
    });
  }

  function openEditCutiModal(row, k) {
    if (!row) {
      toast("Data cuti tidak ditemukan", "error");
      return;
    }

    const currentConfigs = (leaveConfig && leaveConfig.length ? leaveConfig : DEFAULT_LEAVE_TYPES);
    let matched = false;
    let optLeaveTypes = currentConfigs.map(c => {
      const isSelected = row.type_cuti && (
        row.type_cuti === `${c.id} - ${c.name}` ||
        row.type_cuti === c.name ||
        row.type_cuti.startsWith(c.id + " ") ||
        row.type_cuti.startsWith(c.id + " -") ||
        (row.potong_jatah && row.potong_jatah === c.potong && row.type_cuti.toLowerCase().includes(c.name.toLowerCase()))
      );
      if (isSelected) matched = true;
      return `<option value="${c.id}" ${isSelected ? "selected" : ""} data-potong="${c.potong}" data-count="${c.count || 1}">${c.id} - ${c.name}</option>`;
    }).join("");

    if (!matched && row.type_cuti) {
      optLeaveTypes = `<option value="CUSTOM" selected data-potong="${row.potong_jatah || 'Tahunan'}" data-count="${row.count || 1}">${escapeHtml(row.type_cuti)}</option>` + optLeaveTypes;
    }

    const empTenure = getEmployeeTenureInfo(k);
    const rowIsHalf = checkIsHalfDay(row) || checkIsHalfDay(row.type_cuti);
    const typeIsHalf = checkIsHalfDay(row.type_cuti);

    openModal({
      title: `Edit Riwayat Cuti — ${escapeHtml(k.nama_karyawan)}`,
      size: "md",
      bodyHtml: `
        <form id="form-edit-cuti" class="space-y-4">
          <!-- INFO MASA KERJA & BATAS CUTI -->
          <div class="p-2.5 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-between text-xs">
            <span class="text-slate-600">Masa Kerja: <b>${escapeHtml(empTenure.tenureText)}</b></span>
            <span class="text-slate-700 font-medium">Batas Maks: <b class="text-maroon-700 font-mono">${empTenure.maxLeaveDays} Hari Kerja / Bln</b></span>
          </div>

          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">Tanggal Mulai</label>
            <input type="date" id="edit-tanggal" required value="${row.tanggal || ""}" class="w-full px-3 py-2 text-sm border rounded-lg outline-none focus:border-maroon-400">
          </div>
          <div id="wrap-edit-tgl-selesai">
            <label class="block text-xs font-bold text-slate-600 mb-1">Tanggal Selesai</label>
            <input type="date" id="edit-tanggal-selesai" value="${row.tanggal_selesai || row.tanggal || ""}" class="w-full px-3 py-2 text-sm border rounded-lg outline-none focus:border-maroon-400">
            <div id="edit-detail-hari" class="text-[11px] text-slate-500 mt-1"></div>
          </div>

          <!-- INPUT JAM CUTI SETENGAH HARI (EDIT) -->
          <div id="wrap-edit-jam" class="${rowIsHalf ? '' : 'hidden'} p-3 bg-amber-50/90 border border-amber-300 rounded-xl space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-xs font-bold text-amber-900 flex items-center gap-1.5"><i class="fa-solid fa-clock text-amber-700"></i> Jam Cuti Setengah Hari</span>
              <span class="text-[10px] font-bold text-blue-700 bg-blue-100 px-2 py-0.5 rounded border border-blue-200">0.5 Hari Kerja</span>
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="block text-[11px] font-bold text-slate-700 mb-1">Jam Keluar / Mulai</label>
                <input type="time" id="edit-jam-keluar" value="${row.jam_keluar || row.jam_mulai || '08:00'}" class="w-full px-2.5 py-1.5 text-xs border rounded-lg outline-none bg-white font-medium">
              </div>
              <div>
                <label class="block text-[11px] font-bold text-slate-700 mb-1">Jam Kembali / Selesai</label>
                <input type="time" id="edit-jam-kembali" value="${row.jam_kembali || row.jam_selesai || '12:00'}" class="w-full px-2.5 py-1.5 text-xs border rounded-lg outline-none bg-white font-medium">
              </div>
            </div>
          </div>

          <!-- PERINGATAN MELEBIHI KETENTUAN MASA KERJA -->
          <div id="edit-tenure-warning" class="hidden"></div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">Jenis Cuti</label>
              <select id="edit-jenis" required class="w-full px-3 py-2 text-sm border rounded-lg outline-none bg-white focus:border-maroon-400">${optLeaveTypes}</select>
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">Durasi Cuti</label>
              <select id="edit-durasi" class="w-full px-3 py-2 text-sm border rounded-lg outline-none bg-white focus:border-maroon-400 font-semibold" ${typeIsHalf ? "disabled" : ""}>
                <option value="full" ${rowIsHalf ? "" : "selected"}>Hari Penuh (1.0 hari)</option>
                <option value="half" ${rowIsHalf ? "selected" : ""}>Setengah Hari (0.5 hari)</option>
              </select>
              <p id="edit-durasi-hint" class="text-[10px] text-slate-400 mt-1">${typeIsHalf ? "Jenis cuti ini memang setengah hari, durasi dikunci." : "Ubah durasi tanpa harus mengganti jenis cuti."}</p>
            </div>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">Keterangan / Alasan</label>
            <input type="text" id="edit-keterangan" value="${escapeHtml(row.keterangan_cuti || "")}" class="w-full px-3 py-2 text-sm border rounded-lg outline-none focus:border-maroon-400" placeholder="Keterangan cuti...">
          </div>
          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">Potong Saldo (Hari)</label>
              <input type="number" step="0.5" id="edit-count" required value="${row.count ?? 1}" class="w-full px-3 py-2 text-sm border rounded-lg outline-none text-center font-bold focus:border-maroon-400">
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-600 mb-1">Tipe Pemotongan</label>
              <select id="edit-potong-jatah" class="w-full px-3 py-2 text-sm border rounded-lg outline-none bg-white focus:border-maroon-400">
                <option value="Tahunan" ${(row.potong_jatah || "Tahunan") === "Tahunan" ? "selected" : ""}>Tahunan</option>
                <option value="Khusus" ${row.potong_jatah === "Khusus" ? "selected" : ""}>Khusus</option>
                <option value="Akumulasi" ${row.potong_jatah === "Akumulasi" ? "selected" : ""}>Akumulasi</option>
                <option value="Tidak Dipotong" ${row.potong_jatah === "Tidak Dipotong" ? "selected" : ""}>Tidak Dipotong</option>
              </select>
            </div>
          </div>
        </form>
      `,
      footerHtml: `
        <button type="button" id="btn-edit-cuti-batal" class="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-100 transition">Batal</button>
        <button type="button" id="btn-edit-cuti-simpan" class="bg-maroon-700 hover:bg-maroon-800 text-white px-5 py-2 rounded-lg text-sm font-bold shadow transition">Simpan Perubahan</button>
      `,
      onMount: (m2) => {
        const selJenis = m2.querySelector("#edit-jenis");
        const selDurasi = m2.querySelector("#edit-durasi");
        const editDurasiHint = m2.querySelector("#edit-durasi-hint");
        const selPotong = m2.querySelector("#edit-potong-jatah");
        const inMulai = m2.querySelector("#edit-tanggal");
        const inAkhir = m2.querySelector("#edit-tanggal-selesai");
        const inCount = m2.querySelector("#edit-count");
        const editDetailHari = m2.querySelector("#edit-detail-hari");
        const editTenureWarn = m2.querySelector("#edit-tenure-warning");
        const wrapEditTglSelesai = m2.querySelector("#wrap-edit-tgl-selesai");
        const wrapEditJam = m2.querySelector("#wrap-edit-jam");
        const inEditJamKeluar = m2.querySelector("#edit-jam-keluar");
        const inEditJamKembali = m2.querySelector("#edit-jam-kembali");

        let forcedHalfByType = typeIsHalf;
        const editIsHalf = () => (selDurasi ? selDurasi.value === "half" : rowIsHalf);
        const syncEditDayType = (cfgValue, cfgText) => {
          if (!selDurasi) return;
          const legacyHalf = checkIsHalfDay(cfgValue) || checkIsHalfDay(cfgText);
          if (legacyHalf) {
            selDurasi.value = LEAVE_DAY_MODE.HALF;
            selDurasi.disabled = true;
            forcedHalfByType = true;
          } else {
            if (forcedHalfByType) selDurasi.value = LEAVE_DAY_MODE.FULL;
            selDurasi.disabled = false;
            forcedHalfByType = false;
          }
          if (editDurasiHint) {
            editDurasiHint.textContent = legacyHalf
              ? "Jenis cuti ini memang setengah hari, durasi dikunci."
              : "Ubah durasi tanpa harus mengganti jenis cuti.";
          }
        };

        const updateEditDayCount = () => {
          if (!inMulai.value) return;
          const isHalf = editIsHalf();

          if (isHalf) {
            if (wrapEditTglSelesai) wrapEditTglSelesai.classList.add("hidden");
            if (wrapEditJam) wrapEditJam.classList.remove("hidden");
            if (inAkhir) inAkhir.value = inMulai.value;
            if (inCount) {
              inCount.value = 0.5;
              inCount.readOnly = true;
            }
            if (editDetailHari) {
              editDetailHari.innerHTML = `<span class="text-blue-700 font-bold bg-blue-50 px-2 py-0.5 rounded border border-blue-200"><i class='fa-solid fa-clock' aria-hidden='true'></i> Cuti Setengah Hari: 0.5 Hari Kerja</span>`;
            }
            if (editTenureWarn) {
              editTenureWarn.classList.add("hidden");
              editTenureWarn.innerHTML = "";
            }
            return;
          }

          if (wrapEditTglSelesai) wrapEditTglSelesai.classList.remove("hidden");
          if (wrapEditJam) wrapEditJam.classList.add("hidden");
          if (inCount) inCount.readOnly = false;

          const tglAwal = inMulai.value;
          const tglAkhir = inAkhir.value || tglAwal;
          const detail = getLeaveWorkingDaysDetail(tglAwal, tglAkhir, calendarEvents);
          
          if (editDetailHari) {
            if (detail.sundaysCount > 0 || detail.holidaysCount > 0) {
              const holNames = detail.skippedHolidays.map(h => `${h.name} (${h.date})`).join(", ");
              editDetailHari.innerHTML = `<span class="text-emerald-700 font-semibold"><i class='fa-solid fa-check' aria-hidden='true'></i> ${detail.totalWorkingDays} Hari Kerja Dihitung</span> <span class="text-slate-500">(Melewatkan ${detail.sundaysCount > 0 ? `${detail.sundaysCount} hari Minggu` : ''}${detail.sundaysCount > 0 && detail.holidaysCount > 0 ? ' & ' : ''}${detail.holidaysCount > 0 ? `${detail.holidaysCount} libur: ${holNames}` : ''})</span>`;
            } else {
              editDetailHari.innerHTML = `<span class="text-slate-500 font-medium">Total: ${detail.totalWorkingDays} Hari Kerja (tidak termasuk Minggu & Libur Nasional/Ditentukan)</span>`;
            }
          }

          if (inCount && (!inCount.dataset.userModified || inCount.dataset.userModified === "false")) {
            inCount.value = detail.totalWorkingDays;
          }

          const currentCount = parseFloat(inCount.value) || detail.totalWorkingDays;
          if (editTenureWarn) {
            if (currentCount > empTenure.maxLeaveDays) {
              editTenureWarn.classList.remove("hidden");
              editTenureWarn.innerHTML = `
                <div class="p-3 bg-rose-50 border-2 border-rose-400 rounded-xl text-xs text-rose-900 space-y-1">
                  <div class="font-bold flex items-center gap-1.5 text-rose-950">
                    <i class="fa-solid fa-triangle-exclamation text-rose-600"></i> Peringatan Batas Cuti Masa Kerja
                  </div>
                  <p>Durasi cuti (${currentCount} hari kerja) <b>melebihi batas maksimal ${empTenure.maxLeaveDays} hari berturut-turut/bulan</b> untuk masa kerja ${escapeHtml(empTenure.tenureText)}.</p>
                </div>
              `;
            } else {
              editTenureWarn.classList.add("hidden");
              editTenureWarn.innerHTML = "";
            }
          }
        };

        if (inMulai) inMulai.onchange = () => { if (inCount) inCount.dataset.userModified = "false"; updateEditDayCount(); };
        if (inAkhir) inAkhir.onchange = () => { if (inCount) inCount.dataset.userModified = "false"; updateEditDayCount(); };
        if (inCount) inCount.oninput = () => { inCount.dataset.userModified = "true"; updateEditDayCount(); };

        // Initial run
        updateEditDayCount();

        if (selJenis) {
          selJenis.onchange = () => {
            const opt = selJenis.options[selJenis.selectedIndex];
            if (opt && opt.dataset.potong && selPotong) {
              selPotong.value = opt.dataset.potong;
            }
            syncEditDayType(selJenis.value, opt ? opt.text : "");
            updateEditDayCount();
          };
        }
        if (selDurasi) {
          selDurasi.onchange = updateEditDayCount;
        }

        m2.querySelector("#btn-edit-cuti-batal").onclick = () => {
          closeModal();
          const refreshed = allKaryawan.find(x => x.id === k.id);
          openEmployeeModal(refreshed || k, { defaultTab: "riwayat" });
        };

        m2.querySelector("#btn-edit-cuti-simpan").onclick = async () => {
          const form = m2.querySelector("#form-edit-cuti");
          if (!form.reportValidity()) return;
          const opt = selJenis ? selJenis.options[selJenis.selectedIndex] : null;
          const isHalf = editIsHalf();
          const typeCutiVal = opt ? opt.text : (row.type_cuti || "Cuti");
          const potongJatahVal = selPotong ? selPotong.value : (opt?.dataset.potong || row.potong_jatah || "Tahunan");
          const tglMulai = inMulai.value;
          const tglSelesai = isHalf ? tglMulai : (inAkhir.value || tglMulai);
          const jmlHari = isHalf ? 0.5 : (parseFloat(inCount.value) || 0);
          const keterangan = m2.querySelector("#edit-keterangan").value.trim();
          const jamKel = isHalf ? (inEditJamKeluar ? inEditJamKeluar.value : (row.jam_keluar || "08:00")) : "-";
          const jamKem = isHalf ? (inEditJamKembali ? inEditJamKembali.value : (row.jam_kembali || "12:00")) : "-";

          if (jmlHari > empTenure.maxLeaveDays) {
            const confirmOver = await confirmDialog(
              ` PERINGATAN KETENTUAN CUTI (SK MASA KERJA)\n\n` +
              `Durasi cuti (${jmlHari} hari kerja) MELEBIHI batas ketentuan maksimal ${empTenure.maxLeaveDays} hari berturut-turut per bulan (Masa Kerja: ${empTenure.tenureText}).\n\n` +
              `Apakah Anda yakin ingin tetap menyimpan perubahan ini?`,
              { title: "Konfirmasi Perubahan Melebihi Batas Ketentuan", danger: true }
            );
            if (!confirmOver) return;
          }

          const btnSimpan = m2.querySelector("#btn-edit-cuti-simpan");
          btnSimpan.disabled = true;
          btnSimpan.textContent = "Menyimpan...";

          const payload = {
            tanggal: tglMulai,
            tanggal_selesai: tglSelesai,
            type_cuti: typeCutiVal,
            potong_jatah: potongJatahVal,
            keterangan_cuti: keterangan,
            count: jmlHari,
            jumlah_hari: jmlHari,
            isHalfDay: isHalf,
            is_half_day: isHalf,
            tipe_hari: isHalf ? "Setengah Hari" : "Hari Penuh",
            jam_keluar: jamKel,
            jam_kembali: jamKem,
            jam_mulai: jamKel,
            jam_selesai: jamKem,
            tahun: new Date(tglMulai).getFullYear(),
            bulan: new Date(tglMulai).toLocaleString('id-ID', { month: 'long' })
          };

          try {
            const docId = row.id || row.doc_id || row.record_id_cuti;
            if (!docId) throw new Error("ID dokumen cuti tidak ditemukan.");
            await fsUpdate(COL.MASTER_CUTI, docId, payload);
            toast("Riwayat cuti berhasil diperbarui", "success");
            Object.assign(row, payload);
            calculateBalances();
            renderCards(allKaryawan);
            renderTable(allKaryawan);
            closeModal();
            const refreshed = allKaryawan.find(x => x.id === k.id);
            openEmployeeModal(refreshed || k, { defaultTab: "riwayat" });
          } catch (e) {
            toast("Gagal menyimpan perubahan: " + e.message, "error");
            btnSimpan.disabled = false;
            btnSimpan.textContent = "Simpan Perubahan";
          }
        };
      }
    });
  }

  function openEmployeeModal(k, options = {}) {
    let sisa = getSisa(k);
    const empTenure = getEmployeeTenureInfo(k);
    const myLeaves = allCuti.filter(c => c.nama_karyawan === k.nama_karyawan).sort((a,b) => new Date(b.tanggal) - new Date(a.tanggal));
    const optLeaveTypes = leaveConfig.map(c => `<option value="${c.id}" data-potong="${c.potong}" data-count="${c.count}">${c.id} - ${c.name}</option>`).join("");

    openModal({
      title: "Manajemen Cuti Karyawan",
      size: "xl",
      bodyHtml: `
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 pb-4 border-b border-slate-100">
          <div class="flex items-center gap-3">
            ${avatar(k.nama_karyawan, "w-12 h-12 text-sm")}
            <div>
              <h3 class="font-bold text-base text-slate-800">${escapeHtml(k.nama_karyawan)}</h3>
              <p class="text-xs text-slate-500">${escapeHtml(k.nik || "-")} • ${escapeHtml(k.jabatan || "-")} • ${escapeHtml(k.cabang || "-")}</p>
            </div>
          </div>
          ${canManage ? `
          <button type="button" id="btn-quick-switch-edit-jatah" class="text-xs bg-maroon-50 hover:bg-maroon-100 text-maroon-700 font-bold px-3 py-1.5 rounded-lg border border-maroon-200 transition flex items-center gap-1.5 self-start sm:self-center shadow-2xs">
            <i class="fa-solid fa-pen-to-square"></i> Edit Jatah Manual
          </button>` : ''}
        </div>

        <!-- RINCIAN SALDO CUTI: SALDO AWAL, TERPAKAI & SISA SALDO -->
        <div class="flex items-center justify-between gap-2 mb-2 px-1">
          <span class="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Rincian Saldo Cuti</span>
          <span id="modal-stat-tahun" class="text-[10px] font-black text-maroon-800 bg-maroon-50 border border-maroon-200 rounded-md px-2 py-0.5">Tahun ${new Date().getFullYear()} (berjalan)</span>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5 p-3 bg-slate-50 rounded-xl border border-slate-200 mb-4">
          <!-- Tahunan -->
          <div class="bg-white p-2.5 rounded-lg border border-blue-100 shadow-xs flex flex-col justify-between">
            <div class="flex items-center justify-between pb-1 mb-1 border-b border-slate-100">
              <span class="text-[10px] font-bold text-blue-900 uppercase">Cuti Tahunan</span>
              <span class="text-[10px] font-semibold text-slate-600 bg-blue-50 px-1.5 py-0.2 rounded border border-blue-100">Awal: <strong id="modal-stat-awal-tahunan">${sisa.jatahTahunan}</strong></span>
            </div>
            <div class="flex justify-between items-baseline pt-1">
              <div>
                <span class="text-[9px] uppercase font-semibold text-slate-400 block">Terpakai</span>
                <span id="modal-stat-used-tahunan" class="text-xs font-bold text-amber-700 font-mono">${sisa.used.Tahunan} Hari</span>
              </div>
              <div class="text-right">
                <span class="text-[9px] uppercase font-semibold text-slate-400 block">Sisa Saldo</span>
                <span id="modal-stat-sisa-tahunan" class="text-lg font-black text-blue-700 font-mono">${sisa.Tahunan}</span>
                <span class="text-[10px] font-medium text-slate-500">Hari</span>
              </div>
            </div>
          </div>

          <!-- Khusus -->
          <div class="bg-white p-2.5 rounded-lg border border-emerald-100 shadow-xs flex flex-col justify-between">
            <div class="flex items-center justify-between pb-1 mb-1 border-b border-slate-100">
              <span class="text-[10px] font-bold text-emerald-900 uppercase">Cuti Khusus</span>
              <span class="text-[10px] font-semibold text-slate-600 bg-emerald-50 px-1.5 py-0.2 rounded border border-emerald-100">Awal: <strong id="modal-stat-awal-khusus">${sisa.jatahKhusus}</strong></span>
            </div>
            <div class="flex justify-between items-baseline pt-1">
              <div>
                <span class="text-[9px] uppercase font-semibold text-slate-400 block">Terpakai</span>
                <span id="modal-stat-used-khusus" class="text-xs font-bold text-amber-700 font-mono">${sisa.used.Khusus} Hari</span>
              </div>
              <div class="text-right">
                <span class="text-[9px] uppercase font-semibold text-slate-400 block">Sisa Saldo</span>
                <span id="modal-stat-sisa-khusus" class="text-lg font-black text-emerald-700 font-mono">${sisa.Khusus}</span>
                <span class="text-[10px] font-medium text-slate-500">Hari</span>
              </div>
            </div>
          </div>

          <!-- Akumulasi -->
          <div class="bg-white p-2.5 rounded-lg border border-amber-100 shadow-xs flex flex-col justify-between">
            <div class="flex items-center justify-between pb-1 mb-1 border-b border-slate-100">
              <span class="text-[10px] font-bold text-amber-900 uppercase">Carryover (Akumulasi)</span>
              <span class="text-[10px] font-semibold text-slate-600 bg-amber-50 px-1.5 py-0.2 rounded border border-amber-100">Awal: <strong id="modal-stat-awal-akumulasi">${sisa.jatahAkumulasi}</strong></span>
            </div>
            <div class="flex justify-between items-baseline pt-1">
              <div>
                <span class="text-[9px] uppercase font-semibold text-slate-400 block">Terpakai</span>
                <span id="modal-stat-used-akumulasi" class="text-xs font-bold text-amber-700 font-mono">${sisa.used.Akumulasi} Hari</span>
              </div>
              <div class="text-right">
                <span class="text-[9px] uppercase font-semibold text-slate-400 block">Sisa Saldo</span>
                <span id="modal-stat-sisa-akumulasi" class="text-lg font-black text-amber-700 font-mono">${sisa.Akumulasi}</span>
                <span class="text-[10px] font-medium text-slate-500">Hari</span>
              </div>
            </div>
          </div>
        </div>

        ${canManage ? `
        <div class="flex border-b border-slate-200 mb-4 gap-2">
          <button id="tab-input-cuti" class="px-4 py-2 text-sm font-bold text-maroon-700 border-b-2 border-maroon-700 transition">Input Cuti Baru</button>
          <button id="tab-riwayat-cuti" class="px-4 py-2 text-sm font-medium text-slate-500 border-b-2 border-transparent hover:text-slate-700 transition">Riwayat Cuti</button>
          <button id="tab-edit-jatah" class="px-4 py-2 text-sm font-medium text-slate-500 border-b-2 border-transparent hover:text-slate-700 transition flex items-center gap-1.5"><i class="fa-solid fa-pen-to-square text-xs text-maroon-700"></i> Edit Jatah Cuti</button>
        </div>` : `
        <div class="flex border-b border-slate-200 mb-4">
          <span class="px-4 py-2 text-sm font-bold text-maroon-700 border-b-2 border-maroon-700">Riwayat Cuti</span>
          <span class="ml-auto self-center text-[11px] text-slate-400 pr-1">Mode lihat saja</span>
        </div>`}

        <!-- PANEL 1: INPUT CUTI BARU -->
        <div id="panel-input-cuti" class="${canManage ? "" : "hidden"}">
          <form id="form-input-cuti" class="space-y-4">
            <!-- KETENTUAN MASA KERJA & BATAS MAKSIMAL CUTI -->
            <div class="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2 mb-2">
              <div class="flex items-center justify-between flex-wrap gap-2 text-xs">
                <div class="flex items-center gap-2">
                  <span class="text-slate-500 font-medium">Masa Kerja Karyawan:</span>
                  <span class="px-2 py-0.5 rounded text-xs font-black bg-maroon-100 text-maroon-800 font-mono">${escapeHtml(empTenure.tenureText)} (${escapeHtml(empTenure.bracketLabel)})</span>
                </div>
                <div class="text-slate-700 text-xs">
                  Batas Maks. Berturut-turut: <b class="font-bold text-maroon-700 font-mono text-sm">${empTenure.maxLeaveDays} Hari Kerja / Bulan</b>
                </div>
              </div>
              <div class="text-[11px] text-slate-500 bg-white p-2 rounded-lg border border-slate-200 leading-relaxed">
                <span class="font-semibold text-slate-700">Ketentuan SOP (Tabel Penghargaan Masa Kerja):</span>
                0-&lt;6 thn: <b>maks. 2 hari</b> | 6-&lt;11 thn: <b>maks. 3 hari</b> | &ge;11 thn: <b>maks. 5 hari</b> per bulan (hari Minggu & Libur Nasional/Perusahaan tidak dihitung sebagai hari cuti).
              </div>
            </div>

            <div id="info-cetak-form" class="bg-blue-50 p-3 rounded-lg border border-blue-100 mb-2">
              <p class="text-xs text-blue-800 font-medium">*Formulir pengajuan ini akan otomatis dicetak ke PDF untuk ditandatangani setelah disimpan.</p>
            </div>
            
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label class="block text-xs font-bold text-slate-600 mb-1">Jenis Cuti</label>
                <select id="inp-jenis" required class="w-full px-3 py-2 text-sm border rounded-lg outline-none focus:border-maroon-400 bg-white">
                  <option value="">Pilih Jenis Cuti...</option>
                  ${optLeaveTypes}
                </select>
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-600 mb-1">Durasi Cuti</label>
                <select id="inp-durasi" required disabled class="w-full px-3 py-2 text-sm border rounded-lg outline-none focus:border-maroon-400 bg-white font-semibold">
                  <option value="full">Hari Penuh (1.0 hari)</option>
                  <option value="half">Setengah Hari (0.5 hari)</option>
                </select>
                <p id="inp-durasi-hint" class="text-[10px] text-slate-400 mt-1">Pilih jenis cuti dulu, lalu tentukan apakah pengajuan ini satu hari penuh atau setengah hari.</p>
              </div>
              <div class="sm:col-span-2">
                <label class="block text-xs font-bold text-slate-600 mb-1">Alamat / No HP Saat Cuti</label>
                <input type="text" id="inp-kontak" value="${escapeHtml(leaveFormContact(k, {}, ''))}" class="w-full px-3 py-2 text-sm border rounded-lg outline-none focus:border-maroon-400">
              </div>
            </div>

            <div class="grid grid-cols-2 gap-4" id="wrap-tgl">
              <div>
                <label class="block text-xs font-bold text-slate-600 mb-1">Mulai Tanggal</label>
                <input type="date" id="inp-tgl-mulai" required class="w-full px-3 py-2 text-sm border rounded-lg outline-none focus:border-maroon-400">
              </div>
              <div id="wrap-tgl-akhir">
                <label class="block text-xs font-bold text-slate-600 mb-1">Sampai Tanggal</label>
                <input type="date" id="inp-tgl-akhir" class="w-full px-3 py-2 text-sm border rounded-lg outline-none focus:border-maroon-400">
              </div>
            </div>
            <div id="wrap-kuota-tahun" class="hidden text-[11px] font-semibold text-blue-900 bg-blue-50 border border-blue-200 rounded-lg px-2.5 py-1.5 items-center gap-2">
              <i class="fa-solid fa-calendar-check text-blue-600"></i>
              <span id="txt-kuota-tahun"></span>
            </div>
            <div id="wrap-working-days-info" class="text-[11px] text-slate-500 -mt-2 mb-1"></div>

            <!-- PAKET DOKUMEN CUTI MELAHIRKAN -->
            <div id="wrap-maternity" class="hidden p-3.5 rounded-xl border-2 border-pink-300 bg-pink-50/70 space-y-3">
              <div class="flex items-start gap-2.5 pb-2 border-b border-pink-200">
                <div class="w-8 h-8 rounded-xl bg-pink-200 text-pink-900 flex items-center justify-center shrink-0">
                  <i class="fa-solid fa-baby"></i>
                </div>
                <div class="text-xs">
                  <div class="font-black text-pink-950 uppercase tracking-wide">Cuti Melahirkan — ${escapeHtml(MATERNITY_POLICY.regulation)}</div>
                  <p class="text-[11px] text-pink-900 mt-0.5 leading-relaxed">
                    Durasi <b>3 bulan (${MATERNITY_POLICY.baseDays} hari kalender)</b>, dapat diperpanjang maksimal 3 bulan dengan surat dokter.
                    Upah <b>100% bulan ke-1 s/d ke-4</b> dan <b>75% bulan ke-5 s/d ke-6</b>. Tidak memotong cuti tahunan.
                  </p>
                </div>
              </div>
              <div>
                <div class="text-[11px] font-bold text-pink-950 mb-1.5">Dokumen yang harus disiapkan & diserahkan:</div>
                <div class="grid grid-cols-1 lg:grid-cols-2 gap-2">
                  ${buildMaternityChecklistSummaryHtml()}
                </div>
              </div>
              <div class="flex flex-wrap gap-2 pt-1">
                <button type="button" id="btn-mat-form" class="bg-pink-600 hover:bg-pink-700 text-white px-3 py-1.5 rounded-lg text-[11px] font-bold transition"><i class="fa-solid fa-file-lines mr-1"></i> Formulir</button>
                <button type="button" id="btn-mat-cert" class="bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg text-[11px] font-bold transition"><i class="fa-solid fa-file-signature mr-1"></i> Surat Keterangan</button>
                <button type="button" id="btn-mat-checklist" class="bg-slate-700 hover:bg-slate-800 text-white px-3 py-1.5 rounded-lg text-[11px] font-bold transition"><i class="fa-solid fa-list-check mr-1"></i> Checklist</button>
                <button type="button" id="btn-mat-package" class="bg-white border border-pink-300 text-pink-800 hover:bg-pink-100 px-3 py-1.5 rounded-lg text-[11px] font-bold transition"><i class="fa-solid fa-file-pdf mr-1"></i> Unduh Paket PDF</button>
              </div>
            </div>

            <!-- PERINGATAN MELEBIHI KETENTUAN MASA KERJA -->
            <div id="hrd-tenure-warning" class="hidden"></div>

            <!-- INPUT JAM CUTI SETENGAH HARI (DITAMPILKAN KETIKA MEMILIH CUTI SETENGAH HARI) -->
            <div class="p-3.5 bg-amber-50/90 border border-amber-300 rounded-xl space-y-3 hidden transition-all shadow-sm" id="wrap-jam">
              <div class="flex items-center justify-between pb-2 border-b border-amber-200">
                <div class="flex items-center gap-2 text-xs font-bold text-amber-950">
                  <div class="w-6 h-6 rounded-lg bg-amber-200 text-amber-900 flex items-center justify-center text-xs shrink-0">
                    <i class="fa-solid fa-clock"></i>
                  </div>
                  <div>
                    <span class="block">Penginputan Jam Cuti Setengah Hari</span>
                    <span class="block text-[10px] font-normal text-amber-800">Tentukan jam keluar dan jam kembali kerja karyawan</span>
                  </div>
                </div>
                <span class="text-[10px] font-black text-blue-800 bg-blue-100/90 px-2.5 py-0.5 rounded border border-blue-300 font-mono tracking-wide">0.5 HARI KERJA</span>
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Pilihan Sesi Cuti Setengah Hari</label>
                <select id="inp-sesi-cuti" class="w-full px-3 py-2 text-sm border border-amber-300 rounded-lg outline-none focus:border-maroon-400 bg-white font-medium">
                  <option value="Cuti Pagi">Cuti Pagi (Masuk Siang: 08:00 - 12:00 WIB)</option>
                  <option value="Cuti Siang">Cuti Siang (Pulang Awal: 12:00 - 17:00 WIB)</option>
                  <option value="Kustom">Kustom / Tentukan Jam Bebas</option>
                </select>
              </div>
              <div class="grid grid-cols-2 gap-3">
                <div>
                  <label class="block text-xs font-bold text-slate-700 mb-1">Jam Keluar / Mulai Cuti <span class="text-rose-600">*</span></label>
                  <input type="time" id="inp-jam-keluar" value="08:00" class="w-full px-3 py-2 text-sm border border-amber-300 rounded-lg outline-none focus:border-maroon-400 bg-white font-semibold text-slate-800">
                  <p class="text-[10px] text-slate-500 mt-1">Waktu mulai meninggalkan kantor</p>
                </div>
                <div>
                  <label class="block text-xs font-bold text-slate-700 mb-1">Jam Kembali / Masuk Kerja <span class="text-rose-600">*</span></label>
                  <input type="time" id="inp-jam-kembali" value="12:00" class="w-full px-3 py-2 text-sm border border-amber-300 rounded-lg outline-none focus:border-maroon-400 bg-white font-semibold text-slate-800">
                  <p class="text-[10px] text-slate-500 mt-1">Waktu kembali/selesai setengah hari</p>
                </div>
              </div>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div class="col-span-2">
                <label class="block text-xs font-bold text-slate-600 mb-1">Keterangan / Alasan</label>
                <input type="text" id="inp-alasan" required class="w-full px-3 py-2 text-sm border rounded-lg outline-none focus:border-maroon-400" placeholder="Keperluan keluarga, sakit, dll...">
              </div>
              <div>
                <label class="block text-xs font-bold text-slate-600 mb-1">Jumlah Hari (durasi)</label>
                <input type="number" id="inp-hari" required step="0.5" class="w-full px-3 py-2 text-sm border rounded-lg outline-none bg-slate-50 font-bold text-maroon-700 text-center">
                <p id="lbl-potong-tipe" class="text-[10px] text-center text-slate-400 mt-1 uppercase">Terhitung otomatis, dapat diedit</p>
              </div>
            </div>

            <div id="wrap-dokumen-sakit" class="hidden p-3.5 rounded-xl border border-sky-200 bg-sky-50 space-y-1.5">
              <label for="inp-dokumen-sakit" class="block text-xs font-bold text-sky-900"><i class="fa-solid fa-file-medical mr-1"></i> Surat Dokter / Bukti Sakit (opsional)</label>
              <input type="file" id="inp-dokumen-sakit" accept=".pdf,image/jpeg,image/png,image/webp" class="w-full text-xs text-slate-700 file:mr-3 file:px-3 file:py-1.5 file:rounded-lg file:border-0 file:bg-white file:text-sky-800 file:font-bold">
              <p class="text-[11px] text-sky-800">PDF atau foto, maksimal 10 MB. Catatan sakit disimpan tanpa Form Cuti PDF.</p>
            </div>

            <!-- LIVE PRATINJAU PEMOTONGAN SALDO -->
            <div id="box-preview-potong" class="bg-amber-50/80 border border-amber-200 p-3 rounded-xl flex items-center justify-between text-xs text-amber-950">
              <div class="flex items-center gap-2">
                <i class="fa-solid fa-calculator text-amber-600"></i>
                <span id="txt-preview-info">Pilih jenis cuti untuk melihat estimasi saldo setelah pemotongan.</span>
              </div>
              <span id="txt-preview-hasil" class="font-mono font-bold text-xs text-amber-900"></span>
            </div>
          </form>
        </div>

        <!-- PANEL 2: RIWAYAT CUTI -->
        <div id="panel-riwayat-cuti" class="${canManage ? "hidden" : ""}">
          <div class="max-h-[55vh] overflow-auto border border-slate-200 rounded-xl">
            <table class="w-full min-w-[920px] text-xs text-left">
              <thead class="bg-slate-50 text-slate-500 border-b border-slate-100">
                <tr><th class="p-3 w-28">Tanggal</th><th class="p-3 min-w-32">Jenis</th><th class="p-3 min-w-44">Keterangan</th><th class="p-3 text-center w-32">Potongan</th><th class="p-3 min-w-[160px]">Status</th>${canManage ? '<th class="p-3 min-w-[390px]">Aksi</th>' : ''}</tr>
              </thead>
              <tbody id="tbody-riwayat-cuti" class="divide-y divide-slate-100">
                ${renderRiwayatRows(myLeaves)}
              </tbody>
            </table>
          </div>
        </div>

        <!-- PANEL 3: EDIT JATAH CUTI (MANUAL HRD) -->
        ${canManage ? `
        <div id="panel-edit-jatah" class="hidden space-y-4">
          <div class="bg-amber-50 border border-amber-200 p-3.5 rounded-xl text-amber-950 text-xs leading-relaxed space-y-1">
            <div class="font-bold flex items-center gap-1.5 text-sm text-amber-900">
              <i class="fa-solid fa-pen-nib text-maroon-700"></i> Form Edit Jatah Cuti Manual HRD
            </div>
            <p>HRD memiliki otoritas penuh untuk mengatur dan mengubah kuota jatah cuti karyawan di bawah ini secara langsung.</p>
          </div>

          <form id="form-edit-jatah" class="space-y-4">
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Jatah Cuti Tahunan (Awal)</label>
                <div class="relative">
                  <input type="number" id="inp-edit-tahunan" step="0.5" min="0" required value="${sisa.jatahTahunan}" class="w-full px-3 py-2 text-sm font-bold text-blue-800 border border-slate-200 rounded-lg outline-none focus:border-blue-500 bg-white">
                  <span class="absolute right-3 top-2 text-xs text-slate-400 font-medium">Hari</span>
                </div>
                <p class="text-[10px] text-slate-400 mt-1">Terpakai: <b>${sisa.used.Tahunan} Hari</b></p>
              </div>

              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Jatah Cuti Khusus (Awal)</label>
                <div class="relative">
                  <input type="number" id="inp-edit-khusus" step="0.5" min="0" required value="${sisa.jatahKhusus}" class="w-full px-3 py-2 text-sm font-bold text-emerald-800 border border-slate-200 rounded-lg outline-none focus:border-emerald-500 bg-white">
                  <span class="absolute right-3 top-2 text-xs text-slate-400 font-medium">Hari</span>
                </div>
                <p class="text-[10px] text-slate-400 mt-1">Terpakai: <b>${sisa.used.Khusus} Hari</b></p>
              </div>

              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Jatah Akumulasi (Carryover)</label>
                <div class="relative">
                  <input type="number" id="inp-edit-akumulasi" step="0.5" min="0" required value="${sisa.jatahAkumulasi}" class="w-full px-3 py-2 text-sm font-bold text-amber-800 border border-slate-200 rounded-lg outline-none focus:border-amber-500 bg-white">
                  <span class="absolute right-3 top-2 text-xs text-slate-400 font-medium">Hari</span>
                </div>
                <p class="text-[10px] text-slate-400 mt-1">Terpakai: <b>${sisa.used.Akumulasi} Hari</b></p>
              </div>
            </div>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100">
              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Sisa Cuti Tahun Lalu (Manual HRD)</label>
                <input type="number" id="inp-edit-sisa-lalu" step="0.5" min="0" value="${k.sisa_cuti_tahun_lalu ?? ""}" placeholder="Opsional (basis kalkulasi carryover)" class="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg outline-none focus:border-maroon-400 bg-white">
                <p class="text-[10px] text-slate-400 mt-1">Jika diisi, jatah akumulasi dapat otomatis dihitung sesuai masa kerja.</p>
              </div>

              <div>
                <label class="block text-xs font-bold text-slate-700 mb-1">Batas Kedaluwarsa Cuti Akumulasi</label>
                <input type="text" id="inp-edit-expired" value="${escapeHtml(k.cuti_akumulasi_expired || '')}" placeholder="Contoh: 30 Juni 2026" class="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg outline-none focus:border-maroon-400 bg-white">
                <p class="text-[10px] text-slate-400 mt-1">Default sesuai SK: 30 Juni tahun berjalan.</p>
              </div>
            </div>

            <!-- Pratinjau kalkulasi sisa saldo -->
            <div class="bg-slate-50 border border-slate-200 p-3 rounded-xl">
              <div class="text-[11px] font-bold text-slate-600 mb-2 uppercase tracking-wide">Pratinjau Sisa Saldo Setelah Disimpan:</div>
              <div class="grid grid-cols-3 gap-2 text-center">
                <div class="bg-white p-2 rounded-lg border border-blue-100">
                  <span class="text-[10px] text-slate-400 block font-medium">Sisa Tahunan</span>
                  <span id="preview-modal-sisa-tahunan" class="text-base font-extrabold text-blue-700 font-mono">${sisa.Tahunan} Hari</span>
                </div>
                <div class="bg-white p-2 rounded-lg border border-emerald-100">
                  <span class="text-[10px] text-slate-400 block font-medium">Sisa Khusus</span>
                  <span id="preview-modal-sisa-khusus" class="text-base font-extrabold text-emerald-700 font-mono">${sisa.Khusus} Hari</span>
                </div>
                <div class="bg-white p-2 rounded-lg border border-amber-100">
                  <span class="text-[10px] text-slate-400 block font-medium">Sisa Akumulasi</span>
                  <span id="preview-modal-sisa-akumulasi" class="text-base font-extrabold text-amber-700 font-mono">${sisa.Akumulasi} Hari</span>
                </div>
              </div>
            </div>

            <div class="pt-2">
              <button type="button" id="btn-save-edit-jatah" class="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2.5 px-4 rounded-xl shadow transition flex items-center justify-center gap-2">
                <i class="fa-solid fa-floppy-disk"></i> Simpan Perubahan Jatah Cuti
              </button>
            </div>
          </form>
        </div>` : ''}
      `,
      footerHtml: canManage ? `
        <button id="btn-modal-batal" class="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-100 transition">Batal</button>
        <button id="btn-modal-simpan" class="bg-maroon-700 hover:bg-maroon-800 text-white px-5 py-2 rounded-lg text-sm font-bold shadow transition">Simpan & Cetak PDF</button>
      ` : `
        <button id="btn-modal-batal" class="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-100 transition">Tutup</button>
      `,
      onMount: (m) => {
        const tabInput = m.querySelector("#tab-input-cuti");
        const tabRiwayat = m.querySelector("#tab-riwayat-cuti");
        const tabEditJatah = m.querySelector("#tab-edit-jatah");
        const pnlInput = m.querySelector("#panel-input-cuti");
        const pnlRiwayat = m.querySelector("#panel-riwayat-cuti");
        const pnlEditJatah = m.querySelector("#panel-edit-jatah");
        const btnSimpan = m.querySelector("#btn-modal-simpan");
        const btnQuickEdit = m.querySelector("#btn-quick-switch-edit-jatah");
        // Tab Input memakai tahun tanggal cuti; Riwayat/Edit memakai tahun hari ini.
        let activeTab = canManage ? "input" : "riwayat";

        const switchTab = (tab) => {
          activeTab = tab === "riwayat" ? "riwayat" : (tab === "edit" ? "edit" : "input");
          if (tab === "riwayat") {
            if (tabRiwayat) tabRiwayat.className = "px-4 py-2 text-sm font-bold text-maroon-700 border-b-2 border-maroon-700 transition";
            if (tabInput) tabInput.className = "px-4 py-2 text-sm font-medium text-slate-500 border-b-2 border-transparent hover:text-slate-700 transition";
            if (tabEditJatah) tabEditJatah.className = "px-4 py-2 text-sm font-medium text-slate-500 border-b-2 border-transparent hover:text-slate-700 transition flex items-center gap-1.5";
            if (pnlRiwayat) pnlRiwayat.classList.remove("hidden");
            if (pnlInput) pnlInput.classList.add("hidden");
            if (pnlEditJatah) pnlEditJatah.classList.add("hidden");
            if (btnSimpan) btnSimpan.classList.add("hidden");
          } else if (tab === "edit") {
            if (tabEditJatah) tabEditJatah.className = "px-4 py-2 text-sm font-bold text-maroon-700 border-b-2 border-maroon-700 transition flex items-center gap-1.5";
            if (tabInput) tabInput.className = "px-4 py-2 text-sm font-medium text-slate-500 border-b-2 border-transparent hover:text-slate-700 transition";
            if (tabRiwayat) tabRiwayat.className = "px-4 py-2 text-sm font-medium text-slate-500 border-b-2 border-transparent hover:text-slate-700 transition";
            if (pnlEditJatah) pnlEditJatah.classList.remove("hidden");
            if (pnlInput) pnlInput.classList.add("hidden");
            if (pnlRiwayat) pnlRiwayat.classList.add("hidden");
            if (btnSimpan) btnSimpan.classList.add("hidden");
          } else {
            if (tabInput) tabInput.className = "px-4 py-2 text-sm font-bold text-maroon-700 border-b-2 border-maroon-700 transition";
            if (tabRiwayat) tabRiwayat.className = "px-4 py-2 text-sm font-medium text-slate-500 border-b-2 border-transparent hover:text-slate-700 transition";
            if (tabEditJatah) tabEditJatah.className = "px-4 py-2 text-sm font-medium text-slate-500 border-b-2 border-transparent hover:text-slate-700 transition flex items-center gap-1.5";
            if (pnlInput) pnlInput.classList.remove("hidden");
            if (pnlRiwayat) pnlRiwayat.classList.add("hidden");
            if (pnlEditJatah) pnlEditJatah.classList.add("hidden");
            if (btnSimpan) btnSimpan.classList.remove("hidden");
          }
          // Ringkasan saldo di atas tab selalu dihitung ulang sesuai konteks tab aktif.
          refreshSisa();
          syncModalStats();
          syncQuotaYearLabel();
        };

        if (tabInput && tabRiwayat) {
          tabInput.onclick = () => switchTab("input");
          tabRiwayat.onclick = () => switchTab("riwayat");
        }
        if (tabEditJatah) {
          tabEditJatah.onclick = () => switchTab("edit");
        }
        if (btnQuickEdit) {
          btnQuickEdit.onclick = () => switchTab("edit");
        }

        // Wiring Edit Jatah Manual Form
        if (pnlEditJatah) {
          const inEditTahunan = m.querySelector("#inp-edit-tahunan");
          const inEditKhusus = m.querySelector("#inp-edit-khusus");
          const inEditAkumulasi = m.querySelector("#inp-edit-akumulasi");
          const inEditSisaLalu = m.querySelector("#inp-edit-sisa-lalu");
          const inEditExpired = m.querySelector("#inp-edit-expired");
          const btnSaveEditJatah = m.querySelector("#btn-save-edit-jatah");

          const prevTahunan = m.querySelector("#preview-modal-sisa-tahunan");
          const prevKhusus = m.querySelector("#preview-modal-sisa-khusus");
          const prevAkumulasi = m.querySelector("#preview-modal-sisa-akumulasi");
          let akumulasiEditedManual = false;
          let sisaLaluEdited = false;

          const updateEditPreviews = () => {
            refreshSisa();
            const valTahunan = parseFloat(inEditTahunan?.value) || 0;
            const valKhusus = parseFloat(inEditKhusus?.value) || 0;
            const valAkumulasi = parseFloat(inEditAkumulasi?.value) || 0;

            const sisaT = Math.max(0, valTahunan - sisa.used.Tahunan);
            const sisaK = Math.max(0, valKhusus - sisa.used.Khusus);
            const sisaA = Math.max(0, valAkumulasi - sisa.used.Akumulasi);

            if (prevTahunan) prevTahunan.textContent = `${sisaT} Hari`;
            if (prevKhusus) prevKhusus.textContent = `${sisaK} Hari`;
            if (prevAkumulasi) prevAkumulasi.textContent = `${sisaA} Hari`;
          };

          if (inEditTahunan) inEditTahunan.oninput = updateEditPreviews;
          if (inEditKhusus) inEditKhusus.oninput = updateEditPreviews;
          if (inEditAkumulasi) inEditAkumulasi.oninput = () => {
            akumulasiEditedManual = true;
            updateEditPreviews();
          };

          if (inEditSisaLalu) {
            inEditSisaLalu.onchange = () => {
              sisaLaluEdited = true;
              akumulasiEditedManual = false;
              const val = inEditSisaLalu.value === "" ? null : (parseFloat(inEditSisaLalu.value) || 0);
              if (val !== null && val > 0 && inEditAkumulasi) {
                const autoAkum = calculateCarryoverJatah(val, k.tanggal_join);
                inEditAkumulasi.value = autoAkum;
                updateEditPreviews();
              }
            };
          }

          if (btnSaveEditJatah) {
            btnSaveEditJatah.onclick = async () => {
              btnSaveEditJatah.disabled = true;
              btnSaveEditJatah.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Menyimpan...`;

              try {
                const valTahunan = parseFloat(inEditTahunan.value) || 0;
                const valKhusus = parseFloat(inEditKhusus.value) || 0;
                const valAkumulasi = parseFloat(inEditAkumulasi.value) || 0;
                const valSisaLalu = inEditSisaLalu.value === "" ? null : (parseFloat(inEditSisaLalu.value) || 0);
                const valExpired = inEditExpired.value.trim();

                const payload = {
                  jatah_cuti_tahunan: valTahunan,
                  jatah_tahunan: valTahunan,
                  jatah_cuti_tahunan_manual: true,
                  jatah_cuti_khusus: valKhusus,
                  jatah_khusus: valKhusus,
                  jatah_cuti_akumulasi: valAkumulasi,
                  jatah_akumulasi: valAkumulasi,
                  sisa_cuti_tahun_lalu: valSisaLalu,
                  cuti_akumulasi_expired: valExpired || null
                };
                if (akumulasiEditedManual) {
                  // HRD mengubah langsung kuota carryover -> kunci untuk tahun berjalan.
                  payload.jatah_cuti_akumulasi_manual = true;
                  payload.jatah_cuti_akumulasi_tahun = new Date().getFullYear();
                } else if (sisaLaluEdited) {
                  // Basis "Sisa Cuti Tahun Lalu" diubah -> kembali hitung otomatis.
                  payload.jatah_cuti_akumulasi_manual = false;
                }

                await syncSaveEmployeeLeave(k, payload);

                calculateBalances();
                sisa = refreshSisa();

                // Update modal top stats
                const stAwalT = m.querySelector("#modal-stat-awal-tahunan");
                const stSisaT = m.querySelector("#modal-stat-sisa-tahunan");
                const stAwalK = m.querySelector("#modal-stat-awal-khusus");
                const stSisaK = m.querySelector("#modal-stat-sisa-khusus");
                const stAwalA = m.querySelector("#modal-stat-awal-akumulasi");
                const stSisaA = m.querySelector("#modal-stat-sisa-akumulasi");

                if (stAwalT) stAwalT.textContent = sisa.jatahTahunan;
                if (stSisaT) stSisaT.textContent = sisa.Tahunan;
                if (stAwalK) stAwalK.textContent = sisa.jatahKhusus;
                if (stSisaK) stSisaK.textContent = sisa.Khusus;
                if (stAwalA) stAwalA.textContent = sisa.jatahAkumulasi;
                if (stSisaA) stSisaA.textContent = sisa.Akumulasi;

                renderCards(allKaryawan);
                renderTable(allKaryawan);

                toast(`Jatah cuti ${k.nama_karyawan} berhasil disimpan dan diperbarui!`, "success");
              } catch (err) {
                console.error(err);
                toast("Gagal menyimpan jatah cuti: " + err.message, "error");
              } finally {
                btnSaveEditJatah.disabled = false;
                btnSaveEditJatah.innerHTML = `<i class="fa-solid fa-floppy-disk"></i> Simpan Perubahan Jatah Cuti`;
              }
            };
          }
        }

        wireRiwayatActions(m, k);

        const selJenis = m.querySelector("#inp-jenis");
        const selDurasi = m.querySelector("#inp-durasi");
        const durasiHint = m.querySelector("#inp-durasi-hint");
        const wrapTglAkhir = m.querySelector("#wrap-tgl-akhir");
        const wrapJam = m.querySelector("#wrap-jam");
        const wrapMaternity = m.querySelector("#wrap-maternity");
        const selSesi = m.querySelector("#inp-sesi-cuti");
        const inJamKeluar = m.querySelector("#inp-jam-keluar");
        const inJamKembali = m.querySelector("#inp-jam-kembali");

        const inMulai = m.querySelector("#inp-tgl-mulai");
        const inAkhir = m.querySelector("#inp-tgl-akhir");
        const inHari = m.querySelector("#inp-hari");
        const inAlasan = m.querySelector("#inp-alasan");
        const inDokumenSakit = m.querySelector("#inp-dokumen-sakit");
        const wrapDokumenSakit = m.querySelector("#wrap-dokumen-sakit");
        const lblPotong = m.querySelector("#lbl-potong-tipe");
        const txtPreviewInfo = m.querySelector("#txt-preview-info");
        const txtPreviewHasil = m.querySelector("#txt-preview-hasil");
        const wrapDaysInfo = m.querySelector("#wrap-working-days-info");
        const hrdTenureWarning = m.querySelector("#hrd-tenure-warning");

        let curCfg = null;
        let forcedHalfByType = false;

        const wrapKuotaTahun = m.querySelector("#wrap-kuota-tahun");
        const txtKuotaTahun = m.querySelector("#txt-kuota-tahun");
        const modalStatEls = {
          tahun: m.querySelector("#modal-stat-tahun"),
          awalTahunan: m.querySelector("#modal-stat-awal-tahunan"),
          sisaTahunan: m.querySelector("#modal-stat-sisa-tahunan"),
          usedTahunan: m.querySelector("#modal-stat-used-tahunan"),
          awalKhusus: m.querySelector("#modal-stat-awal-khusus"),
          sisaKhusus: m.querySelector("#modal-stat-sisa-khusus"),
          usedKhusus: m.querySelector("#modal-stat-used-khusus"),
          awalAkumulasi: m.querySelector("#modal-stat-awal-akumulasi"),
          sisaAkumulasi: m.querySelector("#modal-stat-sisa-akumulasi"),
          usedAkumulasi: m.querySelector("#modal-stat-used-akumulasi")
        };

        // Tahun kuota mengikuti konteks tab:
        // - Tab Input: tahun tanggal mulai cuti (mis. Januari 2027 -> kuota 2027).
        // - Tab Riwayat/Edit & mode lihat: tahun hari ini saat dicek (Des 2026 -> 2026).
        const leaveReferenceDate = () => {
          const raw = inMulai?.value;
          if (!raw) return null;
          const parsed = smartParseDate(raw) || new Date(raw);
          return parsed && !isNaN(parsed.getTime()) ? parsed : null;
        };
        const currentQuotaContext = () => resolveLeaveQuotaContext({
          activeTab,
          leaveDate: leaveReferenceDate(),
          now: new Date()
        });
        const currentQuotaYear = () => currentQuotaContext().targetYear;
        const refreshSisa = () => {
          const d = leaveReferenceDate();
          if (activeTab === "input") {
            sisa = getSisa(k, currentQuotaYear(), d ? inMulai.value : null);
          } else {
            const ctx = currentQuotaContext();
            sisa = getSisa(k, ctx.targetYear, ctx.refDate);
          }
          return sisa;
        };
        const syncModalStats = () => {
          const year = currentQuotaContext().targetYear;
          if (modalStatEls.tahun) {
            const suffix = year === new Date().getFullYear() ? " (berjalan)" : " (tanggal cuti)";
            modalStatEls.tahun.textContent = `Tahun ${year}${suffix}`;
          }
          if (modalStatEls.awalTahunan) modalStatEls.awalTahunan.textContent = sisa.jatahTahunan;
          if (modalStatEls.sisaTahunan) modalStatEls.sisaTahunan.textContent = sisa.Tahunan;
          if (modalStatEls.usedTahunan) modalStatEls.usedTahunan.textContent = `${sisa.used.Tahunan} Hari`;
          if (modalStatEls.awalKhusus) modalStatEls.awalKhusus.textContent = sisa.jatahKhusus;
          if (modalStatEls.sisaKhusus) modalStatEls.sisaKhusus.textContent = sisa.Khusus;
          if (modalStatEls.usedKhusus) modalStatEls.usedKhusus.textContent = `${sisa.used.Khusus} Hari`;
          if (modalStatEls.awalAkumulasi) modalStatEls.awalAkumulasi.textContent = sisa.jatahAkumulasi;
          if (modalStatEls.sisaAkumulasi) modalStatEls.sisaAkumulasi.textContent = sisa.Akumulasi;
          if (modalStatEls.usedAkumulasi) modalStatEls.usedAkumulasi.textContent = `${sisa.used.Akumulasi} Hari`;
        };
        const syncQuotaYearLabel = () => {
          if (!wrapKuotaTahun || !txtKuotaTahun) return;
          if (!curCfg) {
            wrapKuotaTahun.classList.add("hidden");
            wrapKuotaTahun.classList.remove("flex");
            return;
          }
          const year = currentQuotaYear();
          const label = year === new Date().getFullYear() ? `Tahun ${year} (berjalan)` : `Tahun ${year}`;
          txtKuotaTahun.textContent = `Kuota yang dipotong: ${label} — Tahunan ${sisa.jatahTahunan} hari, Khusus ${sisa.jatahKhusus} hari, Akumulasi ${sisa.jatahAkumulasi} hari.`;
          wrapKuotaTahun.classList.remove("hidden");
          wrapKuotaTahun.classList.add("flex");
        };

        // Pilih tab awal setelah fungsi refresh saldo siap (menghindari TDZ).
        if (options && options.defaultTab === "riwayat") {
          switchTab("riwayat");
        } else if (options && options.defaultTab === "edit") {
          switchTab("edit");
        }

        // Durasi diambil dari pilihan pengguna. Jenis cuti hanya menentukan
        // kategori pemotongan saldo, bukan lagi memaksa durasi 1 hari.
        const isHalfDayInput = () => resolveLeaveDayMode(selDurasi ? selDurasi.value : "", curCfg) === LEAVE_DAY_MODE.HALF;

        const syncDayTypeFromConfig = (cfg) => {
          if (isMaternityLeave(cfg)) {
            forcedHalfByType = false;
            if (selDurasi) {
              selDurasi.value = LEAVE_DAY_MODE.FULL;
              selDurasi.disabled = true;
            }
            if (durasiHint) {
              durasiHint.textContent = "Cuti melahirkan selalu dihitung hari penuh (3 bulan) dan tidak memotong cuti tahunan.";
            }
            return;
          }
          if (!selDurasi) return;
          const legacyHalf = checkIsHalfDay(cfg);
          if (legacyHalf) {
            selDurasi.value = LEAVE_DAY_MODE.HALF;
            selDurasi.disabled = true;
            forcedHalfByType = true;
          } else {
            if (forcedHalfByType) selDurasi.value = LEAVE_DAY_MODE.FULL;
            selDurasi.disabled = false;
            forcedHalfByType = false;
          }
          if (durasiHint) {
            durasiHint.textContent = legacyHalf
              ? "Jenis cuti ini memang dikonfigurasi setengah hari (multiplier 0.5), sehingga durasi dikunci setengah hari."
              : "Pilih Setengah Hari bila pengajuan hanya separuh hari kerja; tidak perlu membuat jenis cuti baru.";
          }
        };

        const updateCalculations = (recalculateDuration = true) => {
          if (!curCfg) {
            if (txtPreviewInfo) txtPreviewInfo.textContent = "Pilih jenis cuti untuk melihat estimasi saldo setelah pemotongan.";
            if (txtPreviewHasil) txtPreviewHasil.textContent = "";
            if (wrapDaysInfo) wrapDaysInfo.textContent = "";
            if (hrdTenureWarning) { hrdTenureWarning.classList.add("hidden"); hrdTenureWarning.innerHTML = ""; }
            return;
          }
          // Saldo, kartu ringkasan, dan label tahun wajib mengikuti tanggal cuti
          // yang dipilih (mis. Januari 2027 -> kuota 2027, bukan 2026).
          refreshSisa();
          syncModalStats();
          syncQuotaYearLabel();
          const isHalf = isHalfDayInput();
          const isMaternity = isMaternityLeave(curCfg);
          if (isHalf) {
            wrapTglAkhir?.classList.add("hidden");
            wrapJam?.classList.remove("hidden");
            inHari.value = 0.5;
            inHari.readOnly = true;
            if (inMulai.value && inAkhir) inAkhir.value = inMulai.value;
            const jamK = inJamKeluar ? inJamKeluar.value : "08:00";
            const jamM = inJamKembali ? inJamKembali.value : "12:00";
            if (wrapDaysInfo) {
              wrapDaysInfo.innerHTML = `<span class="text-blue-700 font-bold bg-blue-50 px-2.5 py-1 rounded-md border border-blue-200 inline-flex items-center gap-1.5"><i class="fa-solid fa-clock"></i> Cuti Setengah Hari (0.5 Hari Kerja) • Jam ${jamK} s/d ${jamM} WIB</span>`;
            }
          } else if (isMaternity) {
            wrapTglAkhir?.classList.remove("hidden");
            wrapJam?.classList.add("hidden");
            if (inHari) inHari.readOnly = false;
            if (inMulai.value && !inAkhir.value) inAkhir.value = maternityEndDate(inMulai.value, MATERNITY_POLICY.baseMonths);
            if (inMulai.value && inAkhir.value) {
              const hariKalender = maternityLeaveDays(inMulai.value, inAkhir.value);
              if (recalculateDuration) inHari.value = hariKalender || MATERNITY_POLICY.baseDays;
              if (wrapDaysInfo) {
                const kembali = maternityReturnDate(inMulai.value, MATERNITY_POLICY.baseMonths);
                wrapDaysInfo.innerHTML = `<span class="text-pink-700 font-bold bg-pink-50 px-2.5 py-1 rounded-md border border-pink-200 inline-flex items-center gap-1.5"><i class="fa-solid fa-baby"></i> Cuti Melahirkan (${MATERNITY_POLICY.baseMonths} bulan • ${inHari.value} hari kalender)</span> <span class="text-slate-500">Rencana kembali bekerja: <b>${escapeHtml(kembali || "-")}</b></span>`;
              }
            } else {
              if (recalculateDuration) inHari.value = MATERNITY_POLICY.baseDays;
              if (wrapDaysInfo) wrapDaysInfo.textContent = "Isi tanggal mulai untuk menghitung otomatis 3 bulan cuti melahirkan.";
            }
          } else {
            wrapTglAkhir?.classList.remove("hidden");
            wrapJam?.classList.add("hidden");
            if (inHari) inHari.readOnly = false;
            if (inMulai.value && inAkhir.value) {
              const detail = getLeaveWorkingDaysDetail(inMulai.value, inAkhir.value, calendarEvents);
              if (recalculateDuration) inHari.value = detail.totalWorkingDays;
              if (wrapDaysInfo) {
                if (detail.sundaysCount > 0 || detail.holidaysCount > 0) {
                  const holList = detail.skippedHolidays.map(h => `${h.name} (${h.date})`).join(", ");
                  wrapDaysInfo.innerHTML = `<span class="text-emerald-700 font-semibold"><i class='fa-solid fa-check' aria-hidden='true'></i> ${detail.totalWorkingDays} Hari Kerja Dihitung</span> <span class="text-slate-500">(Melewatkan ${detail.sundaysCount > 0 ? `${detail.sundaysCount} hari Minggu` : ''}${detail.sundaysCount > 0 && detail.holidaysCount > 0 ? ' & ' : ''}${detail.holidaysCount > 0 ? `${detail.holidaysCount} libur: ${holList}` : ''})</span>`;
                } else {
                  wrapDaysInfo.innerHTML = `<span class="text-slate-500 font-medium">Total: ${detail.totalWorkingDays} Hari Kerja (tidak termasuk Minggu & Libur Nasional/Perusahaan)</span>`;
                }
              }
            } else {
              if (recalculateDuration) inHari.value = curCfg.count || 1;
              if (wrapDaysInfo) wrapDaysInfo.textContent = "";
            }
          }

          const countVal = isHalf ? 0.5 : (parseFloat(inHari.value) || 0);

          // Cek peringatan ketentuan masa kerja (cuti melahirkan dikecualikan)
          if (hrdTenureWarning) {
            if (countVal > empTenure.maxLeaveDays && !isMaternity) {
              hrdTenureWarning.classList.remove("hidden");
              hrdTenureWarning.innerHTML = `
                <div class="p-3.5 bg-rose-50 border-2 border-rose-500 rounded-xl space-y-2 text-left">
                  <div class="flex items-start gap-2.5">
                    <div class="p-2 bg-rose-100 rounded-xl text-rose-700 shrink-0 mt-0.5">
                      <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/>
                      </svg>
                    </div>
                    <div class="flex-1 text-xs">
                      <h4 class="font-black text-rose-900 uppercase tracking-wide flex items-center gap-1.5">
                         PERINGATAN: MELEBIHI BATAS KETENTUAN CUTI BERTURUT-TURUT
                      </h4>
                      <div class="text-[11.5px] text-rose-800 mt-1 leading-relaxed space-y-1">
                        <p>
                          Masa kerja karyawan: <b class="font-mono text-rose-950 px-1.5 py-0.5 bg-white rounded border border-rose-200">${escapeHtml(empTenure.tenureText)} (${escapeHtml(empTenure.bracketLabel)})</b>.
                        </p>
                        <p>
                          Sesuai <b>Tabel Tambahan Cuti Penghargaan Masa Kerja</b>, batas maksimal pengambilan cuti berturut-turut per bulan: <b class="font-mono text-rose-950 px-1.5 py-0.5 bg-white rounded border border-rose-200">${empTenure.maxLeaveDays} Hari Kerja</b>.
                        </p>
                        <p>
                          Durasi yang diajukan saat ini: <b class="font-mono text-rose-950 px-1.5 py-0.5 bg-white rounded border border-rose-300 font-bold">${countVal} Hari Kerja</b> (eksklusif hari Minggu & Libur).
                        </p>
                        <div class="p-2 bg-rose-100 rounded-lg border border-rose-300 font-semibold text-rose-950 text-xs">
                           Pengajuan ini melebihi batas ketentuan SOP cuti perusahaan (${countVal} &gt; ${empTenure.maxLeaveDays} Hari Kerja). Harap pastikan persetujuan khusus direksi sebelum melanjutkan.
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              `;
            } else {
              hrdTenureWarning.classList.add("hidden");
              hrdTenureWarning.innerHTML = "";
            }
          }

          if (curCfg.potong === "Tahunan") {
            const estimasiSisa = sisa.Tahunan - countVal;
            if (txtPreviewInfo) txtPreviewInfo.innerHTML = `Potong Jatah: <b>Cuti Tahunan</b> | Saldo Awal: <b>${sisa.jatahTahunan}</b> Hari, Terpakai: <b>${sisa.used.Tahunan}</b> Hari, Pengajuan Ini: <b>${countVal}</b> Hari`;
            if (txtPreviewHasil) txtPreviewHasil.innerHTML = `Estimasi Sisa: <span class="${estimasiSisa < 0 ? 'text-rose-600' : 'text-blue-700'} font-bold text-sm">${estimasiSisa} Hari</span>`;
          } else if (curCfg.potong === "Khusus") {
            const estimasiSisa = sisa.Khusus - countVal;
            if (txtPreviewInfo) txtPreviewInfo.innerHTML = `Potong Jatah: <b>Cuti Khusus</b> | Saldo Awal: <b>${sisa.jatahKhusus}</b> Hari, Terpakai: <b>${sisa.used.Khusus}</b> Hari, Pengajuan Ini: <b>${countVal}</b> Hari`;
            if (txtPreviewHasil) txtPreviewHasil.innerHTML = `Estimasi Sisa: <span class="${estimasiSisa < 0 ? 'text-rose-600' : 'text-emerald-700'} font-bold text-sm">${estimasiSisa} Hari</span>`;
          } else if (curCfg.potong === "Akumulasi") {
            const estimasiSisa = sisa.Akumulasi - countVal;
            if (txtPreviewInfo) txtPreviewInfo.innerHTML = `Potong Jatah: <b>Carryover Akumulasi</b> | Saldo Awal: <b>${sisa.jatahAkumulasi}</b> Hari, Terpakai: <b>${sisa.used.Akumulasi}</b> Hari, Pengajuan Ini: <b>${countVal}</b> Hari`;
            if (txtPreviewHasil) txtPreviewHasil.innerHTML = `Estimasi Sisa: <span class="${estimasiSisa < 0 ? 'text-rose-600' : 'text-amber-700'} font-bold text-sm">${estimasiSisa} Hari</span>`;
          } else {
            if (txtPreviewInfo) txtPreviewInfo.innerHTML = `Tidak memotong saldo cuti tahunan/khusus/akumulasi (${curCfg.potong || 'Izin'})`;
            if (txtPreviewHasil) txtPreviewHasil.innerHTML = `<span class="text-slate-600 font-semibold">Bebas Potongan</span>`;
          }
        };

        if (selJenis) {
          selJenis.onchange = () => {
            const selectedCfg = leaveConfig.find(c => c.id === selJenis.value) || DEFAULT_LEAVE_TYPES.find(c => c.id === selJenis.value);
            if (!selectedCfg) return;
            curCfg = { ...selectedCfg, potong: resolveEffectiveLeaveDeduction(selectedCfg) };
            wrapDokumenSakit?.classList.toggle("hidden", !isSickLeave(curCfg));
            if (!isSickLeave(curCfg) && inDokumenSakit) inDokumenSakit.value = "";
            syncDayTypeFromConfig(curCfg);
            wrapMaternity?.classList.toggle("hidden", !isMaternityLeave(curCfg));
            lblPotong.textContent = "Potong Jatah: " + curCfg.potong;
            const bolehCetak = leaveTypeAllowsForm(curCfg);
            if (btnSimpan) btnSimpan.textContent = bolehCetak ? "Simpan & Cetak PDF" : "Simpan Tanpa Cetak Form";
            const infoCetak = m.querySelector("#info-cetak-form");
            if (infoCetak) {
              infoCetak.className = bolehCetak
                ? "bg-blue-50 p-3 rounded-lg border border-blue-100 mb-2"
                : "bg-amber-50 p-3 rounded-lg border border-amber-100 mb-2";
              infoCetak.innerHTML = bolehCetak
                ? `<p class="text-xs text-blue-800 font-medium">*Formulir pengajuan ini akan otomatis dicetak ke PDF untuk ditandatangani setelah disimpan.</p>`
                : `<p class="text-xs text-amber-800 font-medium">*Jenis cuti ini disetel <b>tanpa cetak form</b>. Data cuti tetap disimpan tanpa menerbitkan Form Cuti PDF.</p>`;
            }
            updateCalculations();
          };
        }

        if (selDurasi) {
          selDurasi.onchange = () => updateCalculations();
        }

        if (inMulai) inMulai.onchange = () => {
          if (curCfg && isMaternityLeave(curCfg) && inMulai.value) {
            if (inAkhir) inAkhir.value = maternityEndDate(inMulai.value, MATERNITY_POLICY.baseMonths);
          } else if (curCfg && isHalfDayInput()) {
            if (inAkhir) inAkhir.value = inMulai.value;
          }
          updateCalculations();
        };
        if (inAkhir) inAkhir.onchange = updateCalculations;
        if (inHari) inHari.oninput = () => updateCalculations(false);

        if (selSesi) {
          selSesi.onchange = () => {
            if (selSesi.value === "Cuti Pagi") {
              inJamKeluar.value = "08:00";
              inJamKembali.value = "12:00";
            } else if (selSesi.value === "Cuti Siang") {
              inJamKeluar.value = "12:00";
              inJamKembali.value = "17:00";
            }
            updateCalculations();
          };
        }
        if (inJamKeluar) inJamKeluar.onchange = updateCalculations;
        if (inJamKembali) inJamKembali.onchange = updateCalculations;

        // ---- PAKET DOKUMEN CUTI MELAHIRKAN (FORM, SURAT KETERANGAN, CHECKLIST) ----
        const maternityDocData = () => {
          const mulai = inMulai?.value || new Date().toISOString().slice(0, 10);
          return {
            namaKaryawan: k.nama_karyawan,
            nik: k.nik || k.nik_karyawan || "-",
            jabatan: k.jabatan || "-",
            divisi: k.divisi || "-",
            cabang: k.cabang || "-",
            noHp: k.no_hp_aktif || k.no_hp || "-",
            alamat: k.alamat || k.alamat_domisili || "-",
            tglMulai: mulai,
            tglSelesai: inAkhir?.value || maternityEndDate(mulai, MATERNITY_POLICY.baseMonths),
            jumlahHari: inHari?.value || null,
            hpl: "",
            namaSuami: "",
            pejabatPengganti: "",
            catatan: inAlasan?.value || "",
            namaAtasan: "",
            namaHrd: session?.nama || session?.username || "",
            tglPengajuan: new Date().toISOString().slice(0, 10)
          };
        };
        const downloadMaternityDoc = async (kind) => {
          const data = maternityDocData();
          const safeName = String(k.nama_karyawan || "Karyawan").replace(/[^a-zA-Z0-9_-]/g, "_");
          try {
            if (kind === "form") {
              await downloadHtmlAsPdf(buildMaternityLeaveFormHtml(data), `Formulir_Cuti_Melahirkan_${safeName}.pdf`);
            } else if (kind === "cert") {
              await downloadHtmlAsPdf(buildMaternityCertificateHtml(data), `Surat_Keterangan_Cuti_Melahirkan_${safeName}.pdf`);
            } else if (kind === "checklist") {
              await downloadHtmlAsPdf(buildMaternityChecklistHtml(data), `Checklist_Dokumen_Cuti_Melahirkan_${safeName}.pdf`);
            } else {
              await downloadHtmlAsPdf(buildMaternityDocumentPackageHtml(data), `Paket_Cuti_Melahirkan_${safeName}.pdf`);
            }
            toast("Dokumen cuti melahirkan berhasil diunduh", "success");
          } catch (err) {
            console.error("Gagal membuat dokumen cuti melahirkan:", err);
            toast("Gagal membuat dokumen: " + err.message, "error");
          }
        };
        m.querySelector("#btn-mat-form")?.addEventListener("click", () => downloadMaternityDoc("form"));
        m.querySelector("#btn-mat-cert")?.addEventListener("click", () => downloadMaternityDoc("cert"));
        m.querySelector("#btn-mat-checklist")?.addEventListener("click", () => downloadMaternityDoc("checklist"));
        m.querySelector("#btn-mat-package")?.addEventListener("click", () => downloadMaternityDoc("package"));

        m.querySelector("#btn-modal-batal").onclick = closeModal;

        if (btnSimpan) {
          btnSimpan.onclick = async () => {
            const form = m.querySelector("#form-input-cuti");
            if (!form.reportValidity()) return;
            if (!curCfg) {
              toast("Pilih jenis cuti terlebih dahulu", "error");
              return;
            }

            const isHalf = isHalfDayInput();
            const tglAwal = inMulai.value;
            const tglAkhirVal = isHalf ? tglAwal : (inAkhir.value || tglAwal);
            const countVal = isHalf ? 0.5 : Number(inHari.value);
            if (!Number.isFinite(countVal) || countVal <= 0) {
              toast("Jumlah hari harus lebih dari 0. Periksa rentang tanggal atau edit jumlah hari.", "error");
              return;
            }

            if (isHalf) {
              if (!inJamKeluar.value || !inJamKembali.value) {
                toast("Harap lengkapi jam keluar dan jam kembali cuti setengah hari", "warning");
                return;
              }
            }

            // Validasi memakai saldo tahun tanggal cuti, bukan tahun saat input.
            const quotaYear = new Date(tglAwal).getFullYear();
            refreshSisa();
            const sisaForQuota = sisa;
            if (curCfg.potong === "Tahunan" && sisaForQuota.Tahunan < countVal) {
              toast(`Sisa cuti tahunan ${quotaYear} tidak mencukupi (${sisaForQuota.Tahunan} hari tersisa)`, "error");
              return;
            }
            if (curCfg.potong === "Khusus" && sisaForQuota.Khusus < countVal) {
              toast(`Sisa cuti khusus ${quotaYear} tidak mencukupi (${sisaForQuota.Khusus} hari tersisa)`, "error");
              return;
            }
            if (curCfg.potong === "Akumulasi" && sisaForQuota.Akumulasi < countVal) {
              toast(`Sisa cuti akumulasi ${quotaYear} tidak mencukupi (${sisaForQuota.Akumulasi} hari tersisa)`, "error");
              return;
            }

            if (countVal > empTenure.maxLeaveDays && !isMaternityLeave(curCfg)) {
              const confirmOver = await confirmDialog(
                ` PERINGATAN KETENTUAN CUTI (SK MASA KERJA)\n\n` +
                `Sesuai Tabel Tambahan Cuti Penghargaan Masa Kerja:\n` +
                `• Karyawan: ${k.nama_karyawan}\n` +
                `• Masa Kerja: ${empTenure.tenureText} (${empTenure.bracketLabel})\n` +
                `• Batas Maksimal Cuti Berturut-turut: ${empTenure.maxLeaveDays} Hari Kerja / Bulan\n` +
                `• Durasi yang Diajukan: ${countVal} Hari Kerja (tidak termasuk Minggu & Libur)\n\n` +
                `Pengajuan ini MELEBIHI KETENTUAN (${countVal} > ${empTenure.maxLeaveDays} Hari).\n\n` +
                `Apakah Anda sebagai HRD yakin ingin tetap melanjutkan dan menyimpan pengajuan cuti ini?`,
                { title: "Konfirmasi Cuti Melebihi Batas Ketentuan", danger: true }
              );
              if (!confirmOver) return;
            }

            btnSimpan.disabled = true;
            btnSimpan.textContent = "Menyimpan catatan...";

            const jamKel = isHalf ? inJamKeluar.value : "-";
            const jamKem = isHalf ? inJamKembali.value : "-";
            const sesiCutiVal = isHalf ? (selSesi?.value || "Cuti Pagi") : null;

            const sickRecord = isDoctorCertifiedSickLeave(curCfg);
            const shouldPrintForm = leaveTypeAllowsForm(curCfg);
            const isAlphaRecord = curCfg.discipline_impact === true || curCfg.id === "A";
            const isSalaryDeduction = curCfg.potong === "Potong Gaji";
            if (isSalaryDeduction) {
              const approved = await confirmDialog(
                `Karyawan menyetujui pemotongan gaji secara proporsional sebesar ${countVal} hari kerja untuk pengajuan ini? Pernyataan persetujuan akan dicantumkan pada Form Cuti.`,
                { title: "Persetujuan Pemotongan Gaji", danger: true }
              );
              if (!approved) {
                btnSimpan.disabled = false;
                btnSimpan.textContent = "Simpan Catatan Cuti";
                return;
              }
            }
            const consentAt = isSalaryDeduction ? new Date().toISOString() : null;
            const payload = {
              nama_karyawan: k.nama_karyawan,
              tanggal: tglAwal,
              tanggal_mulai: tglAwal,
              tanggal_selesai: tglAkhirVal,
              tahun: new Date(tglAwal).getFullYear(),
              bulan: new Date(tglAwal).toLocaleString('id-ID', { month: 'long' }),
              type_cuti: `${curCfg.id} - ${curCfg.name}`,
              jenis_cuti: `${curCfg.id} - ${curCfg.name}`,
              kategori_cuti: `${curCfg.id} - ${curCfg.name}`,
              potong_jatah: curCfg.potong,
              count: countVal,
              jumlah_hari: countVal,
              isHalfDay: isHalf,
              is_half_day: isHalf,
              tipe_hari: isHalf ? "Setengah Hari" : "Hari Penuh",
              jam_keluar: jamKel,
              jam_kembali: jamKem,
              jam_mulai: jamKel,
              jam_selesai: jamKem,
              sesi_cuti: sesiCutiVal,
              keterangan_cuti: inAlasan.value,
              alasan: inAlasan.value,
              nik: k.nik || "-",
              cabang: k.cabang || "-",
              jabatan: k.jabatan || "-",
              is_potong_gaji: isSalaryDeduction,
              potong_gaji_hari: isSalaryDeduction ? countVal : 0,
              payroll_consent: isSalaryDeduction,
              payroll_consent_at: consentAt,
              payroll_consent_text: isSalaryDeduction ? `Karyawan menyetujui pemotongan gaji secara proporsional sebesar ${countVal} hari kerja.` : null,
              is_alfa: isAlphaRecord,
              alpha_days: isAlphaRecord ? countVal : 0,
              discipline_impact: isAlphaRecord,
              salary_deduction_review_required: isAlphaRecord,
              is_maternity: isMaternityLeave(curCfg),
              maternity_documents_required: isMaternityLeave(curCfg) ? MATERNITY_DOCUMENT_GROUPS.flatMap(g => g.items.filter(i => i.required).map(i => i.id)) : null,
              rencana_kembali_kerja: isMaternityLeave(curCfg) ? maternityReturnDate(tglAwal, MATERNITY_POLICY.baseMonths) : null,
              createdAt: new Date().toISOString(),
              diinput_oleh: session?.nama || session?.username || "HRD"
            };

            const pdfData = {
              ...payload,
              tgl_akhir: tglAkhirVal,
              isHalfDay: isHalf,
              is_half_day: isHalf,
              tipe_hari: isHalf ? "Setengah Hari" : "Hari Penuh",
              jam_keluar: jamKel,
              jam_kembali: jamKem,
              sesi_cuti: sesiCutiVal,
              kontak: m.querySelector("#inp-kontak")?.value || "-",
              alasan: inAlasan.value
            };

            try {
              const sickFile = sickRecord ? inDokumenSakit?.files?.[0] : null;
              if (sickFile) {
                if (sickFile.size > 10 * 1024 * 1024) throw new Error("Dokumen sakit maksimal 10 MB.");
                if (!(["application/pdf", "image/jpeg", "image/png", "image/webp"].includes(sickFile.type))) throw new Error("Dokumen sakit harus berupa PDF atau foto JPG/PNG/WebP.");
                btnSimpan.textContent = "Mengunggah dokumen sakit...";
                payload.dokumen_sakit_url = await uploadFileToDrive(sickFile, "Cuti/Surat Dokter");
                payload.dokumen_sakit_nama = sickFile.name;
                pdfData.dokumen_sakit_url = payload.dokumen_sakit_url;
              }
              const newId = await fsAdd(COL.MASTER_CUTI, payload);
              payload.id = newId;
              allCuti.unshift(payload);

              calculateBalances();
              sisa = getSisa(k, quotaYear, tglAwal);
              const sisaForSavedLeave = sisa;

              renderCards(allKaryawan);
              renderTable(allKaryawan);

              toast(sickRecord ? "Catatan sakit berhasil disimpan" : "Pengajuan cuti berhasil disimpan", "success");

              const refreshedLeaves = allCuti
                .filter(c => c.nama_karyawan === k.nama_karyawan)
                .sort((a, b) => new Date(b.tanggal) - new Date(a.tanggal));
              const historyBody = m.querySelector("#tbody-riwayat-cuti");
              if (historyBody) historyBody.innerHTML = renderRiwayatRows(refreshedLeaves);

              const statValues = {
                "#modal-stat-used-tahunan": `${sisa.used.Tahunan} Hari`,
                "#modal-stat-sisa-tahunan": sisa.Tahunan,
                "#modal-stat-used-khusus": `${sisa.used.Khusus} Hari`,
                "#modal-stat-sisa-khusus": sisa.Khusus,
                "#modal-stat-used-akumulasi": `${sisa.used.Akumulasi} Hari`,
                "#modal-stat-sisa-akumulasi": sisa.Akumulasi
              };
              Object.entries(statValues).forEach(([selector, value]) => {
                const el = m.querySelector(selector);
                if (el) el.textContent = value;
              });
              wireRiwayatActions(m, k);
              form.reset();
              curCfg = null;
              wrapDokumenSakit?.classList.add("hidden");
              switchTab("riwayat");

              pdfData.id = newId;
              if (shouldPrintForm) {
                await generatePdfAndNotify(k, pdfData, sisaForSavedLeave, {
                  recordSubmission: false,
                  publishDocument: true,
                  cetakForm: true,
                  audiences: []
                }).catch(err => toast("Cuti tersimpan, tetapi dokumen gagal diterbitkan: " + err.message, "warning"));
              } else {
                toast(sickRecord
                  ? "Catatan sakit tersimpan tanpa Form Cuti."
                  : "Cuti tersimpan tanpa cetak form sesuai pengaturan jenis cuti.", "success");
              }
            } catch (err) {
              console.error(err);
              toast("Gagal menyimpan cuti: " + err.message, "error");
            } finally {
              btnSimpan.disabled = false;
              btnSimpan.textContent = curCfg && !leaveTypeAllowsForm(curCfg) ? "Simpan Tanpa Cetak Form" : "Simpan & Cetak PDF";
            }
          };
        }
      }
    });
  }

  async function generatePdfAndNotify(k, pdfData, sisa, options = {}) {
    const audiences = new Set(options.audiences || []);
    const recordSubmission = options.recordSubmission === true;
    // Jenis cuti bisa disetel "tidak perlu cetak form" di Atur Jenis Cuti.
    const cetakForm = options.cetakForm !== false;
    // Hanya S (sakit dengan surat dokter) menjadi catatan sakit bebas
    // potongan tanpa Form Cuti. S- tetap memotong cuti tahunan dan harus
    // mengikuti alur Form Cuti biasa.
    const sickRecord = isDoctorCertifiedSickLeave({ type_cuti: pdfData.type_cuti || pdfData.jenis_cuti }) && !cetakForm;
    const publishDocument = options.publishDocument === true && !sickRecord && cetakForm;
    const needsFormPdf = !sickRecord && cetakForm && (publishDocument || audiences.has("supervisor") || audiences.has("pic"));
    let manualDeliveryCount = 0;
    try {
      toast(audiences.size ? "Menyiapkan email & notifikasi..." : "Menerbitkan Dokumen Form Cuti...", "info");

      // 1. Rekam juga ke DATA_PENGAJUAN agar terdata di rekap pengajuan & rekap otomatis sore 17:00
      if (recordSubmission) try {
        await fsAdd(COL.DATA_PENGAJUAN, {
          tipe_form: "FORM_CUTI",
          form_id: "F-ISO-CUTI",
          nama_form: "Formulir Pengajuan Cuti",
          nama_pemohon: k.nama_karyawan,
          pemohon: k.nama_karyawan,
          nik_pemohon: k.nik || k.nik_karyawan || "-",
          jabatan: k.jabatan || "-",
          divisi: k.divisi || "-",
          cabang: k.cabang || "Cirebon",
          kategori_cuti: pdfData.type_cuti || "Cuti Tahunan",
          tanggal_mulai: pdfData.tanggal,
          tanggal_selesai: pdfData.tgl_akhir || pdfData.tanggal,
          jumlah_hari: pdfData.count || (pdfData.isHalfDay ? 0.5 : 1),
          count: pdfData.count || (pdfData.isHalfDay ? 0.5 : 1),
          isHalfDay: !!pdfData.isHalfDay,
          is_half_day: !!pdfData.isHalfDay,
          tipe_hari: pdfData.isHalfDay ? "Setengah Hari" : "Hari Penuh",
          jam_keluar: pdfData.jam_keluar || "-",
          jam_kembali: pdfData.jam_kembali || "-",
          alasan: pdfData.keterangan_cuti || pdfData.alasan || "-",
          status_final: "APPROVED",
          status: "APPROVED",
          tgl: new Date().toISOString().substring(0, 10),
          tanggal_pengajuan: new Date().toISOString(),
          createdAt: new Date().toISOString(),
          diinput_oleh: "HRD"
        });
      } catch (eP) {
        console.warn("Gagal merekam cuti ke data_pengajuan:", eP);
      }

      // 2. Generate Formulir Cuti Resmi ISO HR-FORM-CUTI
      const kontakStr = leaveFormContact(k, pdfData);

      const balances = needsFormPdf ? await calculateLeaveHistoryBalances(k, {
        ...pdfData,
        nama_karyawan: k.nama_karyawan,
        nik: k.nik || k.nik_karyawan || "-",
        tanggal_mulai: pdfData.tanggal,
        tanggal_selesai: pdfData.tgl_akhir || pdfData.tanggal,
        jumlah_hari: pdfData.count || (pdfData.isHalfDay ? 0.5 : 1),
        jenis_cuti: pdfData.type_cuti,
        status_final: "APPROVED FINAL"
      }) : null;

      const formHtml = needsFormPdf ? generateStandardFormCutiHtml({
        namaKaryawan: k.nama_karyawan,
        nik: k.nik || k.nik_karyawan || "-",
        divisi: k.divisi || k.jabatan || k.cabang || "-",
        jabatan: k.jabatan || "-",
        cabang: k.cabang || "-",
        jenisCuti: pdfData.type_cuti || "Cuti",
        isHalfDay: pdfData.isHalfDay,
        tglMulai: pdfData.tanggal,
        tglSelesai: pdfData.tgl_akhir || pdfData.tanggal,
        jamKeluar: pdfData.jam_keluar || "-",
        jamKembali: pdfData.jam_kembali || "-",
        kontak: kontakStr,
        alasan: pdfData.keterangan_cuti || pdfData.alasan || "-",
        sisaTahunan: balances.sisaHakTahunan,
        sisaKhusus: balances.sisaHakKhusus,
        sisaAkumulasi: balances.sisaHakAkumulasi,
        sisaBesar: balances.sisaHakBesar,
        dipakaiTahunan: balances.dipakaiTahunan,
        dipakaiKhusus: balances.dipakaiKhusus,
        dipakaiAkumulasi: balances.dipakaiAkumulasi,
        dipakaiBesar: balances.dipakaiBesar,
        totalSisaTahunan: balances.totalSisaTahunan,
        totalSisaKhusus: balances.totalSisaKhusus,
        totalSisaAkumulasi: balances.totalSisaAkumulasi,
        totalSisaBesar: balances.totalSisaBesar,
        jumlahHari: balances.usedCount,
        tglPengajuan: new Date().toISOString(),
        namaAtasan: k.atasan || k.atasan_langsung || k.nama_atasan || k.spv || "",
        namaHrd: "STAFF HRD",
        forPdf: true
      }) : "";

      // 3. Buat attachment berkas PDF murni
      const cleanEmpName = (k.nama_karyawan || "Karyawan").replace(/[^a-zA-Z0-9_-]/g, "_");
      const attachments = [];
      if (!sickRecord && cetakForm && (audiences.has("supervisor") || audiences.has("pic"))) try {
        const pdfBase64 = await generateHtmlAsPdfBase64(formHtml);
        if (!pdfBase64) throw new Error("Hasil konversi PDF kosong");
        attachments.push({
          filename: `Form_Cuti_${cleanEmpName}.pdf`,
          content: pdfBase64,
          encoding: "base64",
          contentType: "application/pdf"
        });
      } catch (ePdf) {
        console.error("Gagal membuat lampiran PDF Form Cuti:", ePdf);
        throw new Error("Form Cuti PDF gagal dibuat. Email kepada atasan tidak dikirim tanpa lampiran yang sesuai.");
      }

      // 4. Resolusi Penerima Notifikasi (Karyawan, Atasan di Cabang Sama, Rekan Se-Divisi di Cabang Sama)
      const empNama = (k.nama_karyawan || k.nama || "").trim();
      const empNik = (k.nik || k.nik_karyawan || "").trim();
      const empCabang = (k.cabang || "").trim();
      const empDivisi = (k.divisi || k.departemen || k.bagian || "").trim();
      const empJabatan = (k.jabatan || k.posisi || "").trim();
      const empAtasanNama = (k.atasan || k.atasan_langsung || k.nama_atasan || k.spv || "").trim();

      const [allUsers, masterKaryawan] = await Promise.all([
        fsGetAll(COL.USERS).catch(() => []),
        (allKaryawan && allKaryawan.length > 0) ? Promise.resolve(allKaryawan) : fsGetAll(COL.MASTER_KARYAWAN).catch(() => [])
      ]);

      const resolveEmailAndUser = (empOrUser, fallbackName = "", fallbackNik = "") => {
        let name = (empOrUser?.nama_karyawan || empOrUser?.nama || fallbackName || "").trim();
        let nik = (empOrUser?.nik_karyawan || empOrUser?.nik || fallbackNik || "").trim();
        let email = (empOrUser?.email || "").trim();
        let username = empOrUser?.username || "";
        let cabang = (empOrUser?.cabang || "").trim();
        let divisi = (empOrUser?.divisi || empOrUser?.departemen || empOrUser?.bagian || "").trim();
        let jabatan = (empOrUser?.jabatan || empOrUser?.posisi || "").trim();

        const uMatch = allUsers.find(u => 
          (nik && u.nik && String(u.nik).trim() === nik) ||
          (name && u.nama && u.nama.trim().toLowerCase() === name.toLowerCase()) ||
          (nik && u.username && String(u.username).trim() === nik) ||
          (username && u.username && String(u.username).trim().toLowerCase() === String(username).trim().toLowerCase())
        );
        if (uMatch) {
          if (!email && uMatch.email) email = uMatch.email.trim();
          if (!username && uMatch.username) username = uMatch.username.trim();
          if (!cabang && uMatch.cabang) cabang = uMatch.cabang.trim();
          if (!divisi && uMatch.divisi) divisi = uMatch.divisi.trim();
          if (!jabatan && uMatch.jabatan) jabatan = uMatch.jabatan.trim();
        }

        const kMatch = masterKaryawan.find(m => 
          (nik && m.nik && String(m.nik).trim() === nik) ||
          (name && m.nama_karyawan && m.nama_karyawan.trim().toLowerCase() === name.toLowerCase())
        );
        if (kMatch) {
          if (!email && kMatch.email) email = kMatch.email.trim();
          if (!cabang && kMatch.cabang) cabang = kMatch.cabang.trim();
          if (!divisi && (kMatch.divisi || kMatch.departemen)) divisi = (kMatch.divisi || kMatch.departemen).trim();
          if (!jabatan && kMatch.jabatan) jabatan = kMatch.jabatan.trim();
        }

        return {
          nama: name,
          nik: nik,
          email: (email && email.includes("@")) ? email.trim() : null,
          username: username || nik || name,
          cabang: cabang,
          divisi: divisi,
          jabatan: jabatan
        };
      };

      // 4a. Karyawan yang Cuti
      const recipientEmails = [];
      const empContact = resolveEmailAndUser(k, empNama, empNik);
      if (empContact.email) {
        recipientEmails.push(empContact.email);
      }
      try {
        const targets = await getTargetsForRole("PEMOHON", empNama);
        for (const t of targets) {
          if (t.email && t.email.includes("@") && !recipientEmails.includes(t.email.trim())) {
            recipientEmails.push(t.email.trim());
          }
        }
      } catch (eT) {}

      // 4b. Atasan Karyawan (Wajib melihat Cabang Karyawan yang Cuti)
      // Mencegah SPV Sales cabang lain (misal Malang) menerima notifikasi cuti karyawan cabang Cirebon
      const atasanTargets = [];
      const atasanEmails = [];
      const leadershipRegex = /\b(spv|supervisor|koordinator|coordinator|manager|head|kepala|kabag|lead|asmen|asisten manager|kacab|kepala cabang)\b/i;

      // 1) Cek atasan langsung jika diset di profil karyawan
      if (empAtasanNama) {
        const atasanEmp = masterKaryawan.find(m => 
          (m.nama_karyawan || m.nama || "").trim().toLowerCase() === empAtasanNama.toLowerCase()
        );
        const atasanUser = allUsers.find(u => 
          (u.nama || "").trim().toLowerCase() === empAtasanNama.toLowerCase() ||
          (u.username || "").trim().toLowerCase() === empAtasanNama.toLowerCase()
        );
        const atasanObj = atasanEmp || atasanUser;
        if (atasanObj) {
          const atasanInfo = resolveEmailAndUser(atasanObj, empAtasanNama);
          const atasanCabang = (atasanInfo.cabang || "").toLowerCase();
          const targetCabang = (empCabang || "").toLowerCase();
          // Fail-closed: atasan langsung hanya boleh menerima info jika data cabangnya
          // terisi dan sama persis dengan cabang karyawan yang cuti.
          const matchCabangAtasan = Boolean(targetCabang && atasanCabang && atasanCabang === targetCabang);
          if (matchCabangAtasan && atasanInfo.nama.toLowerCase() !== empNama.toLowerCase()) {
            atasanTargets.push(atasanInfo);
          }
        }
      }

      // 2) Cari SPV / Koordinator / Manager di Divisi dan Cabang yang SAMA
      if (empCabang) {
        masterKaryawan.forEach(m => {
          const mNama = (m.nama_karyawan || m.nama || "").trim();
          if (!mNama || mNama.toLowerCase() === empNama.toLowerCase()) return;

          const mCabang = (m.cabang || "").trim().toLowerCase();
          const mDivisi = (m.divisi || m.departemen || m.bagian || "").trim().toLowerCase();
          const mJabatan = (m.jabatan || m.posisi || "").trim().toLowerCase();

          // VALIDASI KETAT: Cabang HARUS sama persis dengan cabang karyawan yang cuti!
          if (mCabang !== empCabang.toLowerCase()) return;

          const isSameDivisi = empDivisi && (mDivisi === empDivisi.toLowerCase() || mDivisi.includes(empDivisi.toLowerCase()) || empDivisi.toLowerCase().includes(mDivisi));
          const isSpvOrLeader = leadershipRegex.test(mJabatan);
          const isKacab = /\b(kepala cabang|kacab|branch manager)\b/i.test(mJabatan);

          if ((isSameDivisi && isSpvOrLeader) || isKacab) {
            const info = resolveEmailAndUser(m, mNama);
            if (!atasanTargets.some(t => t.nama.toLowerCase() === info.nama.toLowerCase())) {
              atasanTargets.push(info);
            }
          }
        });

        allUsers.forEach(u => {
          const uNama = (u.nama || "").trim();
          if (!uNama || uNama.toLowerCase() === empNama.toLowerCase()) return;

          const uCabang = (u.cabang || "").trim().toLowerCase();
          const uDivisi = (u.divisi || "").trim().toLowerCase();
          const uRole = (u.role || "").trim().toUpperCase();

          if (uCabang !== empCabang.toLowerCase()) return;

          const isSameDivisi = empDivisi && (uDivisi === empDivisi.toLowerCase() || uDivisi.includes(empDivisi.toLowerCase()) || empDivisi.toLowerCase().includes(uDivisi));
          const isLeaderRole = ["SPV", "SUPERVISOR", "MANAGER", "KOORDINATOR", "KEPALA_CABANG", "KACAB", "BRANCH MANAGER", "BRANCH_MANAGER"].includes(uRole);

          if (isSameDivisi && isLeaderRole) {
            const info = resolveEmailAndUser(u, uNama);
            if (!atasanTargets.some(t => t.nama.toLowerCase() === info.nama.toLowerCase())) {
              atasanTargets.push(info);
            }
          }
        });
      }

      atasanTargets.forEach(t => {
        if (t.email && !atasanEmails.includes(t.email) && !recipientEmails.includes(t.email)) {
          atasanEmails.push(t.email);
        }
      });

      // 4c. Rekan Satu Divisi Karyawan (Wajib melihat Cabang Karyawan yang Cuti)
      const peerTargets = [];
      const peerEmails = [];

      if (empCabang && empDivisi) {
        masterKaryawan.forEach(m => {
          const mNama = (m.nama_karyawan || m.nama || "").trim();
          if (!mNama || mNama.toLowerCase() === empNama.toLowerCase()) return;

          const mCabang = (m.cabang || "").trim().toLowerCase();
          const mDivisi = (m.divisi || m.departemen || m.bagian || "").trim().toLowerCase();

          // KETAT: Cabang dan Divisi HARUS sama persis dengan karyawan yang cuti
          const isSameCabang = mCabang === empCabang.toLowerCase();
          const isSameDivisi = mDivisi === empDivisi.toLowerCase() || mDivisi.includes(empDivisi.toLowerCase()) || empDivisi.toLowerCase().includes(mDivisi);

          if (isSameCabang && isSameDivisi) {
            const isAlreadyAtasan = atasanTargets.some(a => a.nama.toLowerCase() === mNama.toLowerCase());
            if (!isAlreadyAtasan) {
              const info = resolveEmailAndUser(m, mNama);
              if (!peerTargets.some(p => p.nama.toLowerCase() === info.nama.toLowerCase())) {
                peerTargets.push(info);
              }
            }
          }
        });
      }

      peerTargets.forEach(p => {
        if (p.email && !peerEmails.includes(p.email) && !recipientEmails.includes(p.email) && !atasanEmails.includes(p.email)) {
          peerEmails.push(p.email);
        }
      });

      // 5. Pengiriman Email Notifikasi (Karyawan, Atasan di Cabang Sama, Rekan Se-Divisi di Cabang Sama)
      const tglCutiStr = `${fmtDateShort(pdfData.tanggal)}${pdfData.tgl_akhir && pdfData.tgl_akhir !== pdfData.tanggal ? ' s/d ' + fmtDateShort(pdfData.tgl_akhir) : ''}`;
      const durasiStr = pdfData.isHalfDay 
        ? `0.5 Hari Kerja (Jam ${pdfData.jam_keluar || '08:00'} - ${pdfData.jam_kembali || '12:00'} WIB)`
        : `${pdfData.count || 1} Hari Kerja`;
      const sickDocumentUrl = sickRecord && /^https:\/\//i.test(String(pdfData.dokumen_sakit_url || "")) ? pdfData.dokumen_sakit_url : "";

      // 5a. Email ke Karyawan yang Bersangkutan: rincian saja, tanpa Form Cuti.
      if (audiences.has("employee") && recipientEmails.length > 0) {
        const emailBodyKaryawan = buildStandardEmailHtml({
          badgeText: sickRecord ? "Catatan Sakit Tercatat" : "Cuti Tercatat",
          badgeVariant: "green",
          title: sickRecord ? "Catatan Sakit Anda Telah Dicatat" : "Pengajuan Cuti Anda Telah Dicatat",
          recipientName: k.nama_karyawan,
          introText: sickRecord ? "Ketidakhadiran karena sakit Anda telah dicatat oleh Tim HRD tanpa menerbitkan Form Cuti." : "Pengajuan cuti Anda telah diverifikasi dan dicatat oleh Tim HRD. Berikut rincian cuti Anda.",
          infoList: [
            { label: "Nama Karyawan", value: k.nama_karyawan },
            { label: "NIK", value: k.nik || k.nik_karyawan || "-" },
            { label: "Divisi & Cabang", value: `${empDivisi || "-"} • Cabang ${empCabang || "-"}` },
            { label: "Jenis Cuti", value: pdfData.type_cuti || "Cuti" },
            { label: "Tanggal Cuti", value: tglCutiStr },
            { label: "Durasi Cuti", value: durasiStr },
            { label: "Keperluan", value: pdfData.alasan || pdfData.keterangan_cuti || "-" },
            { label: "Pemotongan Saldo", value: getCutiDeductionCategory(pdfData).category === "Tidak Dipotong" ? "Bebas Potongan" : pdfData.potong_jatah || "Tahunan" }
          ],
          actionUrl: sickDocumentUrl,
          actionText: "Buka Dokumen Sakit →",
          secondaryNote: sickRecord ? (sickDocumentUrl ? "Dokumen sakit dapat dibuka lewat tombol di atas; Form Cuti tidak dibuat." : "Tidak ada dokumen yang diunggah. Form Cuti tidak dibuat.") : "Rincian cuti telah tersimpan di sistem HRIS CV Andela Jaya. Jatah cuti terbaru dapat dilihat di portal HRIS."
        });

        const employeeEmailSent = await sendEmailNotif(
          recipientEmails.join(", "),
          sickRecord ? `[HRIS] Catatan Sakit: ${k.nama_karyawan} (${fmtDateShort(pdfData.tanggal)})` : `[HRIS Cuti] Pengajuan Cuti Tercatat: ${k.nama_karyawan} (${fmtDateShort(pdfData.tanggal)})`,
          emailBodyKaryawan,
          "",
          null,
          { manual: true }
        );
        if (!employeeEmailSent) {
          throw new Error("Email kepada karyawan gagal dikirim. Periksa alamat email dan layanan pengiriman.");
        }
        manualDeliveryCount++;
        for (const target of await getTargetsForRole("PEMOHON", empNama).catch(() => [])) {
          if (target.username) await notifyUser(target.username, sickRecord ? "Catatan Sakit Tercatat" : "Pengajuan Cuti Tercatat", `Data Anda (${pdfData.tanggal_display || pdfData.tanggal}) telah dicatat HRD.`, "#cuti", { manual: true }).catch(() => {});
        }
        toast(`Email terkirim ke karyawan: ${recipientEmails.join(", ")}`, "success");
      } else if (audiences.has("employee")) {
        throw new Error("Alamat email karyawan tidak ditemukan. Tambahkan email pada profil sebelum mengirim.");
      }

      // 5b. Email ke Atasan Karyawan (Satu Cabang & Divisi Terkait, dengan Lampiran Form Cuti)
      if (audiences.has("supervisor") && atasanEmails.length > 0) {
        try {
          const emailBodyAtasan = buildStandardEmailHtml({
            badgeText: `Info Cuti Anggota Tim • Cabang ${empCabang || '-'}`,
            badgeVariant: "maroon",
            title: "Pemberitahuan Cuti Anggota Tim / Bawahan",
            recipientName: "Bapak/Ibu Pimpinan & Atasan Terkait",
            introText: sickRecord
              ? `Pemberitahuan ketidakhadiran karena sakit: anggota tim Anda di cabang ${escapeHtml(empCabang || '-')} telah dicatat HRD. Tidak ada Form Cuti yang diterbitkan.`
              : !cetakForm
                ? `Pemberitahuan resmi: Anggota tim Anda di divisi <strong>${empDivisi || '-'}</strong> Cabang <strong>${empCabang || '-'}</strong> telah dicatat pelaksanaan cutinya oleh Tim HRD. Jenis cuti ini <strong>tidak memerlukan Form Cuti</strong> (tanpa cetak form).`
                : `Pemberitahuan resmi: Anggota tim Anda di divisi <strong>${empDivisi || '-'}</strong> Cabang <strong>${empCabang || '-'}</strong> telah diverifikasi dan dicatat pelaksanaan cutinya oleh Tim HRD. Dokumen Form Cuti resmi terlampir pada email ini untuk keperluan koordinasi operasional.`,
            infoList: [
              { label: "Nama Karyawan", value: k.nama_karyawan },
              { label: "NIK", value: k.nik || k.nik_karyawan || "-" },
              { label: "Jabatan & Divisi", value: `${empJabatan || "-"} (${empDivisi || "-"})` },
              { label: "Cabang Penugasan", value: `Cabang ${empCabang || "-"}` },
              { label: "Jenis Cuti", value: pdfData.type_cuti || "Cuti" },
              { label: "Tanggal Pelaksanaan", value: tglCutiStr },
              { label: "Durasi Cuti", value: durasiStr },
              { label: "Keperluan", value: pdfData.alasan || pdfData.keterangan_cuti || "-" },
              { label: "Kontak Selama Cuti", value: kontakStr },
              ...(sickRecord || !cetakForm ? [] : [{ label: "Dokumen Terlampir", value: ` Form_Cuti_${cleanEmpName}.pdf` }])
            ],
            secondaryNote: `Mohon pimpinan cabang dan supervisor divisi ${empDivisi || ''} Cabang ${empCabang || ''} dapat menyesuaikan jadwal dan pembagian tugas operasional selama masa cuti karyawan.`
          });

          const sent = await sendEmailNotif(
            atasanEmails.join(", "),
            `[Info Cuti Karyawan] ${k.nama_karyawan} (${empJabatan || empDivisi || 'Karyawan'} - Cabang ${empCabang || '-'}) Cuti (${tglCutiStr})`,
            emailBodyAtasan,
            "",
            sickRecord ? null : attachments,
            { manual: true }
          );
          if (!sent) throw new Error("Layanan email menolak pengiriman ke atasan.");
          manualDeliveryCount++;
          for (const target of atasanTargets) if (target.username) await notifyUser(target.username, `[Info Tim] ${empNama}`, `Ketidakhadiran ${empNama} (${tglCutiStr}) telah dicatat HRD.`, "#cuti", { manual: true }).catch(() => {});
          toast(`Info terkirim ke atasan cabang ${empCabang}: ${atasanEmails.join(", ")}`, "success");
        } catch (eAtasanMail) {
          console.warn("Gagal mengirim email info cuti ke atasan:", eAtasanMail);
          throw eAtasanMail;
        }
      }

      // 5c. Email ke Rekan Satu Divisi Karyawan (Satu Cabang & Divisi Terkait)
      if (audiences.has("peers") && peerEmails.length > 0) {
        try {
          const emailBodyPeers = buildStandardEmailHtml({
            badgeText: `Info Rekan Divisi ${empDivisi || ''} • Cabang ${empCabang || ''}`,
            badgeVariant: "blue",
            title: "Jadwal Cuti Rekan Kerja Se-Divisi",
            recipientName: `Rekan-Rekan Divisi ${empDivisi || ''}`,
            introText: `Informasi koordinasi tim: Rekan kerja Anda di divisi <strong>${empDivisi || '-'}</strong> Cabang <strong>${empCabang || '-'}</strong> akan melaksanakan cuti sesuai jadwal berikut. Mohon rekan-rekan dapat saling berkoordinasi untuk kelancaran operasional.`,
            infoList: [
              { label: "Nama Rekan Cuti", value: k.nama_karyawan },
              { label: "Jabatan", value: empJabatan || "-" },
              { label: "Divisi & Cabang", value: `${empDivisi || "-"} • Cabang ${empCabang || "-"}` },
              { label: "Jenis Cuti", value: pdfData.type_cuti || "Cuti" },
              { label: "Jadwal Cuti", value: tglCutiStr },
              { label: "Durasi Cuti", value: durasiStr },
              { label: "Kontak Selama Cuti", value: kontakStr }
            ],
            secondaryNote: `Koordinasikan tugas operasional bersama tim satu divisi dan atasan selama masa cuti berlangsung.`
          });

          const sent = await sendEmailNotif(
            peerEmails.join(", "),
            `[Info Cuti Rekan Se-Divisi] ${k.nama_karyawan} (Divisi ${empDivisi} - Cabang ${empCabang}) Cuti (${tglCutiStr})`,
            emailBodyPeers,
            "",
            null,
            { manual: true }
          );
          if (!sent) throw new Error("Layanan email menolak pengiriman ke rekan kerja.");
          manualDeliveryCount++;
          for (const target of peerTargets) if (target.username) await notifyUser(target.username, `[Info Rekan Tim] ${empNama}`, `Ketidakhadiran ${empNama} (${tglCutiStr}) telah dicatat HRD.`, "#cuti", { manual: true }).catch(() => {});
          toast(`Info terkirim ke rekan se-divisi cabang ${empCabang} (${peerEmails.length} rekan)`, "info");
        } catch (ePeerMail) {
          console.warn("Gagal mengirim email info cuti ke rekan kerja:", ePeerMail);
          throw ePeerMail;
        }
      }

      // 5d. Email ke PIC Cabang (penerima dokumen Form Cuti)
      if (audiences.has("pic")) {
        const cfgPic = await getBranchEmailNotificationSettings().catch(() => ({ branches: {} }));
        const branchesPic = cfgPic.branches || {};
        const targetBranch = String(empCabang || "").trim().toLowerCase();
        const picKey = Object.keys(branchesPic).find(name => name.trim().toLowerCase() === targetBranch);
        const picEmail = picKey ? String(branchesPic[picKey]?.pic_email || "").trim() : "";
        if (!picEmail || !picEmail.includes("@")) {
          throw new Error(`Email PIC Cabang ${empCabang || "-"} belum diatur di Konfigurasi.`);
        }
        try {
          const emailBodyPic = buildStandardEmailHtml({
            badgeText: `Dokumen Form Cuti • Cabang ${empCabang || "-"}`,
            badgeVariant: "maroon",
            title: "Pengiriman Dokumen Form Cuti ke PIC Cabang",
            recipientName: `PIC Cabang ${empCabang || "-"}`,
            introText: sickRecord
              ? `Pemberitahuan ketidakhadiran karena sakit: karyawan Cabang ${escapeHtml(empCabang || "-")} telah dicatat HRD. Tidak ada Form Cuti yang diterbitkan.`
              : !cetakForm
                ? `Pemberitahuan resmi: karyawan Cabang <strong>${empCabang || "-"}</strong> telah dicatat pelaksanaan cutinya oleh Tim HRD. Jenis cuti ini <strong>tidak memerlukan Form Cuti</strong>.`
                : `Dokumen Form Cuti resmi untuk karyawan Cabang <strong>${empCabang || "-"}</strong> terlampir pada email ini. Mohon dokumen ini diarsipkan dan digunakan untuk koordinasi operasional cabang.`,
            infoList: [
              { label: "Nama Karyawan", value: k.nama_karyawan },
              { label: "NIK", value: k.nik || k.nik_karyawan || "-" },
              { label: "Jabatan & Divisi", value: `${empJabatan || "-"} (${empDivisi || "-"})` },
              { label: "Cabang Penugasan", value: `Cabang ${empCabang || "-"}` },
              { label: "Jenis Cuti", value: pdfData.type_cuti || "Cuti" },
              { label: "Tanggal Pelaksanaan", value: tglCutiStr },
              { label: "Durasi Cuti", value: durasiStr },
              { label: "Keperluan", value: pdfData.alasan || pdfData.keterangan_cuti || "-" },
              { label: "Kontak Selama Cuti", value: kontakStr },
              ...(sickRecord || !cetakForm ? [] : [{ label: "Dokumen Terlampir", value: ` Form_Cuti_${cleanEmpName}.pdf` }])
            ],
            secondaryNote: `Email ini dikirim ke PIC Cabang ${empCabang || "-"} sesuai pengaturan Konfigurasi HRIS.`
          });

          const sent = await sendEmailNotif(
            picEmail,
            `[Form Cuti PIC] ${k.nama_karyawan} (Cabang ${empCabang || "-"}) Cuti (${tglCutiStr})`,
            emailBodyPic,
            "",
            sickRecord || !cetakForm ? null : attachments,
            { manual: true }
          );
          if (!sent) throw new Error("Layanan email menolak pengiriman ke PIC cabang.");
          manualDeliveryCount++;
          toast(`Dokumen Form Cuti terkirim ke PIC Cabang ${empCabang}: ${picEmail}`, "success");
        } catch (ePicMail) {
          console.warn("Gagal mengirim email Form Cuti ke PIC cabang:", ePicMail);
          throw ePicMail;
        }
      }

      // 6. Coba Google Apps Script dan unduh PDF untuk HRD
      if (publishDocument) try {
        const result = await generateAndSaveCutiDocument({
          id: pdfData.id,
          no_referensi: pdfData.no_referensi || pdfData.id,
          nama_karyawan: k.nama_karyawan,
          divisi: k.divisi || k.jabatan || k.cabang || "-",
          jabatan: k.jabatan || "-",
          cabang: k.cabang || "-",
          jenis_cuti: pdfData.type_cuti,
          tipe_hari: pdfData.isHalfDay ? "Setengah Hari" : "Hari Penuh",
          tanggal_mulai: pdfData.tanggal,
          tanggal_selesai: pdfData.tgl_akhir || pdfData.tanggal,
          keterangan_cuti: pdfData.keterangan_cuti,
          kontak: kontakStr,
          jam_keluar: pdfData.jam_keluar,
          jam_kembali: pdfData.jam_kembali,
          sisa_tahunan: balances.sisaHakTahunan,
          sisa_khusus: balances.sisaHakKhusus,
          sisa_akumulasi: balances.sisaHakAkumulasi,
          sisa_besar: balances.sisaHakBesar,
          tanggal_pengajuan: fmtDateShort(new Date())
        });
        if (result && result.pdfUrl && result.pdfUrl !== "#") {
          window.open(result.pdfUrl, "_blank");
        } else {
          await downloadHtmlAsPdf(formHtml, `Form_Cuti_${cleanEmpName}.pdf`);
        }
      } catch (errGas) {
        await downloadHtmlAsPdf(formHtml, `Form_Cuti_${cleanEmpName}.pdf`);
      }

      if (audiences.size && manualDeliveryCount === 0) {
        throw new Error("Penerima tidak ditemukan. Periksa email, username, cabang, divisi, dan data atasan karyawan.");
      }
      toast(audiences.size
        ? "Email & notifikasi cuti berhasil dikirim secara manual."
        : cetakForm
          ? "Dokumen Form Cuti berhasil diterbitkan tanpa pengiriman otomatis."
          : "Data cuti tersimpan tanpa cetak form sesuai pengaturan jenis cuti.",
        "success");
    } catch (err) {
      console.error("Error generatePdfAndNotify:", err);
      if (audiences.size) {
        toast("Gagal mengirim manual: " + err.message, "error");
        throw err;
      }
      toast("Memproses versi cadangan: " + err.message, "warning");
      await printCutiPdfFallback(k, pdfData);
    }
  }

  async function printCutiPdfFallback(k, data) {
    toast("Sedang memproses PDF cadangan...", "info");

    const kontakStr = leaveFormContact(k, data);

    // PENTING: saldo pada PDF cadangan WAJIB dihitung ulang via
    // calculateLeaveHistoryBalances (sumber yang sama dengan sistem), BUKAN
    // memakai snapshot getSisa(k) dari pemanggil — snapshot itu sudah mencakup
    // cuti yang sedang diterbitkan dokumennya, sehingga "Sisa Hak" dan
    // "Total Sisa" pada form cetak berkurang ganda (tidak sesuai sistem).
    const balances = await calculateLeaveHistoryBalances(k, {
      ...data,
      nama_karyawan: k.nama_karyawan,
      nik: k.nik || k.nik_karyawan || "-",
      tanggal_mulai: data.tanggal,
      tanggal_selesai: data.tgl_akhir || data.tanggal,
      jumlah_hari: data.count || (data.isHalfDay ? 0.5 : 1),
      jenis_cuti: data.type_cuti
    });

    const html = generateStandardFormCutiHtml({
      namaKaryawan: k.nama_karyawan,
      nik: k.nik || k.nik_karyawan || "-",
      divisi: k.divisi || k.jabatan || k.cabang || "-",
      jabatan: k.jabatan || "-",
      cabang: k.cabang || "-",
      jenisCuti: data.type_cuti || "Cuti",
      isHalfDay: data.isHalfDay,
      tglMulai: data.tanggal,
      tglSelesai: data.tgl_akhir || data.tanggal,
      jamKeluar: data.jam_keluar || "-",
      jamKembali: data.jam_kembali || "-",
      kontak: kontakStr,
      alasan: data.keterangan_cuti || "-",
      sisaTahunan: balances.sisaHakTahunan,
      sisaKhusus: balances.sisaHakKhusus,
      sisaAkumulasi: balances.sisaHakAkumulasi,
      sisaBesar: balances.sisaHakBesar,
      dipakaiTahunan: balances.dipakaiTahunan,
      dipakaiKhusus: balances.dipakaiKhusus,
      dipakaiAkumulasi: balances.dipakaiAkumulasi,
      dipakaiBesar: balances.dipakaiBesar,
      totalSisaTahunan: balances.totalSisaTahunan,
      totalSisaKhusus: balances.totalSisaKhusus,
      totalSisaAkumulasi: balances.totalSisaAkumulasi,
      totalSisaBesar: balances.totalSisaBesar,
      jumlahHari: balances.usedCount,
      tglPengajuan: new Date().toISOString(),
      forPdf: true
    });

    const cleanEmpName = (k.nama_karyawan || "Karyawan").replace(/[^a-zA-Z0-9_-]/g, "_");
    await downloadHtmlAsPdf(html, `Form_Cuti_${cleanEmpName}.pdf`);
    toast("PDF berhasil diunduh!", "success");
  }

 container.querySelector("#btn-maternity-package")?.addEventListener("click", () => {
  const todayIso = new Date().toISOString().slice(0, 10);
  const empOptions = allKaryawan
    .slice()
    .sort((a, b) => String(a.nama_karyawan || "").localeCompare(String(b.nama_karyawan || ""), "id"))
    .map(emp => `<option value="${escapeHtml(emp.id || emp.nik || emp.nama_karyawan)}">${escapeHtml(emp.nama_karyawan || "-")} — ${escapeHtml(emp.jabatan || "-")} (${escapeHtml(emp.cabang || "-")})</option>`)
    .join("");

  openModal({
    title: "Paket Dokumen Cuti Melahirkan",
    size: "xl",
    bodyHtml: `
      <div class="space-y-3 text-left">
        <div class="p-3 rounded-xl border border-pink-200 bg-pink-50/70 text-xs text-pink-950 leading-relaxed">
          <div class="font-black uppercase tracking-wide flex items-center gap-1.5"><i class="fa-solid fa-baby"></i> ${escapeHtml(MATERNITY_POLICY.regulation)}</div>
          <p class="mt-1">Durasi <b>3 bulan (${MATERNITY_POLICY.baseDays} hari kalender)</b> dan dapat diperpanjang maksimal 3 bulan dengan surat dokter. Upah <b>100% bulan ke-1 s/d ke-4</b> dan <b>75% bulan ke-5 s/d ke-6</b>. Cuti ini tidak mengurangi cuti tahunan.</p>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="sm:col-span-2">
            <label class="block text-xs font-bold text-slate-600 mb-1">Pilih Karyawan</label>
            <select id="mat-emp" class="w-full px-3 py-2 text-sm border rounded-lg outline-none bg-white focus:border-pink-400">
              <option value="">-- Pilih Karyawan --</option>
              ${empOptions}
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">Tanggal Mulai Cuti</label>
            <input type="date" id="mat-mulai" value="${todayIso}" class="w-full px-3 py-2 text-sm border rounded-lg outline-none focus:border-pink-400">
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">Tanggal Selesai Cuti</label>
            <input type="date" id="mat-selesai" value="${maternityEndDate(todayIso, MATERNITY_POLICY.baseMonths)}" class="w-full px-3 py-2 text-sm border rounded-lg outline-none focus:border-pink-400">
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">Perkiraan Tanggal Lahir (HPL)</label>
            <input type="date" id="mat-hpl" class="w-full px-3 py-2 text-sm border rounded-lg outline-none focus:border-pink-400">
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-600 mb-1">Nama Suami / Pendamping</label>
            <input type="text" id="mat-suami" class="w-full px-3 py-2 text-sm border rounded-lg outline-none focus:border-pink-400">
          </div>
          <div class="sm:col-span-2">
            <label class="block text-xs font-bold text-slate-600 mb-1">Catatan Tambahan</label>
            <input type="text" id="mat-catatan" placeholder="Contoh: rencana cuti mulai 1 minggu sebelum HPL" class="w-full px-3 py-2 text-sm border rounded-lg outline-none focus:border-pink-400">
          </div>
        </div>

        <div>
          <div class="text-xs font-bold text-slate-700 mb-1.5">Dokumen yang harus disiapkan & diserahkan:</div>
          <div class="grid grid-cols-1 lg:grid-cols-2 gap-2">${buildMaternityChecklistSummaryHtml()}</div>
        </div>

        <div class="flex flex-wrap gap-2 pt-1 border-t border-slate-100">
          <button type="button" id="btn-matpkg-all" class="bg-pink-600 hover:bg-pink-700 text-white px-3.5 py-2 rounded-lg text-xs font-bold transition"><i class="fa-solid fa-file-pdf mr-1"></i> Unduh Paket Lengkap</button>
          <button type="button" id="btn-matpkg-form" class="bg-white border border-pink-300 text-pink-800 hover:bg-pink-50 px-3.5 py-2 rounded-lg text-xs font-bold transition"><i class="fa-solid fa-file-lines mr-1"></i> Formulir</button>
          <button type="button" id="btn-matpkg-cert" class="bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-50 px-3.5 py-2 rounded-lg text-xs font-bold transition"><i class="fa-solid fa-file-signature mr-1"></i> Surat Keterangan</button>
          <button type="button" id="btn-matpkg-checklist" class="bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 px-3.5 py-2 rounded-lg text-xs font-bold transition"><i class="fa-solid fa-list-check mr-1"></i> Checklist</button>
        </div>
      </div>
    `,
    footerHtml: `
      <button id="btn-matpkg-close" class="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-100 transition">Tutup</button>
    `,
    onMount: (m) => {
      const empSel = m.querySelector("#mat-emp");
      const inMulai = m.querySelector("#mat-mulai");
      const inSelesai = m.querySelector("#mat-selesai");
      const inHpl = m.querySelector("#mat-hpl");
      const inSuami = m.querySelector("#mat-suami");
      const inCatatan = m.querySelector("#mat-catatan");

      const syncEnd = () => {
        if (!inMulai.value) return;
        inSelesai.value = maternityEndDate(inMulai.value, MATERNITY_POLICY.baseMonths);
      };
      inMulai.onchange = syncEnd;

      const collect = () => {
        const emp = allKaryawan.find(item => String(item.id || item.nik || item.nama_karyawan) === String(empSel.value));
        if (!emp) {
          toast("Pilih karyawan terlebih dahulu", "warning");
          return null;
        }
        return {
          namaKaryawan: emp.nama_karyawan,
          nik: emp.nik || emp.nik_karyawan || "-",
          jabatan: emp.jabatan || "-",
          divisi: emp.divisi || "-",
          cabang: emp.cabang || "-",
          noHp: emp.no_hp_aktif || emp.no_hp || "-",
          alamat: emp.alamat || emp.alamat_domisili || "-",
          tglMulai: inMulai.value,
          tglSelesai: inSelesai.value,
          hpl: inHpl.value,
          namaSuami: inSuami.value,
          catatan: inCatatan.value,
          namaHrd: session?.nama || session?.username || "",
          tglPengajuan: new Date().toISOString().slice(0, 10)
        };
      };

      const download = async (kind) => {
        const data = collect();
        if (!data) return;
        const safeName = String(data.namaKaryawan || "Karyawan").replace(/[^a-zA-Z0-9_-]/g, "_");
        try {
          if (kind === "form") {
            await downloadHtmlAsPdf(buildMaternityLeaveFormHtml(data), `Formulir_Cuti_Melahirkan_${safeName}.pdf`);
          } else if (kind === "cert") {
            await downloadHtmlAsPdf(buildMaternityCertificateHtml(data), `Surat_Keterangan_Cuti_Melahirkan_${safeName}.pdf`);
          } else if (kind === "checklist") {
            await downloadHtmlAsPdf(buildMaternityChecklistHtml(data), `Checklist_Dokumen_Cuti_Melahirkan_${safeName}.pdf`);
          } else {
            await downloadHtmlAsPdf(buildMaternityDocumentPackageHtml(data), `Paket_Cuti_Melahirkan_${safeName}.pdf`);
          }
          toast("Dokumen cuti melahirkan berhasil diunduh", "success");
        } catch (err) {
          console.error("Gagal membuat paket cuti melahirkan:", err);
          toast("Gagal membuat dokumen: " + err.message, "error");
        }
      };

      m.querySelector("#btn-matpkg-form").onclick = () => download("form");
      m.querySelector("#btn-matpkg-cert").onclick = () => download("cert");
      m.querySelector("#btn-matpkg-checklist").onclick = () => download("checklist");
      m.querySelector("#btn-matpkg-all").onclick = () => download("package");
      m.querySelector("#btn-matpkg-close").onclick = closeModal;
    }
  });
 });

 container.querySelector("#btn-setting-cuti")?.addEventListener("click", () => {
 openModal({
 title: "Pengaturan Jenis Cuti",
 size: "lg",
 bodyHtml: `
 <div class="mb-4 bg-slate-50 p-3 rounded-lg border border-slate-200">
 <p class="text-xs text-slate-600">Tambah atau ubah jenis cuti yang tersedia di formulir pengajuan. Nilai <strong>Multiplier</strong> adalah pengali default pemotongan per hari untuk jenis cuti ini (Contoh: Setengah Hari = 0.5, Izin Bebas = 0). Saat input cuti, HRD kini dapat memilih durasi <strong>Hari Penuh</strong> atau <strong>Setengah Hari</strong> tanpa perlu membuat jenis cuti baru. Kolom <strong>Cetak Form</strong>: pilih <b>Tidak</b> jika jenis cuti ini tidak perlu menerbitkan / mencetak Form Cuti saat dicatat.</p>
 </div>
 <div class="border border-slate-200 rounded-lg overflow-hidden">
 <table class="w-full text-xs text-left" id="table-cfg-cuti">
 <thead class="bg-slate-100 text-slate-600 border-b border-slate-200">
 <tr><th class="p-2 w-16">Kode</th><th class="p-2">Nama Jenis Cuti</th><th class="p-2">Target Saldo</th><th class="p-2 w-20 text-center">Multiplier</th><th class="p-2 w-24 text-center">Cetak Form</th><th class="p-2 w-12 text-center">Del</th></tr>
 </thead>
 <tbody class="divide-y divide-slate-100 bg-white">
 <!-- Dirender via JS -->
 </tbody>
 </table>
 <div class="bg-slate-50 p-2 text-center border-t border-slate-200">
 <button type="button" id="btn-add-cfg-cuti" class="text-xs font-bold text-maroon-700 hover:underline">+ Tambah Jenis Cuti Baru</button>
 </div>
 </div>
 `,
 footerHtml: `
 <button id="btn-cfg-batal" class="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-100 transition">Batal</button>
 <button id="btn-cfg-simpan" class="bg-slate-800 hover:bg-slate-900 text-white px-5 py-2 rounded-lg text-sm font-bold shadow transition">Simpan Konfigurasi</button>
 `,
 onMount: (m) => {
 const tbody = m.querySelector("#table-cfg-cuti tbody");
 
 function renderCfgTable() {
 tbody.innerHTML = leaveConfig.map((c, i) => {
 const cetakAktif = c.cetak_form === false ? false : (c.cetak_form === true ? true : !isDoctorCertifiedSickLeave(c));
 return `
 <tr>
 <td class="p-1.5"><input type="text" class="cfg-id w-full border rounded px-1.5 py-1 outline-none uppercase font-bold" value="${c.id}"></td>
 <td class="p-1.5"><input type="text" class="cfg-name w-full border rounded px-1.5 py-1 outline-none" value="${c.name}"></td>
 <td class="p-1.5">
 <select class="cfg-potong w-full border rounded px-1.5 py-1 outline-none bg-white">
 <option value="Tahunan" ${c.potong === 'Tahunan'?'selected':''}>Tahunan</option>
 <option value="Khusus" ${c.potong === 'Khusus'?'selected':''}>Khusus</option>
 <option value="Akumulasi" ${c.potong === 'Akumulasi'?'selected':''}>Akumulasi</option>
 <option value="Potong Gaji" ${c.potong === 'Potong Gaji'?'selected':''}>Potong Gaji</option>
 <option value="Tidak Dipotong" ${c.potong === 'Tidak Dipotong'?'selected':''}>Tidak Dipotong (0)</option>
 </select>
 </td>
 <td class="p-1.5"><input type="number" step="0.5" class="cfg-count w-full border rounded px-1.5 py-1 outline-none text-center" value="${c.count}"></td>
 <td class="p-1.5 text-center">
 <select class="cfg-cetak w-full border rounded px-1.5 py-1 outline-none bg-white text-center">
 <option value="1" ${cetakAktif ? 'selected':''}>Ya</option>
 <option value="0" ${cetakAktif ? '' : 'selected'}>Tidak</option>
 </select>
 </td>
 <td class="p-1.5 text-center"><button type="button" data-cfg-del="${i}" class="text-red-500 hover:text-red-700 font-bold">&times;</button></td>
 </tr>
 `;
 }).join("");

 tbody.querySelectorAll("[data-cfg-del]").forEach(btn => {
 btn.onclick = () => { leaveConfig.splice(btn.dataset.cfgDel, 1); renderCfgTable(); };
 });
 }
 renderCfgTable();

 m.querySelector("#btn-add-cfg-cuti").onclick = () => {
 leaveConfig.push({ id: "", name: "", potong: "Tahunan", count: 1, cetak_form: true });
 renderCfgTable();
 };

 m.querySelector("#btn-cfg-batal").onclick = () => { loadData(); closeModal(); };
 
 m.querySelector("#btn-cfg-simpan").onclick = async () => {
 const newCfg = [];
 let isValid = true;
 tbody.querySelectorAll("tr").forEach(tr => {
 const id = tr.querySelector(".cfg-id").value.trim().toUpperCase();
 const name = tr.querySelector(".cfg-name").value.trim();
 if(!id || !name) isValid = false;
 const previous = leaveConfig.find(item => String(item.id || "").trim().toUpperCase() === id)
  || DEFAULT_LEAVE_TYPES.find(item => String(item.id || "").trim().toUpperCase() === id)
  || {};
 newCfg.push({
 ...previous,
 id, name,
 potong: tr.querySelector(".cfg-potong").value,
 count: parseFloat(tr.querySelector(".cfg-count").value) || 0,
 cetak_form: tr.querySelector(".cfg-cetak").value === "1"
 });
 });

 if(!isValid) return toast("Kode dan Nama Cuti tidak boleh kosong!", "warning");

 const btnSave = m.querySelector("#btn-cfg-simpan");
 btnSave.disabled = true; btnSave.textContent = "Menyimpan...";

 try {
 await setDoc(doc(db, COL.APP_SETTINGS, "leave_types"), { types: newCfg }, { merge: true });
 leaveConfig = newCfg;
 toast("Konfigurasi Jenis Cuti berhasil disimpan", "success");
 closeModal();
 } catch(e) {
 toast("Gagal menyimpan: " + e.message, "error");
 btnSave.disabled = false; btnSave.textContent = "Simpan Konfigurasi";
 }
 };
 }
 });
 });

 const renderGlobalCutiPanel = () => {
  const body = container.querySelector("#global-cuti-body");
  if (!body) return;
  const leaveRows = Array.isArray(allCuti) ? allCuti : [];
  const fromInput = container.querySelector("#global-cuti-from");
  const toInput = container.querySelector("#global-cuti-to");
  const branchSelect = container.querySelector("#global-cuti-branch");
  const divisionSelect = container.querySelector("#global-cuti-division");
  const searchInput = container.querySelector("#global-cuti-search");
  const countEl = container.querySelector("#global-cuti-count");
  const escape = value => escapeHtml(value ?? "-");
  const rowDate = value => String(value || "").slice(0, 10);

  if (fromInput && !fromInput.value && filterStartDate?.value) fromInput.value = filterStartDate.value;
  if (toInput && !toInput.value && filterEndDate?.value) toInput.value = filterEndDate.value;

  const branches = [...new Set(leaveRows.map(row => String(row.cabang || row.branch || "TANPA CABANG").trim() || "TANPA CABANG"))].sort((a, b) => a.localeCompare(b, "id", { sensitivity: "base" }));
  const divisions = [...new Set(leaveRows.map(row => String(row.divisi || row.division || row.divisa || "TANPA DIVISI").trim() || "TANPA DIVISI"))].sort((a, b) => a.localeCompare(b, "id", { sensitivity: "base" }));

  if (branchSelect && branchSelect.dataset.signature !== branches.join("|")) {
   const current = branchSelect.value;
   branchSelect.innerHTML = `<option value="">Semua cabang</option>` + branches.map(branch => `<option value="${escape(branch)}">${escape(branch)}</option>`).join("");
   branchSelect.value = current;
   branchSelect.dataset.signature = branches.join("|");
  }
  if (divisionSelect && divisionSelect.dataset.signature !== divisions.join("|")) {
   const current = divisionSelect.value;
   divisionSelect.innerHTML = `<option value="">Semua divisi</option>` + divisions.map(division => `<option value="${escape(division)}">${escape(division)}</option>`).join("");
   divisionSelect.value = current;
   divisionSelect.dataset.signature = divisions.join("|");
  }

  const from = fromInput?.value || "";
  const to = toInput?.value || "";
  const branch = branchSelect?.value || "";
  const division = divisionSelect?.value || "";
  const queryText = String(searchInput?.value || "").trim().toLowerCase();

  const filtered = leaveRows.filter(row => {
   const dateValue = rowDate(row.tanggal_mulai || row.tanggal_cuti || row.tgl_mulai || row.start_date || row.tanggal);
   const rowBranch = String(row.cabang || row.branch || "TANPA CABANG").trim() || "TANPA CABANG";
   const rowDivision = String(row.divisi || row.division || row.divisa || "TANPA DIVISI").trim() || "TANPA DIVISI";
   if (from && dateValue < from) return false;
   if (to && dateValue > to) return false;
   if (branch && rowBranch !== branch) return false;
   if (division && rowDivision !== division) return false;
   const haystack = [row.nama_karyawan, row.nama, row.nik_karyawan, row.nik, row.jenis_cuti, row.type_cuti, rowBranch, rowDivision, dateValue].join(" ").toLowerCase();
   return !queryText || haystack.includes(queryText);
  });

  body.innerHTML = filtered.map(row => `
   <tr class="border-b border-slate-100 text-xs hover:bg-slate-50">
    <td class="px-3 py-2 font-semibold">${escape(row.nama_karyawan || row.nama || "-")}</td>
    <td class="px-3 py-2">${escape(row.nik_karyawan || row.nik || "-")}</td>
    <td class="px-3 py-2">${escape(row.jenis_cuti || row.type_cuti || "-")}</td>
    <td class="px-3 py-2">${escape(rowDate(row.tanggal_mulai || row.tanggal_cuti || row.tgl_mulai || row.start_date || row.tanggal) || "-")}</td>
    <td class="px-3 py-2">${escape(row.cabang || row.branch || "-")}</td>
    <td class="px-3 py-2">${escape(row.divisi || row.division || row.divisa || "-")}</td>
   </tr>`).join("") || `<tr><td colspan="6" class="px-3 py-8 text-center text-xs text-slate-400">Tidak ada data cuti sesuai filter</td></tr>`;

  if (countEl) countEl.textContent = `${filtered.length} data`;
 };

 ["#global-cuti-from", "#global-cuti-to", "#global-cuti-branch", "#global-cuti-division", "#global-cuti-search"].forEach(selector => {
  const element = container.querySelector(selector);
  element?.addEventListener("input", renderGlobalCutiPanel);
  element?.addEventListener("change", renderGlobalCutiPanel);
 });

 loadData();
 return { unmount() {} };
}
