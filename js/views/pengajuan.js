import { db, COL, collection, query, where, getDocs, orderBy, limit, doc, getDoc } from "../firebase-config.js";
import {
 fsGetAll, fsAdd, fsGetOwnedRecords, fsUpdate, openModal, closeModal, toast, genId, escapeHtml,
 fmtDateShort, evalFormula, toNumber, sendEmailNotif, buildStandardEmailHtml, buildPengajuanEmailDetailHtml, getTargetsForRole, createLoginToken,
 dynFieldWrapperHtml, wireDynFormLogic, collectDynFormDetail, sendFCMNotif, notifyUser, getCalculatedJatahCuti
} from "../utils.js";
import { canAccessForm } from "../auth.js";
import { icon, badge, emptyState, skeletonRows } from "../components.js";
import { normalizeEmployeeDateFields } from "../employee-dates.mjs";

const FORM_ICONS = ["doc-plus", "clock", "wallet", "truck", "sun", "star", "box", "book"];

export async function mount(container, { session, params }) {
 const catalogEl = container.querySelector("#pengajuan-catalog");
 catalogEl.innerHTML = skeletonRows(3);

 const allForms = await fsGetAll(COL.FORM_CONFIG);
 const checks = await Promise.all(allForms.map(f => canAccessForm(normalizeForm(f), session)));
 let myForms = allForms.filter((f, i) => {
 if (!checks[i]) return false;
 const formId = (f.id || "").toUpperCase();
 const formName = (f.nama_form || "").toLowerCase();
 // Exclude leave forms from generic catalog so employee leave requests focus on #pengajuan-cuti
 if (formId === "F-ISO-CUTI" || formName.includes("cuti")) return false;
 return true;
 });

 function renderCatalog(list) {
 if (!list.length) { 
 catalogEl.innerHTML = `<div class="sm:col-span-2 lg:col-span-3">${emptyState("Belum ada formulir yang bisa Anda akses", "Hubungi HRD jika Anda memerlukan akses formulir tertentu.")}</div>`; 
 return; 
 }
 
 catalogEl.innerHTML = list.map((f, i) => `
 <button data-form="${f.id}" class="text-left bg-white rounded-2xl border border-slate-100 shadow-sm p-5 hover:border-maroon-200 hover:shadow-md transition card-hover group">
 <div class="w-11 h-11 rounded-xl bg-maroon-50 text-maroon-700 flex items-center justify-center mb-3 group-hover:bg-maroon-700 group-hover:text-white transition">
 ${icon(FORM_ICONS[i % FORM_ICONS.length], "w-5 h-5")}
 </div>
 <p class="font-semibold text-slate-800 text-sm">${escapeHtml(f.nama_form || f.id)}</p>
 <p class="text-xs text-slate-400 mt-1">${(f.fields_json ? normalizeFields(f.fields_json).length : 0)} kolom isian • Alur: ${(normalizeArray(f.approval_flow)).join(" → ") || "-"}</p>
 </button>`).join("");

 catalogEl.querySelectorAll("[data-form]").forEach(btn => {
 btn.addEventListener("click", () => openFormModal(myForms.find(f => f.id === btn.dataset.form), session));
 });
 }
 renderCatalog(myForms);

 container.querySelector("#pengajuan-search")?.addEventListener("input", (e) => {
 const term = e.target.value.trim().toLowerCase();
 renderCatalog(myForms.filter(f => (f.nama_form || "").toLowerCase().includes(term)));
 });

 await loadRecent(container, session);

 // Deep-link: #pengajuan?form=F-ISO-01 langsung buka modal form
 if (params && params.get && params.get("form")) {
 const f = myForms.find(x => x.id === params.get("form"));
 if (f) openFormModal(f, session);
 }

 return { unmount() {} };
}

function normalizeArray(v) {
 if (Array.isArray(v)) return v;
 if (typeof v === "string") { try { return JSON.parse(v); } catch { return v.split(",").map(s => s.trim()).filter(Boolean); } }
 return [];
}

