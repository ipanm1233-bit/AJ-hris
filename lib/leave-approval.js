/**
 * =====================================================================
 * LIB/LEAVE-APPROVAL.JS — Aturan status approval cuti (CommonJS)
 * ---------------------------------------------------------------------
 * Versi server untuk API cron. Aturannya harus selaras dengan
 * js/leave-approval.mjs yang dipakai browser. Uji paritas ada di
 * tests/leave-approval.test.mjs.
 * =====================================================================
 */

const STATUS = Object.freeze({
	UNREVIEWED: "BELUM_DIVERIFIKASI",
	PENDING_SUPERVISOR: "MENUNGGU_ATASAN",
	PENDING_HRD: "MENUNGGU_HRD",
	APPROVED: "DISETUJUI",
	REJECTED: "DITOLAK",
	CANCELLED: "DIBATALKAN"
});

const OPTIONS = Object.freeze([
	{ value: STATUS.UNREVIEWED, label: "Belum Diverifikasi HRD", shortLabel: "Belum Diverifikasi", final: false, digest: false },
	{ value: STATUS.PENDING_SUPERVISOR, label: "Menunggu Approval Atasan", shortLabel: "Menunggu Atasan", final: false, digest: true },
	{ value: STATUS.PENDING_HRD, label: "Menunggu Verifikasi HRD", shortLabel: "Menunggu HRD", final: false, digest: true },
	{ value: STATUS.APPROVED, label: "Disetujui (Final)", shortLabel: "Disetujui", final: true, digest: true },
	{ value: STATUS.REJECTED, label: "Ditolak", shortLabel: "Ditolak", final: true, digest: true },
	{ value: STATUS.CANCELLED, label: "Dibatalkan", shortLabel: "Dibatalkan", final: true, digest: true }
]);

const OPTION_BY_VALUE = Object.fromEntries(OPTIONS.map(option => [option.value, option]));

function upper(value) {
	return String(value ?? "").trim().toUpperCase();
}

function normalizedKey(value) {
	return upper(value).replace(/[\s-]+/g, "_");
}

function normalizeLeaveApprovalStatus(value) {
	const key = normalizedKey(value);
	if (!key) return "";
	if (key === STATUS.UNREVIEWED || ["UNREVIEWED", "BELUM", "BELUM_DIPROSES", "BARU"].includes(key)) {
		return STATUS.UNREVIEWED;
	}
	if (["MENUNGGU_ATASAN", "PENDING_ATASAN", "PENDING_SUPERVISOR", "ATASAN", "WAITING_SUPERVISOR"].includes(key)) {
		return STATUS.PENDING_SUPERVISOR;
	}
	if (["MENUNGGU_HRD", "PENDING_HRD", "HRD", "WAITING_HRD"].includes(key)) {
		return STATUS.PENDING_HRD;
	}
	if (["DISETUJUI", "APPROVED", "APPROVE", "APPROVED_FINAL", "SETUJU", "FINAL"].includes(key)) {
		return STATUS.APPROVED;
	}
	if (["DITOLAK", "REJECTED", "REJECT", "TOLAK"].includes(key)) {
		return STATUS.REJECTED;
	}
	if (["DIBATALKAN", "CANCELLED", "CANCELED", "CANCEL", "BATAL"].includes(key)) {
		return STATUS.CANCELLED;
	}
	return "";
}

function getLeaveApprovalOption(value) {
	return OPTION_BY_VALUE[normalizeLeaveApprovalStatus(value)] || null;
}

function isLeaveRequestRecord(record) {
	if (!record || typeof record !== "object") return false;
	const formId = upper(record.form_id);
	const tipeForm = upper(record.tipe_form);
	const namaForm = String(record.nama_form || "").toLowerCase();
	return formId === "F-ISO-CUTI" || tipeForm === "FORM_CUTI" || namaForm.includes("cuti");
}

function finalStatusText(record) {
	return upper(record?.status_final || record?.status);
}

