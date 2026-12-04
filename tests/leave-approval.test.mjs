import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const serverLeaveApproval = require("../lib/leave-approval.js");

import {
	LEAVE_APPROVAL_STATUS,
	buildLeaveApprovalUpdate,
	buildLeaveFollowupMessage,
	buildMasterCutiApprovalUpdate,
	buildMasterCutiFromPengajuan,
	getLeaveApprovalOption,
	getLeaveApprovalStatus,
	hasHrdApprovalUpdate,
	isEligibleForLeaveDigest,
	isLeaveApprovalFinal,
	isLeaveApprovalOverdue,
	isLeaveApprovalVerified,
	isLeaveRequestRecord,
	leaveApprovalDateKey,
	leaveApprovalOverdueDays,
	normalizeLeaveApprovalStatus
} from "../js/leave-approval.mjs";

function leaveRecord(overrides = {}) {
	return {
		id: "PENGAJUAN_1",
		no_referensi: "CUTI-001",
		form_id: "F-ISO-CUTI",
		tipe_form: "FORM_CUTI",
		nama_form: "Pengajuan Cuti Karyawan",
		nama_pemohon: "Siti Aminah",
		nik_pemohon: "1001",
		cabang: "Cirebon",
		tgl: "2026-09-10",
		tanggal_mulai: "2026-09-10",
		tanggal_selesai: "2026-09-11",
		jumlah_hari: 2,
		kategori_cuti: "C - Cuti Tahunan",
		detail: { jenis_cuti: "C - Cuti Tahunan", jumlah_hari: 2 },
		approval_flow: ["ATASAN", "HRD"],
		approval_steps: ["PENDING", "PENDING"],
		status_final: "MENUNGGU",
		...overrides
	};
}

test("tanggal update ISO dikonversi ke zona Jakarta tanpa bergeser hari", () => {
	assert.equal(leaveApprovalDateKey("2026-09-10"), "2026-09-10");
	assert.equal(leaveApprovalDateKey("2026-09-10T18:00:00.000Z"), "2026-09-11");
	assert.equal(leaveApprovalDateKey("2026-09-10T03:00:00.000Z"), "2026-09-10");
});

test("normalisasi status approval menerima berbagai penulisan", () => {	assert.equal(normalizeLeaveApprovalStatus("APPROVED FINAL"), LEAVE_APPROVAL_STATUS.APPROVED);
	assert.equal(normalizeLeaveApprovalStatus("menunggu hrd"), LEAVE_APPROVAL_STATUS.PENDING_HRD);
	assert.equal(normalizeLeaveApprovalStatus("Menunggu Atasan"), LEAVE_APPROVAL_STATUS.PENDING_SUPERVISOR);
	assert.equal(normalizeLeaveApprovalStatus("DITOLAK"), LEAVE_APPROVAL_STATUS.REJECTED);
	assert.equal(normalizeLeaveApprovalStatus(""), "");
	assert.equal(getLeaveApprovalOption("APPROVED")?.final, true);
});

test("status diturunkan dari status_final atau approval_steps lama", () => {
	assert.equal(getLeaveApprovalStatus(leaveRecord()), LEAVE_APPROVAL_STATUS.PENDING_SUPERVISOR);
	assert.equal(
		getLeaveApprovalStatus(leaveRecord({ approval_steps: ["APPROVE", "PENDING"] })),
		LEAVE_APPROVAL_STATUS.PENDING_HRD
	);
	assert.equal(
		getLeaveApprovalStatus(leaveRecord({ approval_steps: ["APPROVE", "APPROVE"], status_final: "APPROVED FINAL" })),
		LEAVE_APPROVAL_STATUS.APPROVED
	);
	assert.equal(getLeaveApprovalStatus({ hrd_status: "DISETUJUI" }), LEAVE_APPROVAL_STATUS.APPROVED);
});