function normalizeFields(v) {
 if (Array.isArray(v)) return v;
 if (typeof v === "string") { try { return JSON.parse(v); } catch { return []; } }
 return [];
}

function normalizeForm(f) {
 return {
 ...f,
 allowed_users: normalizeArray(f.allowed_users).length ? normalizeArray(f.allowed_users) : (typeof f.allowed_users === "string" ? f.allowed_users.split(",").map(s => s.trim()) : []),
 allowed_rules: typeof f.allowed_rules === "string" ? f.allowed_rules.split(",").map(s => s.trim()) : normalizeArray(f.allowed_rules)
 };
}

/* ---------------------------------------------------------------------
 * DYNAMIC FORM RENDERER — mendukung: text, textarea, number, date,
 * select, formula (read-only terhitung otomatis), dan show_if (logika
 * kondisional sederhana: tampil hanya jika field lain bernilai tertentu)
 * ------------------------------------------------------------------- */
async function openFormModal(formCfg, session) {
 if (!formCfg) return;
 const fields = normalizeFields(formCfg.fields_json);

 const isFormCuti = (formCfg.nama_form || "").toLowerCase().includes("cuti");
 let headerBannerHtml = "";

 // JIKA FORM ADALAH CUTI: Hitung dan tampilkan Sisa Saldo dengan Pencarian Ganda
 if (isFormCuti) {
 let jatah = { tahunan: 0, khusus: 0, akumulasi: 0 };
 
 let kData = null;
 if (session.nik && session.nik !== "null" && session.nik !== "undefined") {
 const snap = await getDoc(doc(db, COL.MASTER_KARYAWAN, String(session.nik)));
 if (snap.exists()) kData = snap.data();
 }
 if (!kData) {
 const qK = query(collection(db, COL.MASTER_KARYAWAN), where("nama_karyawan", "==", session.nama), limit(1));
 const snapK = await getDocs(qK);
 if (!snapK.empty) kData = snapK.docs[0].data();
 }
 kData = normalizeEmployeeDateFields(kData);

 let terpakai = { Tahunan: 0, Khusus: 0, Akumulasi: 0 };
 const qC = query(collection(db, COL.MASTER_CUTI), where("nama_karyawan", "==", session.nama));
 const snapC = await getDocs(qC);
 const currentYear = new Date().getFullYear();
 // Sertakan seluruh riwayat cuti agar kuota carryover otomatis (termasuk 2027+)
 // dihitung dari sisa cuti tahunan tahun sebelumnya.
 if (kData) {
 const calc = getCalculatedJatahCuti(kData, snapC.docs.map(d => d.data()));
 jatah = { tahunan: calc.jatahTahunan, khusus: calc.jatahKhusus, akumulasi: calc.jatahAkumulasi };
 }
 snapC.docs.forEach(d => {
 const r = d.data();
 const rowYear = parseInt(r.tahun) || (r.tanggal ? new Date(r.tanggal).getFullYear() : currentYear);
 if (rowYear !== currentYear) return; // hanya hitung transaksi tahun berjalan (lihat cuti.js)
 if (r.potong_jatah && terpakai[r.potong_jatah] !== undefined) {
 let hitung = parseFloat(r.count);
 if (isNaN(hitung)) hitung = 1;
 terpakai[r.potong_jatah] += hitung;
 }
 });

 headerBannerHtml = `
 <div class="mb-5 p-4 bg-blue-50 border border-blue-200 rounded-xl">
 <h3 class="text-sm font-bold text-blue-800 mb-2">Informasi Saldo Cuti Anda</h3>
 <div class="grid grid-cols-3 gap-2">
 <div class="bg-white p-2 rounded border border-blue-100 text-center">
 <p class="text-[10px] text-slate-500 uppercase">Tahunan</p>
 <p class="text-lg font-bold text-blue-700">${Math.max(jatah.tahunan - terpakai.Tahunan, 0)} <span class="text-xs font-normal">hari</span></p>
 </div>
 <div class="bg-white p-2 rounded border border-blue-100 text-center">
 <p class="text-[10px] text-slate-500 uppercase">Khusus</p>
 <p class="text-lg font-bold text-blue-700">${Math.max(jatah.khusus - terpakai.Khusus, 0)} <span class="text-xs font-normal">hari</span></p>
 </div>
 <div class="bg-white p-2 rounded border border-blue-100 text-center">
 <p class="text-[10px] text-slate-500 uppercase">Akumulasi</p>
 <p class="text-lg font-bold text-blue-700">${Math.max(jatah.akumulasi - terpakai.Akumulasi, 0)} <span class="text-xs font-normal">hari</span></p>
 </div>
 </div>
 <p class="text-[11px] text-blue-600 mt-2">*Jatah akan otomatis terpotong ketika pengajuan disetujui sepenuhnya (Approved Final).</p>
 ${jatah?.tahunan === 0 ? `<p class="text-[11px] mt-1 font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5">Aturan Masa Kerja: bulan ke-1 s/d ke-3 (probation / kontrak pertama 3 bulan) belum berhak cuti tahunan. Hak cuti tahunan terbuka pada bulan kerja ke-4 dengan jatah langsung 3 hari.</p>` : (jatah?.tahunan > 0 && jatah?.tahunan < 12 ? `<p class="text-[11px] mt-1 font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5">Aturan Masa Kerja: jatah cuti tahunan bertambah +1 hari setiap bulan seiring masa kerja (bulan ke-4 = 3 hari) hingga mencapai 12 hari penuh setelah 1 tahun bekerja.</p>` : "")}
 </div>
 `;

 // Modifikasi Field Dropdown "Jenis Cuti" secara otomatis
 fields.forEach(f => {
 if (f.name.toLowerCase().includes("jenis")) {
 f.type = "select";
 f.options = [
 "C - Cuti Tahunan", "C1/2 - Cuti Setengah Hari", "C+ - Cuti Khusus",
 "S - Sakit dgn Surat Dokter", "S- - Sakit tanpa Surat Dokter", "CB - Cuti Bersama",
 "C- - Potong Gaji", "CS - Cuti Sisa", "C+1/2 - Cuti Khusus Setengah Hari", 
 "D - Dinas Luar Kota", "C-BESAR - Cuti Besar"
 ];
 }
 });
 }

 const bodyHtml = `
 ${headerBannerHtml}
 <form id="dyn-form" class="space-y-4">
 ${fields.map(f => dynFieldWrapperHtml(f)).join("")}
 </form>`;

 openModal({
 title: formCfg.nama_form,
 size: "md",
 bodyHtml,
 footerHtml: `
 <button id="dyn-cancel" class="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-100 transition">Batal</button>
 <button id="dyn-submit" class="px-4 py-2 rounded-lg text-sm font-medium text-white bg-maroon-700 hover:bg-maroon-800 transition shadow-md">Ajukan Sekarang</button>`,
 onMount: async (m) => {
 const form = m.querySelector("#dyn-form");
 await wireEmployeeDropdowns(m, fields);
 wireDynFormLogic(form, fields);

 // ID transaksi digenerate di awal supaya file lampiran (jika ada) bisa langsung
 // diupload ke folder Storage yang stabil sebelum dokumen Firestore dibuat.
 const trxId = genId("TRX");

 m.querySelector("#dyn-cancel").onclick = closeModal;
 m.querySelector("#dyn-submit").onclick = async () => {
 if (!form.reportValidity()) return;

 const submitBtn = m.querySelector("#dyn-submit");
 submitBtn.disabled = true;
 submitBtn.textContent = "Memproses...";

 try {
 const detail = await collectDynFormDetail(form, fields, `Pengajuan/${trxId}`);
 await submitPengajuan(formCfg, detail, session, trxId);
 } catch (e) {
 toast(e.message || "Gagal memproses lampiran", "error");
 submitBtn.disabled = false;
 submitBtn.textContent = "Ajukan Sekarang";
 }
 };
 }
 });
}

