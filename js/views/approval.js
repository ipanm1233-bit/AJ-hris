import { db, COL, collection, query, where, getDocs } from "../firebase-config.js";
import { fsGetAll, fsUpdate, fsAdd, genId, openModal, closeModal, toast, fmtDateTime, escapeHtml, sendEmailNotif, buildStandardEmailHtml, buildPengajuanEmailDetailHtml, getTargetsForRole, createLoginToken, notifyUser, renderPengajuanDetailHtml, printSalesKlaimForm, generateAndSaveCutiDocument, printFormCutiFisik, getCutiDeductionCategory, confirmDialog } from "../utils.js";
import { badge, emptyState, skeletonRows } from "../components.js";
import { filterApprovalTargets } from "../approval-recipients.mjs";
import { getLeaveApprovalOption, getLeaveApprovalStatus, isLeaveRequestRecord, LEAVE_APPROVAL_STATUS } from "../leave-approval.mjs";
import { canManageLeaveApproval, leaveApprovalSelectHtml, openLeaveFollowupModal, saveLeaveApprovalStatus } from "../leave-approval-ui.js";

const CUTI_RULES = {
  "C - Cuti Tahunan": { jenis: "Tahunan", count: 1 },
  "C1/2 - Cuti Setengah Hari": { jenis: "Tahunan", count: 0.5 },
  "C+ - Cuti Khusus": { jenis: "Khusus", count: 1 },
  "S - Sakit dgn Surat Dokter": { jenis: "Tidak Dipotong", count: 0 }, 
  "S- - Sakit tanpa Surat Dokter": { jenis: "Tahunan", count: 1 },
  "CB - Cuti Bersama": { jenis: "Tahunan", count: 1 },
  "CM - Cuti Melahirkan": { jenis: "Tidak Dipotong", count: 0, maternity: true },
  "Cuti Melahirkan": { jenis: "Tidak Dipotong", count: 0, maternity: true },
  "C- - Potong Gaji": { jenis: "Potong Gaji", count: 1 },
  "C-1/2 - Potong Gaji Setengah Hari": { jenis: "Potong Gaji", count: 0.5 },
  "A - Alfa": { jenis: "Tidak Dipotong", count: 0, discipline_impact: true, salary_deduction_review: true },
  "CS - Cuti Sisa": { jenis: "Akumulasi", count: 1 },
  "C+1/2 - Cuti Khusus Setengah Hari": { jenis: "Khusus", count: 0.5 },
  "D - Dinas Luar Kota": { jenis: "Tidak Dipotong", count: 0 },
  "C-BESAR - Cuti Besar": { jenis: "Tidak Dipotong", count: 0 }
};

const BULAN_ID = ["Januari","Februari","Maret","April","Mei","Juni","Juli","Agustus","September","Oktober","November","Desember"];

let allPengajuan = [], karyawanByNama = {};
// Pengiriman otomatis rantai email/notifikasi pengajuan. Aksi Approve/Tolak
// adalah tindakan eksplisit oleh approver, jadi tiap panggilan di rantai ini
// memakai opts `{ manual: true }` yang dipersyaratkan sendEmailNotif & notifyUser.
// Tombol "Kirim Email & Notifikasi" tetap dipertahankan sebagai fallback manual
// bila pengiriman otomatis gagal (mis. SMTP error).
const AUTO_OPERATIONAL_DELIVERY = true;

export async function mount(container, { session }) {
 const listEl = container.querySelector("#approval-list");
 listEl.innerHTML = skeletonRows(3);
 
 const [pengajuanRows, karyawanRows] = await Promise.all([
 fsGetAll(COL.DATA_PENGAJUAN),
 fsGetAll(COL.MASTER_KARYAWAN)
 ]);
 
 allPengajuan = pengajuanRows;
 karyawanByNama = Object.fromEntries(karyawanRows.map(k => [k.nama_karyawan, k]));
 
 let activeTab = "pending";
 const leaveTabBtn = container.querySelector("#approval-tab-leave");
 if (leaveTabBtn && !canManageLeaveApproval(session)) leaveTabBtn.classList.add("hidden");
 renderList(container, session, activeTab);
 
 container.querySelectorAll(".approval-tab-btn").forEach(btn => {
 btn.addEventListener("click", () => {
 activeTab = btn.dataset.tab;
 container.querySelectorAll(".approval-tab-btn").forEach(b => {
 b.classList.toggle("active", b === btn);
 });
 renderList(container, session, activeTab);
 });
 });
 
 return { unmount() {} };
}

function currentStepIndex(row) {
 const steps = row.approval_steps || ["PENDING", "PENDING"];
 return steps.findIndex(s => s === "PENDING");
}

function isEligible(row, session) {
 const idx = currentStepIndex(row);
 if (idx === -1) return false;
 
 const flow = row.approval_flow || ["ATASAN", "HRD"];
 const stepLabel = (flow[idx] || "").trim();
 if (!stepLabel) return false;
 
 const stepUpper = stepLabel.toUpperCase();
 const myRole = (session.role || "").toUpperCase().trim();
 const myNameLower = (session.nama || "").trim().toLowerCase();
 const myPosisi = (session.posisi || session.jabatan || "").toUpperCase().trim();

 if (stepUpper === "ATASAN") {
 const pemohon = karyawanByNama[row.nama_pemohon] || {};
 const atasanInMaster = (pemohon.atasan || pemohon.atasan_langsung || pemohon.nama_atasan || "").trim().toLowerCase();
 const atasanInRow = (row.atasan_langsung || row.penanggung_jawab || "").trim().toLowerCase();

 const isDirectAtasan = (atasanInRow && atasanInRow === myNameLower) || (atasanInMaster && atasanInMaster === myNameLower);
 const isSuperAdmin = myRole === "SUPERADMIN";

 return isDirectAtasan || isSuperAdmin || myRole === "ATASAN";
 }

 if (stepUpper === "GM" || stepUpper === "GENERAL MANAGER") {
 const isGm = myRole === "GM" || myRole === "GENERAL MANAGER" || myPosisi.includes("GM") || myPosisi.includes("GENERAL MANAGER");
 return isGm || myRole === "SUPERADMIN";
 }

 // Role Kepala Cabang (BRANCH MANAGER) hanya boleh memproses pengajuan dari cabangnya sendiri
 const isBranchScopedApprover = myRole === "BRANCH MANAGER" || myRole === "BRANCH_MANAGER" || myRole === "KEPALA_CABANG" || myRole === "KACAB";
 if (isBranchScopedApprover) {
 const myCabang = (session.cabang || "").trim().toLowerCase();
 const pemohonData = karyawanByNama[row.nama_pemohon] || {};
 const rowCabang = String(row.cabang || pemohonData.cabang || "").trim().toLowerCase();
 if (myCabang && rowCabang && rowCabang !== myCabang) return false;
 }

 if (stepUpper === "HRD" || stepUpper === "HR") {
 const isHrd = myRole === "HRD" || myRole === "ADMIN" || myRole === "ADMINISTRATOR" || myRole === "SUPERADMIN";
 return isHrd;
 }

 if (stepUpper === "FINANCE" || stepUpper === "ACCOUNTING") {
 const isFin = myRole === "FINANCE" || myRole === "ACCOUNTING" || myRole === "SUPERADMIN";
 return isFin;
 }

 if (stepUpper === "SPV" || stepUpper === "SUPERVISOR") {
 const isSpv = myRole === "SPV" || myRole === "SUPERVISOR" || myPosisi.includes("SPV") || myPosisi.includes("SUPERVISOR");
 return isSpv || myRole === "SUPERADMIN";
 }

 if (stepUpper === "MANAGER" || stepUpper === "MANAJER" || stepUpper === "BRANCH MANAGER" || stepUpper === "BRANCH_MANAGER" || stepUpper === "KEPALA_CABANG" || stepUpper === "KACAB") {
 const isMgr = myRole === "MANAGER" || myRole === "MANAJER" || myRole === "BRANCH MANAGER" || myRole === "BRANCH_MANAGER" || myRole === "KEPALA_CABANG" || myRole === "KACAB" || myPosisi.includes("MANAGER") || myPosisi.includes("MANAJER") || myPosisi.includes("KEPALA CABANG");
 return isMgr || myRole === "SUPERADMIN";
 }

 return stepUpper === myRole || myRole === "SUPERADMIN" || myPosisi.includes(stepUpper) || myNameLower === stepLabel.toLowerCase();
}

