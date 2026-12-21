/**
 * =====================================================================
 * LEAVE-APPROVAL-UI.JS — Kontrol Status Approval Cuti untuk HRD
 * ---------------------------------------------------------------------
 * Menyediakan dropdown status yang dapat diubah HRD, modal follow-up
 * (termasuk tombol WhatsApp), dan penyimpanan status ke DATA_PENGAJUAN.
 * Dipakai oleh halaman Persetujuan maupun widget dashboard.
 * =====================================================================
 */

import {
	openModal,
	closeModal,
	toast,
	escapeHtml,
	getEmployeePhoneByName,
	openWhatsAppMessage
} from "./utils.js";
import {
	LEAVE_APPROVAL_OPTIONS,
	LEAVE_APPROVAL_STATUS,
	buildLeaveFollowupMessage,
	formatLeaveApprovalDate,
	getLeaveApprovalOption,
	getLeaveApprovalStatus,
	leaveApprovalOverdueDays
} from "./leave-approval.mjs";
import { applyLeaveApprovalStatus } from "./leave-approval-service.js";

export const HRD_APPROVAL_ROLES = ["HRD", "HRGA", "ADMIN", "ADMINISTRATOR", "SUPERADMIN"];

export function canManageLeaveApproval(session) {
	return HRD_APPROVAL_ROLES.includes(String(session?.role || "").toUpperCase().trim());
}

function recordName(record) {
	return record?.nama_pemohon || record?.pemohon || record?.nama || "Karyawan";
}

function recordPeriod(record) {
	const detail = record?.detail || {};
	const start = record?.tanggal_mulai || detail.tanggal_mulai || record?.tgl || "";
	const end = record?.tanggal_selesai || detail.tanggal_akhir || start;
	if (!start) return "-";
	return `${formatLeaveApprovalDate(start)}${end && end !== start ? ` s/d ${formatLeaveApprovalDate(end)}` : ""}`;
}

function recordType(record) {
	return record?.kategori_cuti || record?.jenis_cuti || record?.detail?.jenis_cuti || record?.type_cuti || "Cuti";
}

/** HTML dropdown status approval yang bisa diubah HRD. */
export function leaveApprovalSelectHtml(record, { id = "", className = "" } = {}) {
	const current = getLeaveApprovalStatus(record);
	const options = LEAVE_APPROVAL_OPTIONS
		.filter(option => option.value !== LEAVE_APPROVAL_STATUS.UNREVIEWED || current === LEAVE_APPROVAL_STATUS.UNREVIEWED)
		.map(option =>
			`<option value="${escapeHtml(option.value)}"${option.value === current ? " selected" : ""}>${escapeHtml(option.label)}</option>`
		).join("");
	return `<select${id ? ` id="${escapeHtml(id)}"` : ""} data-leave-approval-status="${escapeHtml(record?.id || "")}" class="${escapeHtml(className || "px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white focus:border-maroon-400 outline-none transition")}">${options}</select>`;
}

/** Simpan status yang dipilih dan sinkronkan MASTER_CUTI bila perlu. */
export async function saveLeaveApprovalStatus({ record, status, session = null, note = "", onUpdated = null } = {}) {
	const option = getLeaveApprovalOption(status);
	if (!option) throw new Error("Status approval tidak dikenal.");
	const result = await applyLeaveApprovalStatus({ record, status: option.value, session, note });
	if (typeof onUpdated === "function") {
		try { onUpdated(result.updated, result); } catch (err) { console.warn("onUpdated leave approval gagal:", err); }
	}
	return result;
}

/**
 * Modal follow-up: tampilkan status, ubah status, dan kirim WhatsApp ke
 * karyawan. Dipakai dari dashboard maupun daftar persetujuan.
 */