/** Field bertipe teks bernama mengandung "nama_karyawan"/"nama_driver"/dst otomatis dijadikan dropdown karyawan aktif */
async function wireEmployeeDropdowns(modalEl, fields) {
 const needsDropdown = fields.filter(f => !f.formula && /nama_karyawan|nama_driver|nama_helper|nama_pekerja/.test(f.name));
 if (!needsDropdown.length) return;
 
 const karyawan = await fsGetAll(COL.MASTER_KARYAWAN);
 const active = karyawan.filter(k => (k.aktif_tdk_aktif || "AKTIF").toUpperCase() === "AKTIF");
 
 needsDropdown.forEach(f => {
 const input = modalEl.querySelector(`[name="${f.name}"]`);
 if (!input) return;
 
 const select = document.createElement("select");
 select.name = f.name;
 select.required = !!f.required;
 select.className = input.className;
 select.innerHTML = `<option value="">Pilih ${escapeHtml(f.label || "Karyawan")}</option>${active.map(k => `<option value="${escapeHtml(k.nama_karyawan)}">${escapeHtml(k.nama_karyawan)} — ${escapeHtml(k.jabatan || "")}</option>`).join("")}`;
 input.replaceWith(select);
 });
}

/* ---------------------------------------------------------------------
 * SUBMIT — buat dokumen data_pengajuan + inisialisasi approval_steps
 * ------------------------------------------------------------------- */