test("pengajuan yang tanggalnya lewat dan belum final masuk daftar follow-up", () => {
	const overdue = leaveRecord({ tanggal_mulai: "2026-09-01", tanggal_selesai: "2026-09-02" });
	assert.equal(isLeaveRequestRecord(overdue), true);
	assert.equal(isLeaveApprovalOverdue(overdue, "2026-09-10"), true);
	assert.equal(leaveApprovalOverdueDays(overdue, "2026-09-10"), 9);

	const approved = leaveRecord({
		tanggal_mulai: "2026-09-01",
		status_final: "APPROVED FINAL",
		approval_steps: ["APPROVE", "APPROVE"]
	});
	assert.equal(isLeaveApprovalFinal(approved), true);
	assert.equal(isLeaveApprovalOverdue(approved, "2026-09-10"), false);

	const future = leaveRecord({ tanggal_mulai: "2026-09-20", tanggal_selesai: "2026-09-21" });
	assert.equal(isLeaveApprovalOverdue(future, "2026-09-10"), false);
});

test("rekap email menahan pengajuan yang belum diperbarui HRD", () => {
	const pendingSupervisor = leaveRecord({ tgl: "2026-09-10" });
	assert.equal(isEligibleForLeaveDigest(pendingSupervisor, "2026-09-10"), false);
	assert.equal(isLeaveApprovalVerified(pendingSupervisor), false);

	const pendingHrd = leaveRecord({
		tgl: "2026-09-10",
		approval_steps: ["APPROVE", "PENDING"],
		status_final: "MENUNGGU"
	});
	assert.equal(isEligibleForLeaveDigest(pendingHrd, "2026-09-10"), false);

	const verified = leaveRecord({
		tgl: "2026-09-10",
		hrd_status: "MENUNGGU_ATASAN",
		hrd_status_updated_at: "2026-09-10T03:00:00Z"
	});
	assert.equal(hasHrdApprovalUpdate(verified), true);
	assert.equal(isEligibleForLeaveDigest(verified, "2026-09-10"), true);

	const legacyApproved = leaveRecord({
		tgl: "2026-09-10",
		status_final: "APPROVED FINAL",
		approval_steps: ["APPROVE", "APPROVE"]
	});
	assert.equal(isEligibleForLeaveDigest(legacyApproved, "2026-09-10"), true);
	assert.equal(isEligibleForLeaveDigest(legacyApproved, "2026-09-11"), false);

	// Metadata hrd_status lama tidak boleh membuat pengajuan yang sudah final
	// terlihat menggantung atau muncul lagi di antrean follow-up.
	const staleMetadata = leaveRecord({
		tgl: "2026-09-10",
		tanggal_mulai: "2026-09-01",
		status_final: "APPROVED FINAL",
		approval_steps: ["APPROVE", "APPROVE"],
		hrd_status: "MENUNGGU_ATASAN"
	});
	assert.equal(getLeaveApprovalStatus(staleMetadata), LEAVE_APPROVAL_STATUS.APPROVED);
	assert.equal(isLeaveApprovalFinal(staleMetadata), true);
	assert.equal(isLeaveApprovalOverdue(staleMetadata, "2026-09-10"), false);
	assert.equal(isEligibleForLeaveDigest(staleMetadata, "2026-09-10"), true);

	assert.equal(isEligibleForLeaveDigest({ form_id: "F-ISO-IZIN", tgl: "2026-09-10" }, "2026-09-10"), false);
});