function renderList(container, session, tab) {
 const listEl = container.querySelector("#approval-list");
 let rows;
 
 if (tab === "pending") {
 rows = allPengajuan.filter(r => {
 const st = (r.status_final || r.status || "MENUNGGU").toUpperCase();
 const isPendingStatus = st === "MENUNGGU" || st === "PENDING" || st.includes("MENUNGGU");
 return isPendingStatus && isEligible(r, session);
 });
 } else if (tab === "leave") {
 rows = allPengajuan.filter(r => isLeaveRequestRecord(r));
 } else {
 rows = allPengajuan.filter(r => (r.catatan_penolakan || []).some(c => String(c).includes(session.nama)) || (r.approved_by && r.approved_by === session.nama));
 }
 
 rows.sort((a, b) => new Date(b.tgl) - new Date(a.tgl));
 
 if (!rows.length) {
 const emptyMessage = tab === "pending"
  ? "Tidak ada pengajuan menunggu persetujuan Anda"
  : tab === "leave"
   ? "Belum ada pengajuan cuti"
   : "Belum ada riwayat proses persetujuan";
 listEl.innerHTML = emptyState(emptyMessage, "Semua sudah beres!");
 return;
 }
 
 listEl.innerHTML = rows.map(r => {
 const idx = currentStepIndex(r);
 const tone = r.status_final?.includes("APPROVED") ? "green" : r.status_final?.includes("REJECT") ? "red" : "amber";
 
 const stepsHtml = (r.approval_flow || []).map((step, i) => {
 const st = (r.approval_steps || [])[i];
 const cls = st === "APPROVE" ? "bg-emerald-100 text-emerald-700" : st === "REJECT" ? "bg-red-100 text-red-700" : i === idx ? "bg-amber-100 text-amber-700 ring-2 ring-amber-300" : "bg-slate-100 text-slate-400";
 return "<span class=\"px-2.5 py-1 rounded-full text-xs font-medium " + cls + "\">" + (i + 1) + ". " + escapeHtml(step) + "</span>";
 }).join('<span class="text-slate-300"> </span>');
 
 const isPotongGaji = r.is_potong_gaji || r.potong_gaji || (r.detail && (r.detail.is_potong_gaji || r.detail.potong_gaji)) || (r.kategori_cuti || "").includes("Potong Gaji");
    const potongHari = r.potong_gaji_hari || (r.detail && r.detail.potong_gaji_hari) || r.jumlah_hari || 1;

    const roleUpper = String(session.role || "").toUpperCase();
    const canSendManual = isEligible(r, session) || ["HRD", "ADMIN", "ADMINISTRATOR", "SUPERADMIN"].includes(roleUpper);
    const canManageLeave = canManageLeaveApproval(session) && isLeaveRequestRecord(r);
    const leaveApprovalOption = getLeaveApprovalOption(getLeaveApprovalStatus(r));
    const leaveControlHtml = canManageLeave ? `
      <div class="mt-3 flex flex-col sm:flex-row sm:items-center gap-2 rounded-xl border border-maroon-100 bg-maroon-50/40 px-3 py-2">
        <span class="text-[11px] font-bold text-maroon-800 shrink-0">Status Approval HRD</span>
        ${leaveApprovalSelectHtml(r, { className: "px-2.5 py-1.5 text-xs rounded-lg border border-maroon-200 bg-white text-slate-700 focus:border-maroon-400 outline-none transition" })}
        <span class="text-[10px] font-semibold ${leaveApprovalOption?.tone === "green" ? "text-emerald-600" : leaveApprovalOption?.tone === "red" ? "text-rose-600" : "text-amber-600"}">${escapeHtml(leaveApprovalOption?.shortLabel || "Belum Diverifikasi")}</span>
        <button data-leave-followup="${r.id}" class="sm:ml-auto px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 transition">Follow-up WA</button>
      </div>` : "";

    return `
    <div class="bg-white rounded-2xl border border-slate-100 shadow-sm p-5 ${isPotongGaji ? "ring-2 ring-rose-300 bg-rose-50/20" : ""}">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div class="flex items-center gap-2 flex-wrap">
            <p class="font-semibold text-slate-800">${escapeHtml(r.nama_form)}</p>
            ${isPotongGaji ? `<span class="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-300"><i class='fa-solid fa-triangle-exclamation' aria-hidden='true'></i> POTONG GAJI (${potongHari} HARI)</span>` : ""}
          </div>
 <p class="text-sm text-slate-500 mt-0.5">Diajukan oleh <span class="font-medium text-slate-700">${escapeHtml(r.nama_pemohon)}</span> • ${fmtDateTime(r.tgl)}</p>
 </div>
 ${badge(r.status_final, tone)}
 </div>
 <div class="flex items-center gap-2 mt-4 flex-wrap">
 ${stepsHtml}
 </div>
 ${leaveControlHtml}
 <div class="mt-4 flex items-center justify-between">
 <div class="flex items-center gap-3 flex-wrap">
   <button data-detail="${r.id}" class="text-xs text-maroon-700 font-medium hover:underline">Lihat Detail Pengajuan</button>
   ${canSendManual ? `<button data-manual-notify="${r.id}" class="px-3 py-1.5 text-xs font-semibold rounded-lg border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 transition">Kirim Email &amp; Notifikasi</button>` : ""}
 </div>
 ${tab === "pending" ? `
 <div class="flex gap-2">
 <button data-reject="${r.id}" class="px-3 py-1.5 text-xs font-medium rounded-lg border border-red-200 text-red-700 hover:bg-red-50 transition">Tolak</button>
 <button data-approve="${r.id}" class="px-3 py-1.5 text-xs font-medium rounded-lg bg-maroon-700 text-white hover:bg-maroon-800 transition">Setujui</button>
 </div>` : ""}
 </div>
 </div>`;
 }).join("");
 
 listEl.querySelectorAll("[data-detail]").forEach(btn => btn.addEventListener("click", () => showDetail(rows.find(r => r.id === btn.dataset.detail), session)));
 listEl.querySelectorAll("[data-approve]").forEach(btn => btn.addEventListener("click", () => actionModal(rows.find(r => r.id === btn.dataset.approve), "APPROVE", session, container, tab)));
 listEl.querySelectorAll("[data-reject]").forEach(btn => btn.addEventListener("click", () => actionModal(rows.find(r => r.id === btn.dataset.reject), "REJECT", session, container, tab)));
 listEl.querySelectorAll("[data-manual-notify]").forEach(btn => btn.addEventListener("click", () => {
   const row = rows.find(r => r.id === btn.dataset.manualNotify);
   if (row) sendManualApprovalNotification(row, session, btn);
 }));
 listEl.querySelectorAll("[data-leave-approval-status]").forEach(select => {
   select.addEventListener("change", () => {
     const row = rows.find(r => r.id === select.dataset.leaveApprovalStatus);
     if (row) handleLeaveStatusChange(row, select, session, container, tab);
   });
 });
 listEl.querySelectorAll("[data-leave-followup]").forEach(btn => {
   btn.addEventListener("click", () => {
     const row = rows.find(r => r.id === btn.dataset.leaveFollowup);
     if (row) {
       openLeaveFollowupModal({
         record: row,
         session,
         onUpdated: (updated) => {
           Object.assign(row, updated);
           renderList(container, session, tab);
         }
       });
     }
   });
 });

 // Auto-open modal jika URL Hash mengandung id tertentu (mis. dari Klik Notifikasi)
 const idMatch = window.location.hash.match(/id=([a-zA-Z0-9_-]+)/);
 if (idMatch && idMatch[1]) {
 const targetRow = rows.find(x => x.id === idMatch[1]);
 if (targetRow) {
 setTimeout(() => showDetail(targetRow, session), 200);
 }
 }
}