/**
 * Firestore rules mewajibkan dokumen pengajuan "dimiliki" oleh pembuatnya,
 * lewat uid/username/nik. Akun yang login tanpa NIK (mis. akun baru yang
 * belum ditautkan ke data master) dulu menulis nik "-" sehingga create
 * ditolak dan pengajuan hilang tanpa jejak. Fungsi ini melengkapi identitas
 * dari data master karyawan sebelum dokumen dibuat.
 */
async function resolveSubmissionIdentity(session) {
 const clean = value => {
  const text = String(value ?? "").trim();
  if (!text || ["null", "undefined", "-"].includes(text.toLowerCase())) return "";
  return text;
 };
 let nik = clean(session?.nik);
 let employee = null;
 const nama = clean(session?.nama);
 if (nama) {
  try {
   const snap = await getDocs(query(collection(db, COL.MASTER_KARYAWAN), where("nama_karyawan", "==", nama), limit(1)));
   if (!snap.empty) employee = normalizeEmployeeDateFields({ ...snap.docs[0].data(), id: snap.docs[0].id });
  } catch (error) {
   console.warn("[pengajuan] Gagal mencocokkan data master karyawan:", error?.message || error);
  }
 }
 if (!nik && employee) {
  nik = clean(employee.nik_karyawan || employee.nik || employee.id);
 }
 return {
  nik,
  employee,
  uid: clean(session?.uid || session?.id),
  username: clean(session?.username)
 };
}