test("payload perubahan status menyimpan audit dan menyelaraskan status_final", () => {
	const record = leaveRecord();
	const approved = buildLeaveApprovalUpdate(record, "DISETUJUI", {
		session: { nama: "HRD Andela" },
		note: "Berkas lengkap",
		now: new Date("2026-09-10T03:00:00Z")
	});
	assert.equal(approved.hrd_status, LEAVE_APPROVAL_STATUS.APPROVED);
	assert.equal(approved.hrd_status_updated_by, "HRD Andela");
	assert.equal(approved.hrd_status_note, "Berkas lengkap");
	assert.equal(approved.status_final, "APPROVED FINAL");
	assert.deepEqual(approved.approval_steps, ["APPROVE", "APPROVE"]);

	const pending = buildLeaveApprovalUpdate(record, "MENUNGGU_HRD", {
		session: { nama: "HRD Andela" },
		now: new Date("2026-09-10T03:00:00Z")
	});
	assert.equal(pending.hrd_status, LEAVE_APPROVAL_STATUS.PENDING_HRD);
	assert.equal(pending.status_final, "MENUNGGU");
	assert.deepEqual(pending.approval_steps, ["APPROVE", "PENDING"]);

	const unreviewed = buildLeaveApprovalUpdate(record, "BELUM_DIVERIFIKASI", {
		session: { nama: "HRD Andela" }
	});
	assert.equal(unreviewed.hrd_status, LEAVE_APPROVAL_STATUS.UNREVIEWED);
	assert.equal("status_final" in unreviewed, false);
});

test("perubahan status dari Riwayat Cuti menyelaraskan status MASTER_CUTI", () => {
	const master = {
		id: "CUTI_CUTI-001",
		nama_karyawan: "Siti Aminah",
		tanggal: "2026-09-10",
		tanggal_selesai: "2026-09-11",
		status: "APPROVED",
		status_final: "APPROVED FINAL"
	};

	const rejected = buildMasterCutiApprovalUpdate(master, "DITOLAK", {
		session: { nama: "HRD Andela" },
		note: "Bentrok jadwal",
		now: new Date("2026-09-10T03:00:00Z")
	});
	assert.equal(rejected.hrd_status, LEAVE_APPROVAL_STATUS.REJECTED);
	assert.equal(rejected.hrd_status_updated_by, "HRD Andela");
	assert.equal(rejected.hrd_status_note, "Bentrok jadwal");
	assert.equal(rejected.status, "REJECTED");
	assert.equal(rejected.status_final, "REJECTED");

	const pending = buildMasterCutiApprovalUpdate(master, "MENUNGGU_HRD");
	assert.equal(pending.status, "MENUNGGU");
	assert.equal(pending.status_final, "MENUNGGU");

	const approved = buildMasterCutiApprovalUpdate(master, "DISETUJUI");
	assert.equal(approved.status, "APPROVED");
	assert.equal(approved.status_final, "APPROVED FINAL");
	assert.equal(getLeaveApprovalStatus({ ...master, ...approved }), LEAVE_APPROVAL_STATUS.APPROVED);

	const cancelled = buildMasterCutiApprovalUpdate(master, "DIBATALKAN");
	assert.equal(cancelled.status, "CANCELLED");
	assert.equal(cancelled.status_final, "DIBATALKAN");
});

test("catatan MASTER_CUTI mengikuti jenis cuti, termasuk cuti melahirkan", () => {
	const maternity = leaveRecord({
		kategori_cuti: "CM - Cuti Melahirkan",
		detail: { jenis_cuti: "CM - Cuti Melahirkan", jumlah_hari: 90, is_maternity: true },
		is_maternity: true
	});
	const master = buildMasterCutiFromPengajuan(maternity);
	assert.ok(master);
	assert.equal(master.is_maternity, true);
	assert.equal(master.potong_jatah, "Tidak Dipotong");
	assert.equal(master.count, 90);
	assert.equal(master.status_final, "APPROVED FINAL");
});

test("pesan follow-up memakai status pilihan terbaru", () => {
	const record = leaveRecord({ tanggal_mulai: "2026-09-01", tanggal_selesai: "2026-09-02" });
	const message = buildLeaveFollowupMessage(record, "MENUNGGU_ATASAN");
	assert.match(message, /Siti Aminah/);
	assert.match(message, /Menunggu Approval Atasan/);
	assert.match(message, /1 September 2026/);
});