async function sendManualApprovalNotification(row, session, button) {
 const status = String(row.status_final || row.status || "MENUNGGU").toUpperCase();
 const idx = currentStepIndex(row);
 const isPending = status === "MENUNGGU" || status === "PENDING" || status.includes("MENUNGGU");
 const targetRole = isPending && idx >= 0 ? (row.approval_flow || [])[idx] : "PEMOHON";
 const targetLabel = targetRole === "PEMOHON" ? row.nama_pemohon : targetRole;

 const confirmed = await confirmDialog(
   `Kirim email dan notifikasi untuk ${row.nama_form} kepada ${targetLabel}?`,
   { title: "Konfirmasi Pengiriman Manual", danger: false }
 );
 if (!confirmed) return;

 const originalText = button.textContent;
 button.disabled = true;
 button.textContent = "Mengirim...";

 try {
   let targets = await getTargetsForRole(targetRole || "PEMOHON", row.nama_pemohon);
   targets = (targets || []).filter((target, index, all) => {
     const key = String(target.username || target.email || target.nama || "").toLowerCase();
     return key && all.findIndex(other => String(other.username || other.email || other.nama || "").toLowerCase() === key) === index;
   });
   if (!targets.length) throw new Error(`Penerima ${targetLabel} tidak ditemukan di data pengguna.`);

   const finalApproved = status.includes("APPROVED FINAL");
   const rejected = status.includes("REJECT");
   const title = rejected
     ? `[DITOLAK] ${row.nama_form}`
     : finalApproved
       ? `[DISETUJUI FINAL] ${row.nama_form}`
       : `Menunggu Persetujuan Anda: ${row.nama_form}`;
   const message = rejected
     ? `Pengajuan ${row.nama_form} (${row.id}) dari ${row.nama_pemohon} telah ditolak. Silakan buka HRIS untuk melihat catatan.`
     : finalApproved
       ? `Pengajuan ${row.nama_form} (${row.id}) dari ${row.nama_pemohon} telah disetujui final.`
       : `Pengajuan ${row.nama_form} (${row.id}) dari ${row.nama_pemohon} menunggu persetujuan Anda sebagai ${targetRole}.`;
   const link = isPending ? `#approval?id=${row.id}` : `#riwayat?id=${row.id}`;

   let sent = 0;
   for (const target of targets) {
     const recipient = target.username || target.email || target.nama;
     const ok = await notifyUser(recipient, title, message, link, { manual: true });
     if (ok) sent++;
   }
   if (!sent) throw new Error("Tidak ada email/notifikasi yang berhasil dikirim.");

   const sentAt = new Date().toISOString();
   await fsUpdate(COL.DATA_PENGAJUAN, row.id, {
     notification_status: "TERKIRIM_MANUAL",
     manual_notification_at: sentAt,
     manual_notification_by: session.nama || session.username || "HRD",
     manual_notification_target: targetLabel
   });
   Object.assign(row, { notification_status: "TERKIRIM_MANUAL", manual_notification_at: sentAt });
   toast(`Email & notifikasi berhasil dikirim ke ${sent} penerima.`, "success");
 } catch (error) {
   console.error("Pengiriman manual gagal:", error);
   toast("Gagal mengirim: " + error.message, "error");
 } finally {
   button.disabled = false;
   button.textContent = originalText;
 }
}

async function handleLeaveStatusChange(row, select, session, container, tab) {
 const previous = getLeaveApprovalStatus(row);
 const next = select.value;
 select.disabled = true;
 try {
  await saveLeaveApprovalStatus({
   record: row,
   status: next,
   session,
   onUpdated: (updated) => Object.assign(row, updated)
  });
  toast("Status approval cuti berhasil diperbarui.", "success");
  renderList(container, session, tab);
 } catch (error) {
  console.error("Gagal memperbarui status approval cuti:", error);
  select.value = previous;
  select.disabled = false;
  toast("Gagal memperbarui status: " + error.message, "error");
 }
}