async function submitPengajuan(formCfg, detail, session, trxId) {
 const approvalFlow = Array.isArray(formCfg.approval_flow) ? formCfg.approval_flow : normalizeArray(formCfg.approval_flow);
 const approvalSteps = approvalFlow.map(() => "PENDING");
 const requiresLpj = !!formCfg.requires_lpj;
 const identity = await resolveSubmissionIdentity(session);
 const employee = identity.employee || {};

 const payload = {
 id: trxId || genId("TRX"),
 tgl: new Date().toISOString(),
 nik: identity.nik || "-",
 nik_pemohon: identity.nik || null,
 nama_pemohon: session.nama,
 uid: identity.uid || null,
 pemohon_uid: identity.uid || null,
 username: identity.username || null,
 username_pemohon: identity.username || null,
 cabang: employee.cabang || session.cabang || null,
 divisi: employee.divisi || employee.departemen || session.divisi || null,
 jabatan: employee.jabatan || session.jabatan || session.posisi || null,
 form_id: formCfg.id,
 nama_form: formCfg.nama_form,
 detail,
 lampiran_url: detail.url_pdf || detail.lampiran || null,
 approval_flow: approvalFlow,
 approval_steps: approvalSteps,
 status_final: approvalFlow.length ? "MENUNGGU" : "APPROVED FINAL",
 catatan_penolakan: [],
  notification_status: approvalFlow.length ? "TERKIRIM_OTOMATIS" : null,
 requires_lpj: requiresLpj,
 lpj_deadline_days: requiresLpj ? (parseInt(formCfg.lpj_deadline_days) || 7) : null,
 lpj_fields_json: requiresLpj ? (formCfg.lpj_fields_json || []) : [],
 lpj_status: requiresLpj ? "BELUM" : null,
 lpj_due_date: null,
 lpj_detail: null,
 notify_user_rules: formCfg.notify_user_rules || formCfg.notify_targets?.user_rules || [],
 notify_specific_users: formCfg.notify_specific_users || formCfg.notify_targets?.specific_users || [],
 notify_targets: formCfg.notify_targets || null
 };

 if (requiresLpj && payload.status_final === "APPROVED FINAL") {
 const due = new Date();
 due.setDate(due.getDate() + payload.lpj_deadline_days);
 payload.lpj_due_date = due.toISOString();
 }

 const container = document.getElementById("view-container");
 try {
  await fsAdd(COL.DATA_PENGAJUAN, payload, payload.id);
 } catch (e) {
  console.error(e);
  toast("Pengajuan gagal disimpan: " + (e?.message || "periksa koneksi dan izin akun"), "error");
  const submitBtn = document.querySelector("#dyn-submit");
  if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = "Ajukan Sekarang"; }
  return;
 }

 toast("Pengajuan berhasil dikirim dan menunggu persetujuan", "success");
 closeModal();
 if (container) await loadRecent(container, session).catch(() => {});

 try {
 // Memicu Notifikasi (Email + Lonceng App + Push HP) ke APPROVER PERTAMA
  const alreadyNotifiedSet = new Set();
  const detailEmailHtml = buildPengajuanEmailDetailHtml(payload);

  if (approvalFlow.length > 0) {
    const nextRole = approvalFlow[0];
    let targets = await getTargetsForRole(nextRole, payload.nama_pemohon);
    if (!targets || targets.length === 0) {
      console.warn(`[pengajuan] Tidak ada penerima untuk role ${nextRole}; beralih ke HRD.`);
      targets = await getTargetsForRole("HRD", payload.nama_pemohon);
    }
    
    for (const target of targets) {
      // 1. In-App & HP Push
      if (typeof notifyUser === 'function') {
        await notifyUser(
          target, 
          `Persetujuan Dibutuhkan: ${payload.nama_form}`, 
          `Ada pengajuan ${payload.nama_form} baru dari ${payload.nama_pemohon}. Membutuhkan verifikasi Anda.`,
          `/#approval?id=${payload.id}`
        , { manual: true }).catch(e => console.warn("Push gagal:", e));

        const uname = (typeof target === "object" ? (target.username || target.nama) : target);
        if (uname) alreadyNotifiedSet.add(String(uname).trim().toUpperCase());
        const nmVal = (typeof target === "object" ? target.nama : null);
        if (nmVal) alreadyNotifiedSet.add(String(nmVal).trim().toUpperCase());
      }

      // 2. Email Notifikasi Approver Pertama dengan Detail Lengkap
      if (typeof sendEmailNotif === 'function' && target.email) {
        const token = await createLoginToken(target.username || target.nama);
        const htmlFirst = buildStandardEmailHtml({
          badgeText: "Approval Baru",
          badgeVariant: "maroon",
          title: `Pengajuan Baru: ${payload.nama_form}`,
          recipientName: target.nama || `Bapak/Ibu ${nextRole}`,
          introText: `Pengajuan baru <strong>${escapeHtml(payload.nama_form)}</strong> telah diajukan oleh <strong>${escapeHtml(payload.nama_pemohon)}</strong> dan memerlukan persetujuan Anda sebagai <strong>${escapeHtml(nextRole)}</strong>. Berikut detail lengkap pengajuan:`,
          bodyHtml: detailEmailHtml,
          actionUrl: `${window.location.origin}/#approval?id=${payload.id}&token=${token}`,
          actionText: "Tinjau & Otorisasi Pengajuan →",
          secondaryNote: "Akses langsung melalui portal HRIS CV Andela Jaya."
        });
        sendEmailNotif(target.email, `[Persetujuan Baru] ${payload.nama_form} - ${payload.nama_pemohon}`, htmlFirst, null, null, { manual: true }).catch(e => console.warn(e));
      }
    }
  }

  // Memicu Notifikasi & Email ke Target Nama Karyawan Spesifik (Info Cuti / Dinas / Tembusan Divisi Lain)
  const userRules = formCfg.notify_user_rules || formCfg.notify_targets?.user_rules || [];
  const specificTargets = formCfg.notify_specific_users || formCfg.notify_targets?.specific_users || [];
  
  const initialNotifyNames = [];
  if (Array.isArray(userRules) && userRules.length > 0) {
    for (const r of userRules) {
      if (r && r.nama && (r.info_dinas !== false && r.info_pengajuan !== false)) {
        initialNotifyNames.push(r.nama);
      }
    }
  } else if (Array.isArray(specificTargets)) {
    initialNotifyNames.push(...specificTargets);
  }

  if (initialNotifyNames.length > 0) {
    for (const targetName of initialNotifyNames) {
      if (!targetName || !targetName.trim()) continue;
      const targetNameUpper = targetName.trim().toUpperCase();
      if (targetNameUpper === (session.nama || "").toUpperCase()) continue;
      if (alreadyNotifiedSet.has(targetNameUpper)) continue;

      // 1. In-App & HP Push
      await notifyUser(
        targetName,
        `Info Pengajuan Baru: ${payload.nama_form}`,
        `Formulir ${payload.nama_form} baru telah diajukan oleh ${payload.nama_pemohon} (${session.jabatan || 'Pemohon'}).`,
        `/#riwayat?id=${payload.id}`
      , { manual: true }).catch(e => console.warn("Notif target khusus pengajuan gagal:", e));

      // 2. Email Notifikasi Tembusan Pengajuan Baru
      if (typeof sendEmailNotif === 'function') {
        const tList = await getTargetsForRole("PEMOHON", targetName);
        const targetObj = tList[0];
        if (targetObj && targetObj.email) {
          const token = await createLoginToken(targetObj.username || targetName);
          const htmlInfo = buildStandardEmailHtml({
            badgeText: "Info Pengajuan",
            badgeVariant: "blue",
            title: `[Info Pengajuan Baru] ${payload.nama_form}`,
            recipientName: targetObj.nama || targetName,
            introText: `Pemberitahuan bahwa formulir <strong>${escapeHtml(payload.nama_form)}</strong> telah diajukan oleh <strong>${escapeHtml(payload.nama_pemohon)}</strong>. Berikut rincian lengkap pengajuan:`,
            bodyHtml: detailEmailHtml,
            actionUrl: `${window.location.origin}/#riwayat?id=${payload.id}&token=${token}`,
            actionText: "Buka Dokumen di HRIS →",
            secondaryNote: "Anda menerima email ini sebagai personil penerima notifikasi khusus."
          });
          sendEmailNotif(targetObj.email, `[Info Pengajuan] ${payload.nama_form} - ${payload.nama_pemohon}`, htmlInfo, null, null, { manual: true }).catch(e => console.warn(e));
        }
      }

      alreadyNotifiedSet.add(targetNameUpper);
    }
  }

  // Personil dengan kolom "Approval" pada Form Builder: dinotifikasi bahwa pengajuan menunggu approval
  const approvalNotifyNames = [];
  if (Array.isArray(userRules) && userRules.length > 0) {
    for (const r of userRules) {
      if (r && r.nama && r.approval !== false) approvalNotifyNames.push(r.nama);
    }
  }

  if (approvalNotifyNames.length > 0) {
    for (const targetName of approvalNotifyNames) {
      if (!targetName || !targetName.trim()) continue;
      const targetNameUpper = targetName.trim().toUpperCase();
      if (targetNameUpper === (session.nama || "").toUpperCase()) continue;
      if (alreadyNotifiedSet.has(targetNameUpper)) continue;

      // 1. In-App & HP Push
      await notifyUser(
        targetName,
        `Approval Dibutuhkan: ${payload.nama_form}`,
        `Pengajuan ${payload.nama_form} dari ${payload.nama_pemohon} sedang menunggu persetujuan.`,
        `/#approval?id=${payload.id}`
      , { manual: true }).catch(e => console.warn("Notif approval target khusus gagal:", e));

      // 2. Email Notifikasi Kolom Approval
      if (typeof sendEmailNotif === 'function') {
        const tList = await getTargetsForRole("PEMOHON", targetName);
        const targetObj = tList[0];
        if (targetObj && targetObj.email) {
          const token = await createLoginToken(targetObj.username || targetName);
          const htmlApr = buildStandardEmailHtml({
            badgeText: "Approval Dibutuhkan",
            badgeVariant: "maroon",
            title: `[Approval] ${payload.nama_form}`,
            recipientName: targetObj.nama || targetName,
            introText: `Anda terdaftar sebagai personil persetujuan/tembusan untuk formulir <strong>${escapeHtml(payload.nama_form)}</strong> yang diajukan oleh <strong>${escapeHtml(payload.nama_pemohon)}</strong>. Berikut rincian pengajuan:`,
            bodyHtml: detailEmailHtml,
            actionUrl: `${window.location.origin}/#approval?id=${payload.id}&token=${token}`,
            actionText: "Tinjau Pengajuan di Menu Approval →",
            secondaryNote: "Anda menerima email ini sesuai pengaturan target form di Form Builder."
          });
          sendEmailNotif(targetObj.email, `[Approval] ${payload.nama_form} - ${payload.nama_pemohon}`, htmlApr, null, null, { manual: true }).catch(e => console.warn(e));
        }
      }

      alreadyNotifiedSet.add(targetNameUpper);
    }
  }
 } catch (e) {
  // Pengajuan sudah tersimpan; kegagalan notifikasi tidak boleh membuat
  // pengguna mengira pengajuannya hilang.
  console.warn("[pengajuan] Notifikasi gagal dikirim:", e?.message || e);
 }
}
/* ---------------------------------------------------------------------
 * RECENT SUBMISSIONS LIST
 * ------------------------------------------------------------------- */