export async function openLeaveFollowupModal({ record, session = null, onUpdated = null } = {}) {
	if (!record) return;
	const name = recordName(record);
	const phone = await getEmployeePhoneByName(name).catch(() => "");
	const overdueDays = leaveApprovalOverdueDays(record);
	const currentOption = getLeaveApprovalOption(getLeaveApprovalStatus(record));

	const body = `
	<div class="space-y-4">
		<div class="rounded-xl border border-slate-100 bg-slate-50/70 p-4 space-y-2">
			<div class="flex flex-wrap items-center justify-between gap-2">
				<p class="font-bold text-slate-800">${escapeHtml(name)}</p>
				<span class="px-2 py-0.5 rounded-full text-[10px] font-black ${overdueDays > 0 ? "bg-rose-100 text-rose-700 border border-rose-200" : "bg-slate-100 text-slate-600 border border-slate-200"}">${overdueDays > 0 ? `Terlambat ${overdueDays} hari` : "Belum final"}</span>
			</div>
			<p class="text-xs text-slate-500">${escapeHtml(recordType(record))} • ${escapeHtml(recordPeriod(record))}</p>
			<p class="text-xs text-slate-500">Status saat ini: <b class="text-slate-700">${escapeHtml(currentOption?.label || "Belum Diverifikasi HRD")}</b></p>
			<p class="text-xs text-slate-500">Kontak WA: <b class="text-slate-700">${phone ? escapeHtml(phone) : "belum tersedia"}</b></p>
		</div>
		<label class="block text-sm text-slate-600 font-medium">Ubah status approval
			${leaveApprovalSelectHtml(record, { id: "leave-followup-status", className: "w-full mt-1 px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white focus:border-maroon-400 outline-none transition" })}
		</label>
		<label class="block text-sm text-slate-600 font-medium">Catatan HRD (opsional)
			<textarea id="leave-followup-note" rows="3" placeholder="Contoh: sudah ditelepon, menunggu tanda tangan atasan" class="w-full mt-1 px-3 py-2 text-sm rounded-lg border border-slate-200 focus:border-maroon-400 outline-none transition"></textarea>
		</label>
		<p class="text-[11px] text-slate-400">Status yang disimpan di sini menjadi penentu apakah pengajuan sudah boleh masuk email rekap cuti.</p>
	</div>`;

	openModal({
		title: `Follow-up Approval Cuti • ${escapeHtml(name)}`,
		bodyHtml: body,
		size: "lg",
		footerHtml: `
			<button id="leave-followup-close" class="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 hover:bg-slate-100 transition">Tutup</button>
			<button id="leave-followup-wa" class="px-4 py-2 rounded-lg text-sm font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 transition">Kirim WhatsApp</button>
			<button id="leave-followup-save" class="px-4 py-2 rounded-lg text-sm font-medium text-white bg-maroon-700 hover:bg-maroon-800 transition">Simpan Status</button>`,
		onMount: (modal) => {
			const select = modal.querySelector("#leave-followup-status");
			const noteEl = modal.querySelector("#leave-followup-note");
			const saveBtn = modal.querySelector("#leave-followup-save");
			const waBtn = modal.querySelector("#leave-followup-wa");

			modal.querySelector("#leave-followup-close").onclick = closeModal;

			waBtn.onclick = () => {
				if (!phone) {
					toast("Nomor WhatsApp karyawan belum tersedia di data karyawan.", "warning");
					return;
				}
				const message = buildLeaveFollowupMessage(record, select?.value || null);
				openWhatsAppMessage(phone, message);
			};

			saveBtn.onclick = async () => {
				const status = select?.value || "";
				const note = noteEl?.value?.trim() || "";
				saveBtn.disabled = true;
				saveBtn.textContent = "Menyimpan...";
				try {
					const result = await saveLeaveApprovalStatus({ record, status, session, note, onUpdated });
					toast("Status approval cuti berhasil diperbarui.", "success");
					closeModal();
					return result;
				} catch (err) {
					console.error("Gagal menyimpan status approval cuti:", err);
					toast("Gagal menyimpan status: " + err.message, "error");
					saveBtn.disabled = false;
					saveBtn.textContent = "Simpan Status";
				}
			};
		}
	});
}
