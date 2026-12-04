/**
 * =====================================================================
 * LEAVE-APPROVAL-SERVICE.JS — Aksi HRD untuk Status Approval Cuti
 * ---------------------------------------------------------------------
 * Menyimpan perubahan status ke DATA_PENGAJUAN, menyinkronkan MASTER_CUTI
 * saat status menjadi final disetujui, dan mengirim notifikasi ke karyawan.
 * Semua pengiriman memakai `{ manual: true }` sesuai kebijakan HRIS.
 * =====================================================================
 */

import { COL } from "./firebase-config.js";
import {
	fsAdd,
	fsGetAll,
	fsUpdate,
	generateAndSaveCutiDocument,
	getTargetsForRole,
	notifyUser
} from "./utils.js";
import {
	buildLeaveApprovalUpdate,
	buildMasterCutiApprovalUpdate,
	buildMasterCutiFromPengajuan,
	getLeaveApprovalOption
} from "./leave-approval.mjs";

function periodeText(record) {
	const detail = record?.detail || {};
	const start = record?.tanggal_mulai || detail.tanggal_mulai || record?.tanggal || record?.tgl || "";
	const end = record?.tanggal_selesai || detail.tanggal_akhir || start;
	return start ? `${start}${end && end !== start ? ` s/d ${end}` : ""}` : "-";
}

function applicantNameOf(record) {
	return record?.nama_karyawan || record?.nama_pemohon || record?.pemohon || record?.nama || "";
}

async function notifyApplicant(record, option, note, link) {
	try {
		const applicantName = applicantNameOf(record);
		const targets = await getTargetsForRole("PEMOHON", applicantName).catch(() => []);
		const recipient = targets[0]?.username || targets[0]?.email || applicantName;
		if (!recipient) return;
		await notifyUser(recipient, {
			judul: `Status Pengajuan Cuti: ${option.shortLabel}`,
			pesan: `Pengajuan cuti Anda (${periodeText(record)}) telah diperbarui oleh HRD menjadi "${option.label}".` +
				(note ? ` Catatan HRD: ${note}` : "") +
				" Silakan cek menu Pengajuan Cuti untuk melihat detail terbaru.",
			link: link || "#pengajuan-cuti",
			manual: true
		});
	} catch (err) {
		console.warn("Gagal mengirim notifikasi status cuti:", err);
	}
}

/**
 * Terapkan status approval yang dipilih HRD.
 * @returns {Promise<{ updated: object, masterCuti: object|null, payload: object }>}
 */
export async function applyLeaveApprovalStatus({ record, status, session = null, note = "" } = {}) {
	if (!record || !record.id) throw new Error("Pengajuan tidak valid atau tidak memiliki ID.");
	const option = getLeaveApprovalOption(status);
	if (!option) throw new Error("Status approval tidak dikenal.");

	const payload = buildLeaveApprovalUpdate(record, option.value, { session, note });
	await fsUpdate(COL.DATA_PENGAJUAN, record.id, payload);

	const updated = { ...record, ...payload };
	let masterCuti = null;
	const masterId = `CUTI_${record.no_referensi || record.id}`;
	const wasApproved = /APPROVED|DISETUJUI|SETUJU/i.test(String(record.status_final || record.status || ""));

	if (payload.status_final === "APPROVED FINAL") {
		const masterPayload = buildMasterCutiFromPengajuan(updated);
		if (masterPayload) {
			try {
				await fsAdd(COL.MASTER_CUTI, masterPayload, masterPayload.id);
				masterCuti = masterPayload;
			} catch (err) {
				console.warn("Gagal menyinkronkan MASTER_CUTI dari status approval:", err);
			}
			try {
				await generateAndSaveCutiDocument(updated);
			} catch (err) {
				console.warn("Gagal membuat dokumen cuti otomatis:", err);
			}
		}
	} else if (payload.status_final === "REJECTED" || payload.status_final === "DIBATALKAN") {
		try {
			await fsUpdate(COL.MASTER_CUTI, masterId, {
				status: payload.status_final === "REJECTED" ? "REJECTED" : "CANCELLED",
				status_final: payload.status_final,
				hrd_status: payload.hrd_status,
				hrd_status_label: payload.hrd_status_label,
				hrd_status_updated_at: payload.hrd_status_updated_at
			});
		} catch (err) {
			// Dokumen master mungkin belum pernah dibuat; abaikan.
		}
	} else if (payload.status_final === "MENUNGGU" && wasApproved) {
		// Status dikembalikan ke tahap menunggu: netralkan catatan master agar
		// saldo cuti tidak tetap terpotong dari persetujuan sebelumnya.
		try {
			await fsUpdate(COL.MASTER_CUTI, masterId, {
				status: "CANCELLED",
				status_final: "DIBATALKAN",
				hrd_status: payload.hrd_status,
				hrd_status_label: payload.hrd_status_label,
				hrd_status_updated_at: payload.hrd_status_updated_at
			});
		} catch (err) {
			// Dokumen master mungkin belum pernah dibuat; abaikan.
		}
	}

	await notifyApplicant(updated, option, note, "#pengajuan-cuti");

	return { updated, masterCuti, payload };
}

function findLinkedPengajuan(allPengajuan, master) {
	const sourceId = String(master?.source_pengajuan_id || "").trim();
	const refId = String(master?.no_referensi || "").trim();
	const masterId = String(master?.id || "").trim();
	const list = Array.isArray(allPengajuan) ? allPengajuan : [];
	return list.find(p => {
		const pId = String(p?.id || "").trim();
		const pRef = String(p?.no_referensi || "").trim();
		if (sourceId && (pId === sourceId || pRef === sourceId)) return true;
		if (refId && (pId === refId || pRef === refId)) return true;
		if (masterId && (pId === masterId || pRef === masterId)) return true;
		return false;
	}) || null;
}

/**
 * Terapkan status approval langsung pada catatan MASTER_CUTI (tabel Riwayat
 * Cuti). Bila ada pengajuan sumber yang tertaut, status pengajuan ikut
 * diselaraskan agar gate rekap email tetap konsisten.
 * @returns {Promise<{ updated: object, pengajuan: object|null, payload: object }>}
 */
export async function applyMasterCutiApprovalStatus({ record, status, session = null, note = "" } = {}) {
	if (!record || !record.id) throw new Error("Data cuti tidak valid atau tidak memiliki ID.");
	const option = getLeaveApprovalOption(status);
	if (!option) throw new Error("Status approval tidak dikenal.");

	const masterPayload = buildMasterCutiApprovalUpdate(record, option.value, { session, note });
	await fsUpdate(COL.MASTER_CUTI, record.id, masterPayload);
	const updated = { ...record, ...masterPayload };

	let pengajuan = null;
	try {
		const allPengajuan = await fsGetAll(COL.DATA_PENGAJUAN);
		const linked = findLinkedPengajuan(allPengajuan, record);
		if (linked) {
			const pengajuanPayload = buildLeaveApprovalUpdate(linked, option.value, { session, note });
			await fsUpdate(COL.DATA_PENGAJUAN, linked.id, pengajuanPayload);
			pengajuan = { ...linked, ...pengajuanPayload };
		}
	} catch (err) {
		console.warn("Gagal menyelaraskan status pengajuan terkait:", err);
	}

	await notifyApplicant(updated, option, note, "#cuti");

	return { updated, pengajuan, payload: masterPayload };
}
