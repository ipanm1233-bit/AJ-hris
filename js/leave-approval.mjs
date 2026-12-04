/**
 * =====================================================================
 * LEAVE-APPROVAL.MJS — Status Approval Cuti yang Dikelola HRD
 * ---------------------------------------------------------------------
 * Modul murni (tanpa akses Firebase/DOM) untuk:
 *  - daftar status approval yang bisa dipilih HRD,
 *  - normalisasi & inferensi status dari data pengajuan lama,
 *  - deteksi pengajuan cuti yang sudah lewat tanggal tetapi belum final,
 *  - aturan kapan pengajuan boleh masuk email rekap cuti,
 *  - payload pembaruan status dan pembentukan catatan Master Cuti.
 * =====================================================================
 */

export const LEAVE_APPROVAL_STATUS = Object.freeze({
	UNREVIEWED: "BELUM_DIVERIFIKASI",
	PENDING_SUPERVISOR: "MENUNGGU_ATASAN",
	PENDING_HRD: "MENUNGGU_HRD",
	APPROVED: "DISETUJUI",
	REJECTED: "DITOLAK",
	CANCELLED: "DIBATALKAN"
});

/**
 * Opsi dropdown. `digest` menentukan apakah status ini sudah dianggap
 * "diverifikasi HRD" sehingga boleh masuk email rekap pengajuan cuti.
 */
export const LEAVE_APPROVAL_OPTIONS = Object.freeze([
	{
		value: LEAVE_APPROVAL_STATUS.UNREVIEWED,
		label: "Belum Diverifikasi HRD",
		shortLabel: "Belum Diverifikasi",
		tone: "slate",
		final: false,
		digest: false
	},
	{
		value: LEAVE_APPROVAL_STATUS.PENDING_SUPERVISOR,
		label: "Menunggu Approval Atasan",
		shortLabel: "Menunggu Atasan",
		tone: "amber",
		final: false,
		digest: true
	},
	{
		value: LEAVE_APPROVAL_STATUS.PENDING_HRD,
		label: "Menunggu Verifikasi HRD",
		shortLabel: "Menunggu HRD",
		tone: "amber",
		final: false,
		digest: true
	},
	{
		value: LEAVE_APPROVAL_STATUS.APPROVED,
		label: "Disetujui (Final)",
		shortLabel: "Disetujui",
		tone: "green",
		final: true,
		digest: true
	},
	{
		value: LEAVE_APPROVAL_STATUS.REJECTED,
		label: "Ditolak",
		shortLabel: "Ditolak",
		tone: "red",
		final: true,
		digest: true
	},
	{
		value: LEAVE_APPROVAL_STATUS.CANCELLED,
		label: "Dibatalkan",
		shortLabel: "Dibatalkan",
		tone: "slate",
		final: true,
		digest: true
	}
]);

const OPTION_BY_VALUE = Object.fromEntries(LEAVE_APPROVAL_OPTIONS.map(option => [option.value, option]));
const MONTHS_ID = [
	"Januari", "Februari", "Maret", "April", "Mei", "Juni",
	"Juli", "Agustus", "September", "Oktober", "November", "Desember"
];

function upper(value) {
	return String(value ?? "").trim().toUpperCase();
}

function normalizedKey(value) {
	return upper(value).replace(/[\s-]+/g, "_");
}

