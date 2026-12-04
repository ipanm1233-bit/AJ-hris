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
	fsUpdate,
	generateAndSaveCutiDocument,
	getTargetsForRole,
	notifyUser
} from "./utils.js";
import {
	buildLeaveApprovalUpdate,
	buildMasterCutiFromPengajuan,
	getLeaveApprovalOption
} from "./leave-approval.mjs";

function periodeText(record) {
	const detail = record?.detail || {};
	const start = record?.tanggal_mulai || detail.tanggal_mulai || record?.tgl || "";
	const end = record?.tanggal_selesai || detail.tanggal_akhir || start;
	return start ? `${start}${end && end !== start ? ` s/d ${end}` : ""}` : "-";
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

	try {
		const applicantName = updated.nama_pemohon || updated.pemohon || updated.nama || "";
		const targets = await getTargetsForRole("PEMOHON", applicantName).catch(() => []);
		const recipient = targets[0]?.username || targets[0]?.email || applicantName;
		await notifyUser(recipient, {
			judul: `Status Pengajuan Cuti: ${option.shortLabel}`,
			pesan: `Pengajuan cuti Anda (${periodeText(updated)}) telah diperbarui oleh HRD menjadi "${option.label}".` +
				(note ? ` Catatan HRD: ${note}` : "") +
				" Silakan cek menu Pengajuan Cuti untuk melihat detail terbaru.",
			link: "#pengajuan-cuti",
			manual: true
		});
	} catch (err) {
		console.warn("Gagal mengirim notifikasi status cuti:", err);
	}

	return { updated, masterCuti, payload };
}