test("aturan server dan browser tetap sejalan", () => {
	const samples = [
		leaveRecord(),
		leaveRecord({ approval_steps: ["APPROVE", "PENDING"] }),
		leaveRecord({ status_final: "APPROVED FINAL", approval_steps: ["APPROVE", "APPROVE"] }),
		leaveRecord({ hrd_status: "MENUNGGU_ATASAN", hrd_status_updated_at: "2026-09-10T03:00:00Z" }),
		leaveRecord({ hrd_status: "BELUM_DIVERIFIKASI" }),
		leaveRecord({ form_id: "F-ISO-IZIN", tipe_form: "FORM_IZIN", nama_form: "Izin" })
	];
	for (const sample of samples) {
		assert.equal(
			serverLeaveApproval.getLeaveApprovalStatus(sample),
			getLeaveApprovalStatus(sample),
			`status berbeda untuk ${JSON.stringify(sample)}`
		);
		assert.equal(
			serverLeaveApproval.isEligibleForLeaveDigest(sample, "2026-09-10"),
			isEligibleForLeaveDigest(sample, "2026-09-10"),
			`eligibilitas rekap berbeda untuk ${JSON.stringify(sample)}`
		);
	}
	assert.equal(serverLeaveApproval.wibDateKey("2026-09-10T18:00:00.000Z"), "2026-09-11");
});

test("integrasi UI dan rekap terpasang di berkas yang tepat", () => {	const utils = fs.readFileSync("js/utils.js", "utf8");
	assert.match(utils, /isEligibleForLeaveDigest\(p, targetDate\)/);
	assert.match(utils, /from "\.\/leave-approval\.mjs"/);

	const approval = fs.readFileSync("js/views/approval.js", "utf8");
	// Perubahan status cuti dipindahkan ke tabel Riwayat Cuti (menu Cuti).
	// Halaman Approval tidak lagi menyediakan kontrol ubah status.
	assert.doesNotMatch(approval, /data-leave-approval-status/);
	assert.doesNotMatch(approval, /openLeaveFollowupModal/);
	assert.doesNotMatch(approval, /saveLeaveApprovalStatus/);
	assert.match(approval, /hrd_status_updated_at/);

	const approvalHtml = fs.readFileSync("views/approval.html", "utf8");
	assert.doesNotMatch(approvalHtml, /approval-tab-leave/);
	assert.doesNotMatch(approvalHtml, /Status Cuti<\/button>/);

	const dashboard = fs.readFileSync("js/views/dashboard.js", "utf8");
	assert.match(dashboard, /dash-widget-leave-followup/);
	assert.match(dashboard, /loadLeaveFollowupWidget/);
	assert.match(dashboard, /isLeaveApprovalOverdue/);

	const html = fs.readFileSync("views/dashboard.html", "utf8");
	assert.match(html, /id="dash-widget-leave-followup"/);
	assert.match(html, /id="dash-leave-followup-list"/);
	assert.match(html, /id="dash-leave-followup-count"/);

	const cron = fs.readFileSync("api/cron-rekap-cuti.js", "utf8");
	assert.match(cron, /isEligibleForLeaveDigest\(p, todayStr\)/);
	assert.match(cron, /require\('\.\.\/lib\/leave-approval\.js'\)/);

	// Status approval juga dapat diubah langsung dari tabel Riwayat Cuti.
	const cuti = fs.readFileSync("js/views/cuti.js", "utf8");
	assert.match(cuti, /data-leave-approval-status/);
	assert.match(cuti, /applyMasterCutiApprovalStatus/);
	assert.match(cuti, /openCutiEmailPicker/);
	assert.match(cuti, /data-email-cuti/);
	assert.match(cuti, /audiences\.has\("pic"\)/);
	assert.match(cuti, /pic_email/);

	// Email PIC cabang untuk dokumen Form Cuti diatur di Konfigurasi.
	const konfigurasiHtml = fs.readFileSync("views/konfigurasi.html", "utf8");
	assert.match(konfigurasiHtml, /Email PIC Cabang \(Penerima Dokumen Form Cuti\)/);
	const konfigurasi = fs.readFileSync("js/views/konfigurasi.js", "utf8");
	assert.match(konfigurasi, /input-branch-pic-email/);
	assert.match(konfigurasi, /pic_email: picEmail/);
});