/** Ubah berbagai penulisan status menjadi kode status standar. */
export function normalizeLeaveApprovalStatus(value) {
	const key = normalizedKey(value);
	if (!key) return "";
	if (key === LEAVE_APPROVAL_STATUS.UNREVIEWED || ["UNREVIEWED", "BELUM", "BELUM_DIPROSES", "BARU"].includes(key)) {
		return LEAVE_APPROVAL_STATUS.UNREVIEWED;
	}
	if (["MENUNGGU_ATASAN", "PENDING_ATASAN", "PENDING_SUPERVISOR", "ATASAN", "WAITING_SUPERVISOR"].includes(key)) {
		return LEAVE_APPROVAL_STATUS.PENDING_SUPERVISOR;
	}
	if (["MENUNGGU_HRD", "PENDING_HRD", "HRD", "WAITING_HRD"].includes(key)) {
		return LEAVE_APPROVAL_STATUS.PENDING_HRD;
	}
	if (["DISETUJUI", "APPROVED", "APPROVE", "APPROVED_FINAL", "SETUJU", "FINAL"].includes(key)) {
		return LEAVE_APPROVAL_STATUS.APPROVED;
	}
	if (["DITOLAK", "REJECTED", "REJECT", "TOLAK"].includes(key)) {
		return LEAVE_APPROVAL_STATUS.REJECTED;
	}
	if (["DIBATALKAN", "CANCELLED", "CANCELED", "CANCEL", "BATAL"].includes(key)) {
		return LEAVE_APPROVAL_STATUS.CANCELLED;
	}
	return "";
}

export function getLeaveApprovalOption(value) {
	const status = normalizeLeaveApprovalStatus(value);
	return OPTION_BY_VALUE[status] || null;
}