function isFinalStatusText(status) {
	return status.includes("APPROVED") || status.includes("DISETUJUI") || status.includes("SETUJU") ||
		status.includes("REJECT") || status.includes("TOLAK") ||
		status.includes("BATAL") || status.includes("CANCEL");
}

function hasHrdApprovalUpdate(record) {
	if (!record || typeof record !== "object") return false;
	const status = normalizeLeaveApprovalStatus(record.hrd_status || record.hrd_approval_status);
	return Boolean(status) && status !== STATUS.UNREVIEWED;
}

function getLeaveApprovalStatus(record) {
	if (!record || typeof record !== "object") return STATUS.UNREVIEWED;

	const finalStatus = finalStatusText(record);
	if (finalStatus.includes("APPROVED") || finalStatus.includes("DISETUJUI") || finalStatus.includes("SETUJU")) return STATUS.APPROVED;
	if (finalStatus.includes("REJECT") || finalStatus.includes("TOLAK")) return STATUS.REJECTED;
	if (finalStatus.includes("BATAL") || finalStatus.includes("CANCEL")) return STATUS.CANCELLED;

	const explicit = normalizeLeaveApprovalStatus(record.hrd_status || record.hrd_approval_status);
	if (explicit) return explicit;

	const steps = Array.isArray(record.approval_steps) ? record.approval_steps : [];
	const pendingIndex = steps.findIndex(step => upper(step) === "PENDING");
	if (pendingIndex > 0) return STATUS.PENDING_HRD;
	if (pendingIndex === 0) return STATUS.PENDING_SUPERVISOR;
	if (steps.length > 0 && steps.every(step => upper(step) === "APPROVE")) return STATUS.APPROVED;
	return STATUS.UNREVIEWED;
}

function isLeaveApprovalVerified(record) {
	if (!record || typeof record !== "object") return false;
	if (hasHrdApprovalUpdate(record)) return true;
	if (isFinalStatusText(finalStatusText(record))) return true;
	const option = getLeaveApprovalOption(getLeaveApprovalStatus(record));
	return Boolean(option?.final);
}

function wibDateKey(value) {
	if (value === null || value === undefined || value === "") return "";
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
	}
	let date = null;
	if (value && typeof value.toDate === "function") date = value.toDate();
	else if (value && typeof value === "object" && Number.isFinite(value.seconds)) date = new Date(value.seconds * 1000);
	else if (value instanceof Date) date = value;
	else date = new Date(value);
	if (!date || Number.isNaN(date.getTime())) return "";
	return new Intl.DateTimeFormat("en-CA", {
		timeZone: "Asia/Jakarta",
		year: "numeric",
		month: "2-digit",
		day: "2-digit"
	}).format(date);
}

function isEligibleForLeaveDigest(record, targetDate = new Date()) {
	if (!isLeaveRequestRecord(record)) return false;
	if (!isLeaveApprovalVerified(record)) return false;
	const option = getLeaveApprovalOption(getLeaveApprovalStatus(record));
	if (!option?.digest) return false;

	const targetKey = wibDateKey(targetDate);
	if (!targetKey) return false;
	const updatedKey = wibDateKey(record.hrd_status_updated_at || record.hrd_status_updatedAt);
	if (updatedKey) return updatedKey === targetKey;

	const submittedKey = wibDateKey(record.tgl || record.createdAt || record.created_at || record.tanggal_pengajuan);
	return submittedKey === targetKey;
}

function getLeaveApprovalLabel(record) {
	return getLeaveApprovalOption(getLeaveApprovalStatus(record))?.label || "";
}

module.exports = {
	LEAVE_APPROVAL_STATUS: STATUS,
	LEAVE_APPROVAL_OPTIONS: OPTIONS,
	normalizeLeaveApprovalStatus,
	getLeaveApprovalOption,
	getLeaveApprovalStatus,
	getLeaveApprovalLabel,
	hasHrdApprovalUpdate,
	isLeaveRequestRecord,
	isLeaveApprovalVerified,
	isEligibleForLeaveDigest,
	wibDateKey
};