function showDetail(row, session) {
 const detail = row.detail || {};
 const isHrd = session.role === "HRD";
 const isKlaimBensin = row.form_id === "F-KLAIM-BENSIN" || (row.nama_form || "").toLowerCase().includes("bensin");
 const isPending = row.status_final === "MENUNGGU";
 const canEdit = isHrd && isKlaimBensin && isPending;
 
 let body = "";
 if (!canEdit) {
 body = renderPengajuanDetailHtml(row, session);
 } else {
 const renderValue = (key, val) => {
 if (key === "rincian_tabel") {
 let tableHtml = `<div class="overflow-x-auto mt-2 border border-slate-200 rounded-lg">
 <table class="w-full text-xs text-left whitespace-nowrap" id="edit-klaim-table">
 <thead class="bg-slate-50 border-b border-slate-200">
 <tr>
 <th class="p-2 font-medium text-slate-500">Tanggal</th>
 <th class="p-2 font-medium text-slate-500">KM Awal</th>
 <th class="p-2 font-medium text-slate-500">KM Akhir</th>
 <th class="p-2 font-medium text-slate-500">Parkir (Rp)</th>
 <th class="p-2 font-medium text-slate-500">Denda (Rp)</th>
 <th class="p-2 font-medium text-slate-500">Total Petrol (Rp)</th>
 <th class="p-2 font-medium text-amber-600 bg-amber-50">Catatan Revisi HRD</th>
 </tr>
 </thead>
 <tbody class="divide-y divide-slate-100">`;
 
 val.forEach((item, index) => {
 tableHtml += `
 <tr data-index="${index}">
 <td class="p-2"><input type="date" class="klaim-input border border-slate-200 rounded p-1.5 w-full outline-none focus:border-maroon-400" data-field="tanggal" value="${item.tanggal}"></td>
 <td class="p-2"><input type="number" class="klaim-input border border-slate-200 rounded p-1.5 w-20 outline-none focus:border-maroon-400" data-field="km_awal" value="${item.km_awal}"></td>
 <td class="p-2"><input type="number" class="klaim-input border border-slate-200 rounded p-1.5 w-20 outline-none focus:border-maroon-400" data-field="km_akhir" value="${item.km_akhir}"></td>
 <td class="p-2"><input type="number" class="klaim-input border border-slate-200 rounded p-1.5 w-20 outline-none focus:border-maroon-400" data-field="parkir" value="${item.parkir}"></td>
 <td class="p-2"><input type="number" class="klaim-input border border-slate-200 rounded p-1.5 w-20 outline-none focus:border-maroon-400" data-field="denda" value="${item.denda}"></td>
 <td class="p-2 text-right"><span class="klaim-row-total font-semibold text-slate-700">${item.total_baris.toLocaleString('id-ID')}</span></td>
 <td class="p-2 bg-amber-50/30"><input type="text" class="klaim-input border border-amber-200 rounded p-1.5 w-32 outline-none focus:border-amber-400 bg-white" data-field="catatan_hrd" value="${item.catatan_hrd || ''}" placeholder="Cth: KM Akhir direvisi"></td>
 </tr>
 `;
 });
 tableHtml += `</tbody></table></div>`;
 return tableHtml;
 }
 if (typeof val === 'number' && (key.includes('total') || key.includes('biaya') || key.includes('harga') || key.includes('kasbon'))) {
 return `<span class="text-slate-800 font-medium text-right font-mono text-sm" ${key==='total_klaim' ? 'id="edit-klaim-grandtotal"' : ''}>Rp ${val.toLocaleString('id-ID')}</span>`;
 }
 return `<span class="text-slate-800 font-medium text-right">${escapeHtml(String(val))}</span>`;
 };

 body = `
 <div class="space-y-4">
 ${Object.entries(detail).map(([k, v]) => {
 if (Array.isArray(v) && v.length > 0 && typeof v[0] === 'object') {
 return `<div class="text-sm border-b border-slate-50 pb-3"><span class="text-slate-500 capitalize block mb-1 font-medium">${escapeHtml(k.replace(/_/g, " "))}</span>${renderValue(k, v)}</div>`;
 }
 return `<div class="flex justify-between items-center gap-4 text-sm border-b border-slate-50 pb-2"><span class="text-slate-500 capitalize">${escapeHtml(k.replace(/_/g, " "))}</span>${renderValue(k, v)}</div>`;
 }).join("")}
 </div>`;
 }
 
 let footerHtml = `<button id="detail-close" class="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-100 transition">Tutup</button>`;
 if (isKlaimBensin) {
 footerHtml = `<button id="detail-print-klaim" class="px-4 py-2 rounded-lg text-sm font-bold text-white bg-emerald-700 hover:bg-emerald-800 transition shadow-sm mr-auto flex items-center gap-1.5">Cetak / Download Form Klaim</button>` + footerHtml;
 }
 if (canEdit) {
 footerHtml += `<button id="detail-save" class="px-4 py-2 rounded-lg text-sm font-medium text-white bg-amber-600 hover:bg-amber-700 transition shadow-md">Simpan Revisi HRD</button>`;
 }

 openModal({ 
 title: `Detail Pengajuan • ${escapeHtml(row.nama_form || "Pengajuan")}`, 
 bodyHtml: body, 
 size: canEdit || isKlaimBensin ? "xl" : "lg", 
 footerHtml: footerHtml,
 onMount: (m) => {
 m.querySelector("#detail-close").onclick = closeModal;
 const printBtn = m.querySelector("#detail-print-klaim");
 if (printBtn) {
 printBtn.onclick = () => printSalesKlaimForm(row);
 }
 if (canEdit) {
 const table = m.querySelector("#edit-klaim-table");
 const grandTotalEl = m.querySelector("#edit-klaim-grandtotal");
 const HARGA_BENSIN = 10000;
 const RASIO_KM = 25;

 function calc() {
 let grandTotal = 0;
 table.querySelectorAll("tbody tr").forEach(tr => {
 const getValue = (f) => parseFloat(tr.querySelector(`[data-field="${f}"]`).value) || 0;
 const kmAwal = Math.max(0, getValue("km_awal"));
 const kmAkhir = Math.max(0, getValue("km_akhir"));
 const parkir = Math.max(0, getValue("parkir"));
 const denda = Math.max(0, getValue("denda"));
 let trip = kmAkhir - kmAwal;
 if (trip < 0) trip = 0;
 
 // PERBAIKAN: Denda dikurangi (-)
 const rowTotal = (trip * (HARGA_BENSIN/RASIO_KM)) + parkir - denda;
 
 tr.querySelector(".klaim-row-total").textContent = Math.round(rowTotal).toLocaleString("id-ID");
 grandTotal += rowTotal;
 });
 if (grandTotalEl) grandTotalEl.textContent = `Rp ${Math.round(grandTotal).toLocaleString("id-ID")}`;
 }
 
 table.querySelectorAll(".klaim-input").forEach(input => input.addEventListener("input", calc));

 m.querySelector("#detail-save").onclick = async () => {
 const detailKlaim = [];
 let totalKlaim = 0;
 
 table.querySelectorAll("tbody tr").forEach(tr => {
 const getValue = (f) => parseFloat(tr.querySelector(`[data-field="${f}"]`).value) || 0;
 const tgl = tr.querySelector(`[data-field="tanggal"]`).value;
 const catatan = tr.querySelector(`[data-field="catatan_hrd"]`).value;
 const kmAwal = Math.max(0, getValue("km_awal"));
 const kmAkhir = Math.max(0, getValue("km_akhir"));
 const parkir = Math.max(0, getValue("parkir"));
 const denda = Math.max(0, getValue("denda"));
 let trip = kmAkhir - kmAwal;
 if (trip < 0) trip = 0;
 
 // PERBAIKAN: Denda dikurangi (-)
 const rowTotal = Math.round((trip * (HARGA_BENSIN/RASIO_KM)) + parkir - denda);

 detailKlaim.push({
 tanggal: tgl, km_awal: kmAwal, km_akhir: kmAkhir,
 parkir: parkir, denda: denda, total_baris: rowTotal, catatan_hrd: catatan 
 });
 totalKlaim += rowTotal;
 });

 const newDetail = { ...row.detail, total_klaim: totalKlaim, rincian_tabel: detailKlaim };
 const btnSave = m.querySelector("#detail-save");
 btnSave.disabled = true; btnSave.textContent = "Menyimpan Revisi...";

 try {
 await fsUpdate(COL.DATA_PENGAJUAN, row.id, { detail: newDetail });
 row.detail = newDetail; 
 toast("Data revisi klaim berhasil disimpan", "success");
 closeModal();
 } catch(e) {
 toast("Gagal menyimpan revisi: " + e.message, "error");
 btnSave.disabled = false; btnSave.textContent = "Simpan Revisi HRD";
 }
 };
 }
 }
 });
}

function actionModal(row, action, session, container, tab) {
 const isApprove = action === "APPROVE";
 const role = (session.role || "").toUpperCase();
 const canRecommendBudget = isApprove && (role === "FINANCE" || role === "ACCOUNTING" || role === "SUPERADMIN");
 const budgetField = canRecommendBudget ? `<label class="block mt-3 text-sm text-slate-600">Rekomendasi budget Finance (Rp)<input id="action-budget-rec" type="number" min="0" step="1" placeholder="Nominal setuju" class="w-full mt-1 px-3 py-2 text-sm rounded-lg border border-slate-200 focus:border-maroon-400 outline-none transition"></label>` : "";
 openModal({
 title: isApprove ? "Setujui Pengajuan" : "Tolak Pengajuan",
 bodyHtml: `
 <p class="text-sm text-slate-600 mb-3">Anda akan <b>${isApprove ? "menyetujui" : "menolak"}</b> pengajuan <b>${escapeHtml(row.nama_form)}</b> dari <b>${escapeHtml(row.nama_pemohon)}</b>.</p>
 <textarea id="action-note" rows="3" placeholder="Catatan (opsional)" class="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 focus:border-maroon-400 outline-none transition"></textarea>
 ${budgetField}`,
 footerHtml: `
 <button id="action-cancel" class="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-100 transition">Batal</button>
 <button id="action-confirm" class="px-4 py-2 rounded-lg text-sm font-medium text-white ${isApprove ? "bg-maroon-700 hover:bg-maroon-800" : "bg-red-700 hover:bg-red-800"} transition">${isApprove ? "Ya, Setujui" : "Ya, Tolak"}</button>`,
 onMount: (m) => {
   m.querySelector("#action-cancel").onclick = closeModal;
   m.querySelector("#action-confirm").onclick = async () => {
     const note = m.querySelector("#action-note").value.trim() || "ok";
     const budget = canRecommendBudget ? Number(m.querySelector("#action-budget-rec")?.value || "") : NaN;
     await processAction(row, action, note, session, Number.isFinite(budget) ? budget : null);
     closeModal();
     renderList(container, session, tab);
   };
 }
 });
}