async function loadRecent(container, session) {
 const wrap = container.querySelector("#pengajuan-recent");
 if (!wrap) return;
 wrap.innerHTML = `<div class="p-4">${skeletonRows(3)}</div>`;
 
 try {
 // Query langsung per field kepemilikan agar lolos Firestore rules untuk
 // akun non-manajemen (query by nama_pemohon ditolak rules).
 const owned = await fsGetOwnedRecords(COL.DATA_PENGAJUAN, session, { fields: ["nik", "nik_pemohon", "uid", "pemohon_uid", "username", "username_pemohon"] });
 const snapDocs = owned
  .sort((a, b) => new Date(b.tgl || 0) - new Date(a.tgl || 0))
  .slice(0, 5);
 
 if (!snapDocs.length) { 
 wrap.innerHTML = emptyState("Belum ada pengajuan", "Riwayat pengajuan Anda akan tampil di sini."); 
 return; 
 }
 
 wrap.innerHTML = snapDocs.map(r => {
 const tone = r.status_final?.includes("APPROVED") ? "green" : r.status_final?.includes("REJECT") ? "red" : "amber";
 return `
 <div class="flex items-center justify-between p-4 hover:bg-slate-50 transition">
 <div>
 <p class="text-sm font-medium text-slate-700">${escapeHtml(r.nama_form)}</p>
 <p class="text-xs text-slate-400 mt-0.5">${fmtDateShort(r.tgl)} • ${escapeHtml(r.id)}</p>
 </div>
 ${badge(r.status_final || "MENUNGGU", tone)}
 </div>`;
 }).join("");
 } catch (e) {
 console.error(e);
 wrap.innerHTML = emptyState("Belum ada pengajuan");
 }
}