export function isLeaveRequestRecord(record) {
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

/** Status final yang tidak perlu di-follow-up lagi. */
export function isLeaveApprovalFinal(value) {
	if (value && typeof value === "object") {
		if (isFinalStatusText(finalStatusText(value))) return true;
	}
	const status = value && typeof value === "object" ? getLeaveApprovalStatus(value) : normalizeLeaveApprovalStatus(value);
	const option = getLeaveApprovalOption(status);
	return Boolean(option?.final);
}

export function hasHrdApprovalUpdate(record) {
	if (!record || typeof record !== "object") return false;
	const status = normalizeLeaveApprovalStatus(record.hrd_status || record.hrd_approval_status);
	return Boolean(status) && status !== LEAVE_APPROVAL_STATUS.UNREVIEWED;
}

/**
 * Pengajuan dianggap sudah "diverifikasi" untuk keperluan rekap bila HRD
 * sudah pernah mengubah statusnya, ATAU statusnya memang sudah final
 * (data lama yang disetujui lewat alur approval biasa). Pengajuan yang masih
 * menunggu atasan / HRD tanpa pembaruan HRD TIDAK lolos.
 */
export function isLeaveApprovalVerified(record) {
	if (!record || typeof record !== "object") return false;
	if (hasHrdApprovalUpdate(record)) return true;
	if (isFinalStatusText(finalStatusText(record))) return true;
	const option = getLeaveApprovalOption(getLeaveApprovalStatus(record));
	return Boolean(option?.final);
}

/**
 * Status yang ditampilkan di dropdown. Status final pada status_final
 * diprioritaskan agar data yang sudah diproses lewat alur approval tidak
 * terlihat menggantung karena metadata hrd_status lama. Setelah itu pakai
 * status yang diisi HRD, lalu infer dari approval_steps.
 */
export function getLeaveApprovalStatus(record) {
	if (!record || typeof record !== "object") return LEAVE_APPROVAL_STATUS.UNREVIEWED;

	const finalStatus = finalStatusText(record);
	if (finalStatus.includes("APPROVED") || finalStatus.includes("DISETUJUI") || finalStatus.includes("SETUJU")) {
		return LEAVE_APPROVAL_STATUS.APPROVED;
	}
	if (finalStatus.includes("REJECT") || finalStatus.includes("TOLAK")) {
		return LEAVE_APPROVAL_STATUS.REJECTED;
	}
	if (finalStatus.includes("BATAL") || finalStatus.includes("CANCEL")) {
		return LEAVE_APPROVAL_STATUS.CANCELLED;
	}

	const explicit = normalizeLeaveApprovalStatus(record.hrd_status || record.hrd_approval_status);
	if (explicit) return explicit;

	const steps = Array.isArray(record.approval_steps) ? record.approval_steps : [];
	const pendingIndex = steps.findIndex(step => upper(step) === "PENDING");
	if (pendingIndex > 0) return LEAVE_APPROVAL_STATUS.PENDING_HRD;
	if (pendingIndex === 0) return LEAVE_APPROVAL_STATUS.PENDING_SUPERVISOR;
	if (steps.length > 0 && steps.every(step => upper(step) === "APPROVE")) {
		return LEAVE_APPROVAL_STATUS.APPROVED;
	}
	return LEAVE_APPROVAL_STATUS.UNREVIEWED;
}

/** Tanggal dalam zona waktu Asia/Jakarta, format YYYY-MM-DD. */
export function leaveApprovalDateKey(value) {
	if (value === null || value === undefined || value === "") return "";
	if (typeof value === "string") {
		const trimmed = value.trim();
		// Hanya string tanggal murni yang boleh dipotong langsung. Timestamp ISO
		// harus dikonversi ke zona Asia/Jakarta agar tidak bergeser satu hari.
		if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
	}
	let date = null;
	if (value && typeof value.toDate === "function") {
		date = value.toDate();
	} else if (value && typeof value === "object" && Number.isFinite(value.seconds)) {
		date = new Date(value.seconds * 1000);
	} else if (value instanceof Date) {
		date = value;
	} else {
		date = new Date(value);
	}
	if (!date || Number.isNaN(date.getTime())) return "";
	return new Intl.DateTimeFormat("en-CA", {
		timeZone: "Asia/Jakarta",
		year: "numeric",
		month: "2-digit",
		day: "2-digit"
	}).format(date);
}

function startDateKey(record) {
	const detail = record?.detail || {};
	return leaveApprovalDateKey(
		record?.tanggal_mulai ||
		record?.tgl_mulai ||
		detail.tanggal_mulai ||
		detail.tgl_mulai ||
		record?.tanggal ||
		record?.tgl
	);
}

function endDateKey(record) {
	const detail = record?.detail || {};
	return leaveApprovalDateKey(
		record?.tanggal_selesai ||
		record?.tgl_selesai ||
		detail.tanggal_akhir ||
		detail.tanggal_selesai ||
		startDateKey(record)
	);
}

export function formatLeaveApprovalDate(value) {
	const key = leaveApprovalDateKey(value);
	if (!key) return "-";
	const [year, month, day] = key.split("-").map(Number);
	return `${day} ${MONTHS_ID[month - 1] || month} ${year}`;
}

function dateKeyToUtc(key) {
	if (!key) return null;
	const [year, month, day] = key.split("-").map(Number);
	if (!year || !month || !day) return null;
	return Date.UTC(year, month - 1, day);
}

/**
 * Pengajuan dianggap terlambat bila tanggal mulai cuti sudah lewat dan
 * status approval belum final. Inilah daftar yang muncul di dashboard HRD.
 */
export function isLeaveApprovalOverdue(record, today = new Date()) {
	if (!isLeaveRequestRecord(record)) return false;
	if (isLeaveApprovalFinal(record)) return false;
	const start = startDateKey(record);
	const todayKey = leaveApprovalDateKey(today);
	if (!start || !todayKey) return false;
	return start < todayKey;
}

export function leaveApprovalOverdueDays(record, today = new Date()) {
	const start = startDateKey(record);
	const todayKey = leaveApprovalDateKey(today);
	const startUtc = dateKeyToUtc(start);
	const todayUtc = dateKeyToUtc(todayKey);
	if (startUtc === null || todayUtc === null) return 0;
	return Math.max(0, Math.round((todayUtc - startUtc) / 86400000));
}

/**
 * Email rekap hanya boleh memuat pengajuan yang sudah diperbarui HRD.
 * Bila status diubah hari ini, pengajuan lama ikut masuk rekap hari ini.
 */
export function isEligibleForLeaveDigest(record, targetDate = new Date()) {
	if (!isLeaveRequestRecord(record)) return false;
	if (!isLeaveApprovalVerified(record)) return false;
	const option = getLeaveApprovalOption(getLeaveApprovalStatus(record));
	if (!option?.digest) return false;

	const targetKey = leaveApprovalDateKey(targetDate);
	if (!targetKey) return false;
	const updatedKey = leaveApprovalDateKey(record.hrd_status_updated_at || record.hrd_status_updatedAt);
	if (updatedKey) return updatedKey === targetKey;

	const submittedKey = leaveApprovalDateKey(record.tgl || record.createdAt || record.created_at || record.tanggal_pengajuan);
	return submittedKey === targetKey;
}

function buildApprovalSteps(flow, mode) {
	const steps = Array.isArray(flow) && flow.length > 0 ? flow : ["ATASAN", "HRD"];
	if (mode === "pending-supervisor") return steps.map(() => "PENDING");
	if (mode === "pending-hrd") return steps.map((_, index) => (index === steps.length - 1 ? "PENDING" : "APPROVE"));
	if (mode === "approved") return steps.map(() => "APPROVE");
	if (mode === "rejected") return steps.map(() => "REJECT");
	if (mode === "cancelled") return steps.map(() => "CANCEL");
	return steps.map(() => "PENDING");
}

/**
 * Payload untuk fsUpdate(DATA_PENGAJUAN). Tidak mengubah status_final bila
 * HRD memilih "Belum Diverifikasi" agar data lama tidak rusak.
 */
export function buildLeaveApprovalUpdate(record, statusValue, { session = null, note = "", now = new Date() } = {}) {
	if (!record || typeof record !== "object") throw new Error("Data pengajuan tidak valid");
	const status = normalizeLeaveApprovalStatus(statusValue);
	if (!status) throw new Error("Status approval tidak dikenal");
	const option = getLeaveApprovalOption(status);
	const nowIso = now instanceof Date ? now.toISOString() : String(now || new Date().toISOString());
	const actor = session?.nama || session?.username || "HRD";

	const payload = {
		hrd_status: status,
		hrd_status_label: option.label,
		hrd_status_short_label: option.shortLabel,
		hrd_status_note: String(note || "").trim() || null,
		hrd_status_updated_at: nowIso,
		hrd_status_updated_by: actor
	};

	if (status === LEAVE_APPROVAL_STATUS.UNREVIEWED) return payload;

	const flow = Array.isArray(record.approval_flow) && record.approval_flow.length > 0
		? record.approval_flow
		: ["ATASAN", "HRD"];

	if (status === LEAVE_APPROVAL_STATUS.PENDING_SUPERVISOR) {
		payload.approval_steps = buildApprovalSteps(flow, "pending-supervisor");
		payload.status_final = "MENUNGGU";
	} else if (status === LEAVE_APPROVAL_STATUS.PENDING_HRD) {
		payload.approval_steps = buildApprovalSteps(flow, "pending-hrd");
		payload.status_final = "MENUNGGU";
	} else if (status === LEAVE_APPROVAL_STATUS.APPROVED) {
		payload.approval_steps = buildApprovalSteps(flow, "approved");
		payload.status_final = "APPROVED FINAL";
	} else if (status === LEAVE_APPROVAL_STATUS.REJECTED) {
		payload.approval_steps = buildApprovalSteps(flow, "rejected");
		payload.status_final = "REJECTED";
	} else if (status === LEAVE_APPROVAL_STATUS.CANCELLED) {
		payload.approval_steps = buildApprovalSteps(flow, "cancelled");
		payload.status_final = "DIBATALKAN";
	}

	if (payload.status_final) {
		payload.notification_status = "TERKIRIM_OTOMATIS";
		const history = Array.isArray(record.catatan_penolakan) ? [...record.catatan_penolakan] : [];
		history.push(`[${actor} - STATUS ${option.shortLabel}]: ${String(note || "").trim() || "diperbarui via HRIS"}`);
		payload.catatan_penolakan = history;
	}

	return payload;
}

/**
 * Payload untuk fsUpdate(MASTER_CUTI) saat HRD mengubah status langsung dari
 * tabel Riwayat Cuti. Menjaga status_final/status tetap konsisten dengan
 * pilihan dropdown sehingga saldo cuti dan rekap ikut menyesuaikan.
 */
export function buildMasterCutiApprovalUpdate(record, statusValue, { session = null, note = "", now = new Date() } = {}) {
	if (!record || typeof record !== "object") throw new Error("Data cuti tidak valid");
	const status = normalizeLeaveApprovalStatus(statusValue);
	if (!status) throw new Error("Status approval tidak dikenal");
	const option = getLeaveApprovalOption(status);
	const nowIso = now instanceof Date ? now.toISOString() : String(now || new Date().toISOString());
	const actor = session?.nama || session?.username || "HRD";

	const payload = {
		hrd_status: status,
		hrd_status_label: option.label,
		hrd_status_short_label: option.shortLabel,
		hrd_status_note: String(note || "").trim() || null,
		hrd_status_updated_at: nowIso,
		hrd_status_updated_by: actor
	};

	if (status === LEAVE_APPROVAL_STATUS.UNREVIEWED) return payload;

	if (status === LEAVE_APPROVAL_STATUS.PENDING_SUPERVISOR || status === LEAVE_APPROVAL_STATUS.PENDING_HRD) {
		payload.status = "MENUNGGU";
		payload.status_final = "MENUNGGU";
	} else if (status === LEAVE_APPROVAL_STATUS.APPROVED) {
		payload.status = "APPROVED";
		payload.status_final = "APPROVED FINAL";
	} else if (status === LEAVE_APPROVAL_STATUS.REJECTED) {
		payload.status = "REJECTED";
		payload.status_final = "REJECTED";
	} else if (status === LEAVE_APPROVAL_STATUS.CANCELLED) {
		payload.status = "CANCELLED";
		payload.status_final = "DIBATALKAN";
	}

	return payload;
}

function derivePotongJatah(record, jenisCuti) {
	const explicit = String(record.potong_jatah || "").trim();
	if (explicit) return explicit;
	const detail = record.detail || {};
	if (record.is_potong_gaji || record.potong_gaji || detail.is_potong_gaji || detail.potong_gaji) return "Potong Gaji";
	const lower = String(jenisCuti || "").toLowerCase();
	if ((lower.includes("melahirkan") || lower.includes("persalinan")) &&
		!lower.includes("istri") && !lower.includes("suami") && !lower.includes("pendampingan")) {
		return "Tidak Dipotong";
	}
	if (lower.includes("sakit") && lower.includes("dokter")) return "Tidak Dipotong";
	if (lower.includes("khusus")) return "Khusus";
	if (lower.includes("akumulasi") || lower.includes("cuti sisa") || lower.startsWith("cs")) return "Akumulasi";
	if (lower.includes("potong gaji") || lower.startsWith("c-")) return "Potong Gaji";
	if (lower.includes("dinas") || lower.includes("cuti besar") || lower.startsWith("c-besar")) return "Tidak Dipotong";
	return "Tahunan";
}

/**
 * Bentuk catatan MASTER_CUTI dari pengajuan yang disetujui HRD. Dipakai agar
 * perubahan status lewat dropdown langsung memperbarui saldo cuti.
 */
export function buildMasterCutiFromPengajuan(record) {
	if (!isLeaveRequestRecord(record)) return null;
	const detail = record.detail || {};
	const jenisCuti = detail.jenis_cuti || record.kategori_cuti || record.jenis_cuti || record.type_cuti || "C - Cuti Tahunan";
	const start = startDateKey(record);
	const end = endDateKey(record) || start;
	const startUtc = dateKeyToUtc(start);
	const endUtc = dateKeyToUtc(end);
	const calendarDays = startUtc !== null && endUtc !== null && endUtc >= startUtc
		? Math.round((endUtc - startUtc) / 86400000) + 1
		: 0;
	const explicitDays = Number(detail.jumlah_hari ?? record.jumlah_hari ?? record.count);
	const multiplier = Number.isFinite(explicitDays) && explicitDays > 0 ? explicitDays : (calendarDays || 1);
	const isHalfDay = Boolean(
		record.isHalfDay || record.is_half_day || detail.isHalfDay || detail.is_half_day ||
		multiplier === 0.5
	);
	const count = isHalfDay ? 0.5 : multiplier;
	const potongJatah = derivePotongJatah(record, jenisCuti);
	const lower = String(jenisCuti).toLowerCase();
	const isMaternity = Boolean(
		record.is_maternity || detail.is_maternity ||
		((lower.includes("melahirkan") || lower.includes("persalinan")) &&
			!lower.includes("istri") && !lower.includes("suami") && !lower.includes("pendampingan"))
	);
	const isAlpha = Boolean(record.is_alfa || detail.is_alfa || /\balfa\b|mangkir/.test(lower));
	const year = start ? Number(start.slice(0, 4)) : new Date().getFullYear();
	const monthIndex = start ? Number(start.slice(5, 7)) - 1 : new Date().getMonth();

	return {
		id: `CUTI_${record.no_referensi || record.id}`,
		source_pengajuan_id: record.id || null,
		no_referensi: record.no_referensi || record.id || null,
		tanggal: start || record.tgl || "",
		tanggal_selesai: end || start || "",
		nama_karyawan: record.nama_pemohon || record.pemohon || record.nama || "Karyawan",
		nik: record.nik_pemohon || record.nik || "-",
		cabang: record.cabang || detail.cabang || "-",
		jabatan: record.jabatan || detail.jabatan || "-",
		type_cuti: jenisCuti,
		jenis_cuti: jenisCuti,
		potong_jatah: potongJatah,
		isHalfDay,
		is_half_day: isHalfDay,
		tipe_hari: isHalfDay ? "Setengah Hari" : "Hari Penuh",
		is_potong_gaji: potongJatah === "Potong Gaji",
		potong_gaji_hari: potongJatah === "Potong Gaji" ? count : 0,
		payroll_consent: Boolean(record.payroll_consent || detail.payroll_consent),
		payroll_consent_at: record.payroll_consent_at || detail.payroll_consent_at || null,
		is_alfa: isAlpha,
		alpha_days: isAlpha ? count : 0,
		discipline_impact: isAlpha,
		salary_deduction_review_required: isAlpha,
		keterangan_cuti: detail.alasan || detail.keterangan || record.alasan || record.keterangan || "",
		count,
		jumlah_hari: count,
		is_maternity: isMaternity,
		rencana_kembali_kerja: detail.rencana_kembali_kerja || record.rencana_kembali_kerja || null,
		status: "APPROVED",
		status_final: "APPROVED FINAL",
		tahun: year,
		bulan: MONTHS_ID[monthIndex] || ""
	};
}

/** Pesan WhatsApp untuk follow-up progres approval. */
export function buildLeaveFollowupMessage(record, statusOverride = null) {
	if (!record) return "";
	const nama = record.nama_pemohon || record.pemohon || record.nama || "Karyawan";
	const jenis = record.kategori_cuti || record.jenis_cuti || record.detail?.jenis_cuti || "Cuti";
	const start = record.tanggal_mulai || record.detail?.tanggal_mulai || record.tgl || "";
	const end = record.tanggal_selesai || record.detail?.tanggal_akhir || "";
	const periode = start
		? `${formatLeaveApprovalDate(start)}${end && end !== start ? ` s/d ${formatLeaveApprovalDate(end)}` : ""}`
		: "-";
	const status = getLeaveApprovalOption(statusOverride || getLeaveApprovalStatus(record));
	return `Halo ${nama}, kami dari HRD CV Andela Jaya ingin menindaklanjuti pengajuan ${jenis} Anda untuk periode ${periode}. ` +
		`Status approval saat ini: ${status?.label || "Belum Diverifikasi HRD"}. ` +
		`Mohon konfirmasi progres persetujuan atasan agar dapat segera kami proses di HRIS. Terima kasih.`;
}