async function processAction(row, action, note, session, recommendedBudget = null) {
 const idx = currentStepIndex(row);
 const steps = [...(row.approval_steps || [])];
 steps[idx] = action;
 
 let statusFinal = row.status_final;
 if (action === "REJECT") {
 statusFinal = "REJECTED";
 } else if (idx === steps.length - 1) {
 statusFinal = "APPROVED FINAL";
 } else {
 statusFinal = "MENUNGGU";
 }
 
 const catatan = [...(row.catatan_penolakan || []), `[${session.nama} - ${action}]: ${note}`];

 const recommendedBudgetValue = Number.isFinite(recommendedBudget)
 ? recommendedBudget
 : Number.isFinite(Number(recommendedBudget))
 ? Number(recommendedBudget)
 : null;
 if (Number.isFinite(recommendedBudgetValue)) {
   catatan.push(`[REKOMENDASI FINANCE]: Rp ${recommendedBudgetValue.toLocaleString("id-ID")}`);
 }

 // Jika pengajuan ini butuh Laporan Pertanggungjawaban (LPJ) dan baru saja mencapai
 // status APPROVED FINAL, hitung batas waktu pengumpulan LPJ-nya sekarang.
 const updatePayload = {
   approval_steps: steps,
   status_final: statusFinal,
   catatan_penolakan: catatan,
   notification_status: AUTO_OPERATIONAL_DELIVERY ? "TERKIRIM_OTOMATIS" : "MENUNGGU_PENGIRIMAN_MANUAL",
   recommended_budget: Number.isFinite(recommendedBudgetValue) ? recommendedBudgetValue : null
 };

 // Setiap aksi HRD pada pengajuan cuti juga mencatat status approval yang
 // dipakai sebagai penentu boleh/tidaknya pengajuan masuk rekap email.
 const actingRole = String(session.role || "").toUpperCase().trim();
 const stepLabel = String((row.approval_flow || [])[idx] || "").toUpperCase().trim();
 const actingAsHrd = ["HRD", "HR", "SUPERADMIN"].includes(actingRole) || ["HRD", "HR"].includes(stepLabel);
 if (isLeaveRequestRecord(row) && actingAsHrd) {
   const hrdStatus = action === "REJECT"
     ? LEAVE_APPROVAL_STATUS.REJECTED
     : statusFinal === "APPROVED FINAL"
       ? LEAVE_APPROVAL_STATUS.APPROVED
       : LEAVE_APPROVAL_STATUS.PENDING_HRD;
   const hrdOption = getLeaveApprovalOption(hrdStatus);
   updatePayload.hrd_status = hrdStatus;
   updatePayload.hrd_status_label = hrdOption?.label || hrdStatus;
   updatePayload.hrd_status_short_label = hrdOption?.shortLabel || hrdStatus;
   updatePayload.hrd_status_note = note || null;
   updatePayload.hrd_status_updated_at = new Date().toISOString();
   updatePayload.hrd_status_updated_by = session.nama || session.username || "HRD";
 }
 if (statusFinal === "APPROVED FINAL" && row.requires_lpj && row.lpj_status === "BELUM" && !row.lpj_due_date) {
 const due = new Date();
 due.setDate(due.getDate() + (parseInt(row.lpj_deadline_days) || 7));
 updatePayload.lpj_due_date = due.toISOString();
 row.lpj_due_date = updatePayload.lpj_due_date;
 }

 try {
 await fsUpdate(COL.DATA_PENGAJUAN, row.id, updatePayload);
 Object.assign(row, updatePayload);
 toast(action === "APPROVE" ? "Pengajuan disetujui" : "Pengajuan ditolak", action === "APPROVE" ? "success" : "warning");
 
 const isCuti = (row.form_id === "F-ISO-CUTI" || (row.nama_form || "").toLowerCase().includes("cuti"));
 const isIzin = row.form_id === "F-ISO-IZIN" || row.tipe_form === "FORM_IZIN" || row.kategori === "IZIN";
 
 if (statusFinal === "APPROVED FINAL" && isCuti) {
 let jenisVal = row.detail.jenis_cuti || row.detail.jenis || Object.values(row.detail).find(v => typeof v === 'string' && v.includes("Cuti"));
 let rule = CUTI_RULES[jenisVal];
 
 if (rule) {
 let multiplier = 1;
 if (row.detail.jumlah_hari) {
 multiplier = parseFloat(row.detail.jumlah_hari);
 } else if (row.detail.tanggal_mulai && row.detail.tanggal_akhir) {
 const t1 = new Date(row.detail.tanggal_mulai);
 const t2 = new Date(row.detail.tanggal_akhir);
 const diff = Math.round((t2 - t1) / 86400000) + 1;
 if (diff > 0) multiplier = diff;
 }
 const totalDeduction = rule.count * multiplier;
 const isMaternityLeave = rule.maternity === true || (/melahirkan/i.test(jenisVal) && !/istri/i.test(jenisVal));
 const isHalfDayLeave = Boolean(
  row.isHalfDay || row.is_half_day ||
  row.detail?.isHalfDay || row.detail?.is_half_day ||
  Number(row.detail?.jumlah_hari ?? row.detail?.count) === 0.5 ||
  totalDeduction === 0.5
 );
 
 const isPotongGaji = row.is_potong_gaji || row.potong_gaji || (row.detail && (row.detail.is_potong_gaji || row.detail.potong_gaji)) || (row.kategori_cuti || "").includes("Potong Gaji");
      const potongGajiHari = row.potong_gaji_hari || (row.detail && row.detail.potong_gaji_hari) || multiplier;

      const cutiDocId = `CUTI_${row.no_referensi || row.id}`;
      const tMulai = row.detail.tanggal_mulai || row.tgl;
      const tAkhir = row.detail.tanggal_akhir || tMulai;
      await fsAdd(COL.MASTER_CUTI, {
        id: cutiDocId,
        no_referensi: row.no_referensi || row.id,
        tanggal: tMulai,
        tanggal_selesai: tAkhir,
        nama_karyawan: row.nama_pemohon,
        cabang: row.detail.cabang || "-", 
        type_cuti: jenisVal,
        potong_jatah: isPotongGaji ? "Potong Gaji" : (rule ? rule.jenis : getCutiDeductionCategory({ type_cuti: jenisVal }).category),
        isHalfDay: isHalfDayLeave,
        is_half_day: isHalfDayLeave,
        tipe_hari: isHalfDayLeave ? "Setengah Hari" : "Hari Penuh",
        is_potong_gaji: isPotongGaji,
        potong_gaji_hari: isPotongGaji ? potongGajiHari : 0,
        payroll_consent: Boolean(row.payroll_consent || row.detail?.payroll_consent),
        payroll_consent_at: row.payroll_consent_at || row.detail?.payroll_consent_at || null,
        is_alfa: Boolean(rule.discipline_impact || row.is_alfa || row.detail?.is_alfa),
        alpha_days: rule.discipline_impact ? multiplier : 0,
        discipline_impact: Boolean(rule.discipline_impact || row.discipline_impact || row.detail?.discipline_impact),
        salary_deduction_review_required: Boolean(rule.salary_deduction_review || row.salary_deduction_review_required || row.detail?.salary_deduction_review_required),
        keterangan_cuti: row.detail.alasan || row.detail.keterangan || (isPotongGaji ? "Cuti Potong Gaji (Unpaid Leave)" : "Disetujui by System"),
        count: isMaternityLeave ? multiplier : totalDeduction,
        jumlah_hari: multiplier,
        is_maternity: isMaternityLeave,
        rencana_kembali_kerja: row.detail?.rencana_kembali_kerja || row.rencana_kembali_kerja || null,
        tahun: new Date(tMulai).getFullYear(),
        bulan: BULAN_ID[new Date(tMulai).getMonth()]
      }, cutiDocId);
 }

 // GENERATE DOKUMEN FORM CUTI FISIK SECARA OTOMATIS
 try {
 await generateAndSaveCutiDocument(row);
 toast("Dokumen Form Cuti Fisik berhasil tergenerate otomatis", "success");
 } catch (docErr) {
 console.warn("Gagal tergenerate dokumen fisik cuti:", docErr);
 }
 }

 if (statusFinal === "APPROVED FINAL" && isIzin) {
   const izinDocId = `IZIN_${String(row.id || row.no_referensi || "").replace(/[^a-zA-Z0-9_-]/g, "_")}`;
   const izinDate = row.tanggal_izin || row.detail?.tanggal_izin || row.tgl;
   const jenisIzin = row.detail?.jenis_izin || row.jenis_izin || "Izin Karyawan";
   await fsAdd(COL.MASTER_CUTI, {
     id: izinDocId,
     source_pengajuan_id: row.id,
     no_referensi: row.no_referensi || row.id,
     tanggal: izinDate,
     tanggal_selesai: izinDate,
     nama_karyawan: row.nama_pemohon,
     nik: row.nik || row.nik_pemohon || "",
     cabang: row.cabang || row.detail?.cabang || "-",
     type_cuti: `C+I - ${jenisIzin}`,
     jenis_izin: row.jenis_izin || jenisIzin,
     jam_izin: row.jam_izin || row.detail?.jam_izin || "",
     potong_jatah: "Tidak Dipotong",
     keterangan_cuti: row.alasan_izin || row.alasan || row.detail?.alasan || "Izin disetujui",
     count: 0,
     status: "APPROVED",
     status_final: "APPROVED FINAL",
     tahun: new Date(izinDate).getFullYear(),
     bulan: BULAN_ID[new Date(izinDate).getMonth()]
   }, izinDocId);
 }

 // ----------------------------------------------------
 // EMAIL NOTIFICATION SYSTEM
 // ----------------------------------------------------
 if (AUTO_OPERATIONAL_DELIVERY && typeof sendEmailNotif === 'function') {
 try {
 if (action === "APPROVE") {
  
  // JIKA INI ADALAH APPROVAL TERAKHIR (APPROVED FINAL)
  if (idx === steps.length - 1) {
    // Penerima informasi final: pemohon, HRD, dan seluruh role yang tercantum
  // di alur approval (mis. alur Support Toko: FINANCE & ATASAN) agar semua
  // pihak yang memproses tahu bahwa pengajuan sudah siap dieksekusi.
  const flowRolesUpper = (row.approval_flow || []).map(r => String(r).toUpperCase());
  let rolesToNotify = ["PEMOHON", "HRD", ...flowRolesUpper];
  if (row.form_id === "F-KLAIM-BENSIN" || (row.nama_form||"").toLowerCase().includes("klaim")) {
    rolesToNotify.push("ACCOUNTING");
  }
    
    let finalTargets = [];
    for (const role of rolesToNotify) {
      const t = await getTargetsForRole(role, row.nama_pemohon);
      finalTargets.push(...t);
    }
    finalTargets = finalTargets.filter((v,i,a)=>a.findIndex(v2=>(v2.username===v.username))===i);
    // Jangan pernah kirim detail final ke posisi pendukung (security/OB/GA).
    finalTargets = filterApprovalTargets(finalTargets);
    
    const detailEmailHtml = buildPengajuanEmailDetailHtml(row);

    for (const target of finalTargets) {
      if (!target.email) continue;
      const token = await createLoginToken(target.username);
      
      const htmlFinal = buildStandardEmailHtml({
        badgeText: "Disetujui Final",
        badgeVariant: "green",
        title: `[DISETUJUI FINAL] ${row.nama_form}`,
        recipientName: target.nama || row.nama_pemohon,
        introText: `Pemberitahuan resmi: Pengajuan <strong>${escapeHtml(row.nama_form)}</strong> oleh <strong>${escapeHtml(row.nama_pemohon)}</strong> telah selesai diproses dan dinyatakan <strong>DISETUJUI FINAL (APPROVED)</strong> oleh seluruh approver terkait. Berikut rincian lengkap dokumen pengajuan:`,
        bodyHtml: detailEmailHtml,
        actionUrl: `${window.location.origin}/#riwayat?id=${row.id}&token=${token}`,
        actionText: "Buka Dokumen Lengkap di Portal HRIS →",
        secondaryNote: "Dokumen ini telah tercatat secara sah dan resmi di sistem HRIS & Operasional CV Andela Jaya."
      });
      
      sendEmailNotif(target.email, `[APPROVED FINAL] ${row.nama_form} - ${row.nama_pemohon}`, htmlFinal, null, null, { manual: true }).catch(e => console.warn(e));
    }

    // Kirim Email Hasil Status & Detail Form Lengkap ke Target Personil Khusus (Konfigurasi Form Builder / Tembusan Divisi Lain)
    try {
      const formCfgFinal = (await fsGetAll(COL.FORM_CONFIG).catch(() => [])).find(f => f.id === row.form_id);
      const userRulesFinal = row.notify_user_rules || formCfgFinal?.notify_user_rules || row.notify_targets?.user_rules || [];
      const specificUsersFallback = row.notify_specific_users || formCfgFinal?.notify_specific_users || row.notify_targets?.specific_users || [];
      
      const customFinalTargets = [];
      if (Array.isArray(userRulesFinal) && userRulesFinal.length > 0) {
        for (const r of userRulesFinal) {
          if (r && r.nama && (r.hasil_status !== false && r.final_status !== false)) {
            customFinalTargets.push(r.nama);
          }
        }
      } else if (Array.isArray(specificUsersFallback)) {
        customFinalTargets.push(...specificUsersFallback);
      }

      const notifiedUsernames = new Set(finalTargets.map(t => (t.username || t.nama || "").toUpperCase()));
      for (const customName of customFinalTargets) {
        if (!customName || notifiedUsernames.has(customName.toUpperCase())) continue;
        const tList = await getTargetsForRole("PEMOHON", customName);
        const customTargetObj = tList[0] || { nama: customName, email: karyawanByNama[customName]?.email, username: customName };
        if (customTargetObj && customTargetObj.email) {
          const customToken = await createLoginToken(customTargetObj.username || customName);
          const customEmailHtml = buildStandardEmailHtml({
            badgeText: "Info Tembusan Final",
            badgeVariant: "green",
            title: `[Tembusan Disetujui] ${row.nama_form} - ${row.nama_pemohon}`,
            recipientName: customTargetObj.nama || customName,
            introText: `Pemberitahuan tembusan kepada Anda/Divisi terkait bahwa pengajuan <strong>${escapeHtml(row.nama_form)}</strong> oleh <strong>${escapeHtml(row.nama_pemohon)}</strong> telah selesai diproses dan berstatus <strong>DISETUJUI FINAL</strong>. Berikut detail lengkap pengajuan & rencana operasional:`,
            bodyHtml: detailEmailHtml,
            actionUrl: `${window.location.origin}/#riwayat?id=${row.id}&token=${customToken}`,
            actionText: "Buka Dokumen Pengajuan di HRIS →",
            secondaryNote: "Email tembusan otomatis dikirimkan ke divisi terkait untuk keperluan koordinasi operasional."
          });
          sendEmailNotif(customTargetObj.email, `[INFO TEMBUSAN FINAL] ${row.nama_form} - ${row.nama_pemohon}`, customEmailHtml, null, null, { manual: true }).catch(e => console.warn(e));
          notifiedUsernames.add(customName.toUpperCase());
        }
      }
    } catch (errCustomEmail) {
      console.warn("Gagal mengirim email custom final target:", errCustomEmail);
    }

    // ------------------------------------------------------------
    // PENGINGAT LPJ (Laporan Pertanggungjawaban) — dikirim khusus ke
    // PEMOHON jika form ini dikonfigurasi wajib LPJ di Form Builder.
    // ------------------------------------------------------------
    if (row.requires_lpj) {
      const pemohonTargets = await getTargetsForRole("PEMOHON", row.nama_pemohon);
      const dueStr = row.lpj_due_date ? new Date(row.lpj_due_date).toLocaleDateString('id-ID', { dateStyle: 'long' }) : "-";
      for (const target of pemohonTargets) {
        if (!target.email) continue;
        const tokenLpj = await createLoginToken(target.username);
        const htmlLpj = buildStandardEmailHtml({
          badgeText: "Wajib LPJ",
          badgeVariant: "amber",
          title: "Pengingat Laporan Pertanggungjawaban (LPJ)",
          recipientName: target.nama || row.nama_pemohon,
          introText: `Pengajuan <strong>${escapeHtml(row.nama_form)}</strong> (<code>${escapeHtml(row.id)}</code>) Anda telah disetujui secara final. Sesuai ketentuan operasional, Anda wajib melampirkan Laporan Pertanggungjawaban (LPJ) beserta bukti pengeluaran.`,
          bodyHtml: detailEmailHtml,
          infoList: [
            { label: "Nomor Dokumen", value: row.id },
            { label: "Nama Pengajuan", value: row.nama_form },
            { label: "Batas Waktu LPJ", value: dueStr }
          ],
          actionUrl: `${window.location.origin}/#riwayat?id=${row.id}&token=${tokenLpj}`,
          actionText: "Isi & Unggah Bukti LPJ Sekarang →",
          secondaryNote: "Buka menu Riwayat Pengajuan di HRIS untuk mengunggah bukti realisasi."
        });
        sendEmailNotif(target.email, `[Wajib LPJ] ${row.nama_form} — batas ${dueStr}`, htmlLpj, null, null, { manual: true }).catch(e => console.warn(e));
      }
    }
  } 
  // JIKA MASIH ADA APPROVER SELANJUTNYA
  else {
    const nextRole = row.approval_flow[idx + 1];
    const nextTargets = filterApprovalTargets(await getTargetsForRole(nextRole, row.nama_pemohon));
    // Personil dengan kolom "Approval" pada Form Builder ikut dinotifikasi setiap tahap persetujuan
    const stageRules = Array.isArray(row.notify_user_rules) ? row.notify_user_rules : [];
    const stageSeen = new Set(nextTargets.map(t => String(t.nama || "").trim().toUpperCase()));
    for (const r of stageRules) {
      const nm = String(r?.nama || "").trim();
      if (!nm || r.approval === false || stageSeen.has(nm.toUpperCase())) continue;
      stageSeen.add(nm.toUpperCase());
      const tList = await getTargetsForRole("PEMOHON", nm);
      const tObj = tList[0];
      if (tObj && tObj.email) nextTargets.push(tObj);
    }
    const detailEmailHtml = buildPengajuanEmailDetailHtml(row);
    
    for (const target of nextTargets) {
      if (!target.email) continue;
      const token = await createLoginToken(target.username);
      const htmlNext = buildStandardEmailHtml({
        badgeText: "Approval Dibutuhkan",
        badgeVariant: "maroon",
        title: `Persetujuan: ${row.nama_form}`,
        recipientName: target.nama || `Bapak/Ibu ${nextRole}`,
        introText: `Pengajuan dari <strong>${escapeHtml(row.nama_pemohon)}</strong> saat ini menunggu peninjauan dan persetujuan Anda sebagai <strong>${escapeHtml(nextRole)}</strong> (Tahap ${idx + 2} dari ${steps.length}). Berikut detail lengkap pengajuan yang diajukan:`,
        bodyHtml: detailEmailHtml,
        actionUrl: `${window.location.origin}/#approval?id=${row.id}&token=${token}`,
        actionText: "Akses Langsung & Otorisasi Pengajuan →",
        secondaryNote: "Tautan ini aman dan memungkinkan Anda menyetujui langsung tanpa mengetik ulang kata sandi."
      });
      sendEmailNotif(target.email, `Menunggu Persetujuan Anda: ${row.nama_form} - ${row.nama_pemohon}`, htmlNext, null, null, { manual: true }).catch(e => console.warn(e));
    }
  }
} else if (action === "REJECT") {
 const pemohonTargets = await getTargetsForRole("PEMOHON", row.nama_pemohon);
 for (const target of pemohonTargets) {
 const token = await createLoginToken(target.username);
 const htmlReject = buildStandardEmailHtml({
   badgeText: "Ditolak",
   badgeVariant: "red",
   title: `Pengajuan Ditolak: ${row.nama_form}`,
   recipientName: target.nama || row.nama_pemohon,
   introText: `Pengajuan Anda telah <strong>ditolak</strong> oleh <strong>${escapeHtml(session.nama)}</strong>.`,
   infoList: [
     { label: "Nomor Dokumen", value: row.id },
     { label: "Nama Pengajuan", value: row.nama_form },
     { label: "Ditolak Oleh", value: `${session.nama} (${session.role})` },
     { label: "Catatan Penolakan", value: note || "Tidak ada catatan." }
   ],
   actionUrl: `${window.location.origin}/#riwayat?token=${token}`,
   actionText: "Lihat Detail di Riwayat Pengajuan →",
   secondaryNote: "Silakan periksa catatan revisi di atas sebelum mengajukan kembali jika diperlukan."
 });
 sendEmailNotif(target.email, `[REJECTED] ${row.nama_form}`, htmlReject, null, null, { manual: true });
 }
 }
 } catch (errEmail) {
 console.warn("Gagal mengirim email rantai persetujuan:", errEmail);
 }
 }

 // ----------------------------------------------------
 // REAL-TIME IN-APP & HP PUSH NOTIFICATIONS SYSTEM
 // ----------------------------------------------------
 if (AUTO_OPERATIONAL_DELIVERY) try {
 const pemohonTargetList = await getTargetsForRole("PEMOHON", row.nama_pemohon);
 const pemohonUsername = pemohonTargetList[0]?.username || row.nama_pemohon;

 if (action === "REJECT") {
 await notifyUser(
 pemohonUsername,
 `[DITOLAK] ${row.nama_form}`,
 `Pengajuan ${row.nama_form} (${row.id}) Anda ditolak oleh ${session.nama}. Catatan: ${note || "Tidak ada catatan."}`,
 `#riwayat?id=${row.id}`
 , { manual: true });
 } else if (action === "APPROVE") {
 if (statusFinal === "APPROVED FINAL") {
 // 1. Notifikasi Full Approved ke Pemohon
 await notifyUser(
 pemohonUsername,
 `[FULL APPROVED] ${row.nama_form}`,
 `Selamat! Pengajuan ${row.nama_form} (${row.id}) Anda telah disetujui penuh oleh ${session.nama}. Klik untuk membuka formulir.`,
 `#riwayat?id=${row.id}`
 , { manual: true });

 // 2. Notifikasi ke Atasan, Bawahan, dan Rekan Kerja terkait jika Cuti/Izin
 if (isCuti) {
 const masterKaryawan = await fsGetAll(COL.MASTER_KARYAWAN).catch(() => []);
 const pemohonData = masterKaryawan.find(k => (k.nama_karyawan || k.nama) === row.nama_pemohon) || {};
 const userList = await fsGetAll(COL.USERS).catch(() => []);
 const userByNama = {};
 userList.forEach(u => { if (u.nama) userByNama[u.nama] = u.username; });

 const tglRange = row.detail?.tanggal_mulai ? `${row.detail.tanggal_mulai}${row.detail.tanggal_akhir ? ' s/d ' + row.detail.tanggal_akhir : ''}` : (row.tgl || "");

 // Atasan Pemohon
 if (pemohonData.atasan && userByNama[pemohonData.atasan]) {
 await notifyUser(
 userByNama[pemohonData.atasan],
 `[Info Cuti Bawahan] ${row.nama_pemohon}`,
 `Bawahan Anda (${row.nama_pemohon}) telah disetujui Cuti/Izin (${tglRange}).`,
 `#dashboard`
 , { manual: true });
 }

 // Bawahan Pemohon
 const subordinates = masterKaryawan.filter(k => k.atasan === row.nama_pemohon);
 for (const sub of subordinates) {
 const subUser = userByNama[sub.nama_karyawan || sub.nama];
 if (subUser) {
 await notifyUser(
 subUser,
 `[Info Cuti Atasan] ${row.nama_pemohon}`,
 `Atasan Anda (${row.nama_pemohon}) akan Cuti/Izin (${tglRange}).`,
 `#dashboard`
 , { manual: true });
 }
 }

 // Rekan kerja se-divisi dan satu cabang (wajib melihat cabang karyawan yang cuti)
 const pemCabang = (pemohonData.cabang || "").trim().toLowerCase();
 const pemDivisi = (pemohonData.divisi || pemohonData.departemen || "").trim().toLowerCase();
 const peers = masterKaryawan.filter(k => {
 const kNama = (k.nama_karyawan || k.nama || "").trim();
 if (kNama === row.nama_pemohon) return false;
 const kCab = (k.cabang || "").trim().toLowerCase();
 const kDiv = (k.divisi || k.departemen || "").trim().toLowerCase();
 const matchCab = !pemCabang || kCab === pemCabang;
 const matchDiv = !pemDivisi || kDiv === pemDivisi;
 return matchCab && matchDiv;
 });
 for (const peer of peers.slice(0, 10)) {
 const peerUser = userByNama[peer.nama_karyawan || peer.nama];
 if (peerUser) {
 await notifyUser(
 peerUser,
 `[Info Cuti Rekan Kerja] ${row.nama_pemohon}`,
 `Rekan se-divisi (${row.nama_pemohon}) di cabang ${pemohonData.cabang || '-'} disetujui Cuti/Izin (${tglRange}).`,
 `#dashboard`
 , { manual: true });
 }
 }
 }

 // 3. Notifikasi ke Finance & Accounting jika Dinas Luar Kota / Klaim
 const isDinas = (row.form_id === "F-ISO-DINAS" || (row.nama_form || "").toLowerCase().includes("dinas") || (row.nama_form || "").toLowerCase().includes("operasional"));
 const isKlaim = (row.form_id === "F-KLAIM-BENSIN" || (row.nama_form || "").toLowerCase().includes("klaim"));

 if (isDinas || isKlaim) {
 const finTargets = await getTargetsForRole("FINANCE", row.nama_pemohon);
 const accTargets = await getTargetsForRole("ACCOUNTING", row.nama_pemohon);
 const finAll = [...finTargets, ...accTargets].filter((v, i, a) => a.findIndex(v2 => v2.username === v.username) === i);

 for (const fin of finAll) {
 await notifyUser(
 fin.username,
 `[${isDinas ? 'Dinas Disetujui' : 'Klaim Disetujui'}] ${row.nama_pemohon}`,
 `Pengajuan ${row.nama_form} oleh ${row.nama_pemohon} (${karyawanByNama[row.nama_pemohon]?.jabatan || 'Sales/SPV'}) telah disetujui final. Rincian uang jalan/klaim siap diproses.`,
 `#riwayat?id=${row.id}`
 , { manual: true });
 }
 }
 } else {
 // Status intermediate approval -> Notify Pemohon & Next Approver
 const nextRole = row.approval_flow[idx + 1];
 await notifyUser(
 pemohonUsername,
 `[Update Progress] ${row.nama_form}`,
 `Pengajuan ${row.nama_form} Anda disetujui oleh ${session.nama} (${row.approval_flow[idx] || "Approver"}). Progress: Step ${idx+1}/${row.approval_flow.length}. Menunggu: ${nextRole || 'Approver Selanjutnya'}.`,
 `#riwayat?id=${row.id}`
 , { manual: true });

 if (nextRole) {
 const nextTargets = filterApprovalTargets(await getTargetsForRole(nextRole, row.nama_pemohon));
 for (const target of nextTargets) {
 await notifyUser(
 target.username,
 `Menunggu Persetujuan Anda: ${row.nama_form}`,
 `Pengajuan dari ${row.nama_pemohon} membutuhkan persetujuan Anda sebagai ${nextRole}.`,
 `#approval?id=${row.id}`
 , { manual: true });
 }
 }
 }

 // Send notification to custom target employees configured in Form Builder
 const formCfg = (await fsGetAll(COL.FORM_CONFIG).catch(() => [])).find(f => f.id === row.form_id);
 const specificTargets = row.notify_specific_users || formCfg?.notify_specific_users || row.notify_targets?.specific_users || [];
 if (Array.isArray(specificTargets) && specificTargets.length > 0) {
 for (const targetName of specificTargets) {
 if (targetName && targetName.trim() && targetName.toUpperCase() !== (session.nama || "").toUpperCase()) {
 await notifyUser(
 targetName,
 `[Update Pengajuan] ${row.nama_form}`,
 `Pengajuan ${row.nama_form} dari ${row.nama_pemohon} telah diperbarui status persetujuannya: ${statusFinal === 'APPROVED FINAL' ? 'APPROVED FINAL' : 'Persetujuan Tahap ' + (idx + 1)}.`,
 `#riwayat?id=${row.id}`
 , { manual: true }).catch(e => console.warn("Notif target khusus approval gagal:", e));
 }
 }
 }
 }
 } catch (errNotif) {
 console.warn("Gagal mengirim push / in-app notification:", errNotif);
 }
 
 } catch (e) {
 console.error(e);
 toast("Gagal memproses persetujuan: " + e.message, "error");
 }
}
