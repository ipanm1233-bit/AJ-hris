import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
	MATERNITY_LEAVE_ID,
	MATERNITY_LEAVE_TYPE,
	MATERNITY_SELF_SERVICE_TYPE,
	MATERNITY_POLICY,
	MATERNITY_DOCUMENT_GROUPS,
	MATERNITY_DOCUMENTS,
	isMaternityLeave,
	maternityDocumentsFor,
	requiredMaternityDocuments,
	maternityReturnDate,
	maternityEndDate,
	maternityLeaveDays,
	maternityWageRate,
	formatTanggalIndonesia,
	buildMaternityChecklistSummaryHtml,
	buildMaternityLeaveFormHtml,
	buildMaternityCertificateHtml,
	buildMaternityChecklistHtml,
	buildMaternityDocumentPackageHtml
} from "../js/maternity-leave.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("cuti melahirkan memakai kebijakan Pasal 41 dan tidak memotong cuti tahunan", () => {
	assert.equal(MATERNITY_LEAVE_ID, "CM");
	assert.equal(MATERNITY_LEAVE_TYPE.potong, "Tidak Dipotong");
	assert.equal(MATERNITY_LEAVE_TYPE.count, 0);
	assert.equal(MATERNITY_LEAVE_TYPE.maternity, true);
	assert.equal(MATERNITY_SELF_SERVICE_TYPE.id, "CM - Cuti Melahirkan");
	assert.equal(MATERNITY_SELF_SERVICE_TYPE.potong_jatah, "Tidak Dipotong");
	assert.equal(MATERNITY_SELF_SERVICE_TYPE.need_file, true);

	assert.equal(MATERNITY_POLICY.baseMonths, 3);
	assert.equal(MATERNITY_POLICY.baseDays, 90);
	assert.equal(MATERNITY_POLICY.extensionMonths, 3);
	assert.equal(MATERNITY_POLICY.miscarriageMonths, 1.5);
	assert.match(MATERNITY_POLICY.regulation, /Pasal 41/);
	assert.deepEqual(MATERNITY_POLICY.legalBasis.includes("UU 4 Tahun 2024"), true);

	const wages = Object.fromEntries(MATERNITY_POLICY.wageStages.map(stage => [stage.months, stage.percent]));
	assert.equal(wages["1-4"], 100);
	assert.equal(wages["5-6"], 75);
});

test("deteksi cuti melahirkan tidak mencampur izin istri melahirkan atau pendampingan", () => {
	assert.equal(isMaternityLeave({ id: "CM", name: "Cuti Melahirkan" }), true);
	assert.equal(isMaternityLeave({ id: "CM - Cuti Melahirkan", name: "Cuti Melahirkan" }), true);
	assert.equal(isMaternityLeave("CM - Cuti Melahirkan"), true);
	assert.equal(isMaternityLeave("Cuti Melahirkan"), true);
	assert.equal(isMaternityLeave({ name: "Cuti Persalinan" }), true);
	assert.equal(isMaternityLeave("Pendampingan Persalinan Suami"), false);
	assert.equal(isMaternityLeave("Izin Istri Melahirkan"), false);
	assert.equal(isMaternityLeave("Cuti Tahunan"), false);
	assert.equal(isMaternityLeave(null), false);
});

test("tanggal cuti melahirkan dihitung tiga bulan kalender dan tanggal kembali bekerja", () => {
	assert.equal(maternityReturnDate("2026-01-15"), "2026-04-15");
	assert.equal(maternityEndDate("2026-01-15"), "2026-04-14");
	assert.equal(maternityLeaveDays("2026-01-15", "2026-04-14"), 90);

	// Akhir bulan tetap aman (31 Jan + 3 bulan = 30 April).
	assert.equal(maternityReturnDate("2026-01-31"), "2026-04-30");
	assert.equal(maternityEndDate("2026-01-31"), "2026-04-29");

	assert.equal(maternityReturnDate("2026-02-10", 6), "2026-08-10");
	assert.equal(maternityReturnDate("", 3), "");
	assert.equal(maternityEndDate("bukan-tanggal"), "");
	assert.equal(maternityLeaveDays("2026-04-01", "2026-03-01"), 0);
});

test("skema upah cuti melahirkan 100% bulan 1-4 dan 75% bulan 5-6", () => {
	assert.equal(maternityWageRate(1), 1);
	assert.equal(maternityWageRate(4), 1);
	assert.equal(maternityWageRate(5), 0.75);
	assert.equal(maternityWageRate(6), 0.75);
	assert.equal(maternityWageRate(7), 0);
	assert.equal(maternityWageRate(0), 0);
});

test("format tanggal Indonesia deterministik untuk dokumen cetak", () => {
	assert.equal(formatTanggalIndonesia("2026-01-15"), "15 Januari 2026");
	assert.equal(formatTanggalIndonesia("2026-01-15", { withDay: true }), "Kamis, 15 Januari 2026");
	assert.equal(formatTanggalIndonesia(""), "-");
});

test("daftar dokumen memisahkan kewajiban karyawan dan penyerahan HRD", () => {
	const employeeDocs = maternityDocumentsFor("employee-to-hrd");
	const hrdDocs = maternityDocumentsFor("hrd-to-employee");

	assert.ok(employeeDocs.length >= 10);
	assert.ok(hrdDocs.length >= 5);
	assert.equal(employeeDocs.every(item => item.direction === "employee-to-hrd"), true);
	assert.equal(hrdDocs.every(item => item.direction === "hrd-to-employee"), true);

	const ids = MATERNITY_DOCUMENTS.map(item => item.id);
	assert.equal(new Set(ids).size, ids.length, "id dokumen harus unik");
	assert.ok(employeeDocs.some(item => item.id === "surat-hamil" && item.required));
	assert.ok(employeeDocs.some(item => item.id === "ktp" && item.required));
	assert.ok(employeeDocs.some(item => item.id === "buku-nikah" && item.required));
	assert.ok(employeeDocs.some(item => item.id === "akta-lahir" && item.required));
	assert.ok(hrdDocs.some(item => item.id === "sk-cuti" && item.required));
	assert.ok(hrdDocs.some(item => item.id === "checklist" && item.required));

	const required = requiredMaternityDocuments();
	assert.ok(required.length >= 8);
	assert.equal(required.every(item => item.required === true), true);

	const stages = MATERNITY_DOCUMENT_GROUPS.map(group => group.stage);
	assert.deepEqual(stages, ["before", "after", "process"]);
});

test("template formulir, surat keterangan, checklist, dan paket lengkap dapat dibuat", () => {
	const data = {
		namaKaryawan: "Ani <Test>",
		nik: "3201010101010001",
		jabatan: "Staff",
		divisi: "Operasional",
		cabang: "Cirebon",
		tglMulai: "2026-01-15",
		hpl: "2026-01-20",
		namaSuami: "Budi",
		namaHrd: "HRD Andela"
	};

	const form = buildMaternityLeaveFormHtml(data);
	assert.match(form, /FORMULIR PENGAJUAN CUTI MELAHIRKAN/);
	assert.match(form, /15 Januari 2026/);
	assert.match(form, /14 April 2026/);
	assert.match(form, /Ani &lt;Test&gt;/);
	assert.doesNotMatch(form, /Ani <Test>/);
	assert.match(form, /Surat keterangan hamil/);
	assert.match(form, /100% pada bulan ke-1 s\/d ke-4/);

	const cert = buildMaternityCertificateHtml(data);
	assert.match(cert, /SURAT KETERANGAN CUTI MELAHIRKAN/);
	assert.match(cert, /15 Januari 2026/);
	assert.match(cert, /15 April 2026/);
	assert.match(cert, /100%/);
	assert.match(cert, /75%/);
	assert.match(cert, /CV ANDELA JAYA/);

	const checklist = buildMaternityChecklistHtml(data);
	assert.match(checklist, /CHECKLIST KELENGKAPAN DOKUMEN CUTI MELAHIRKAN/);
	assert.match(checklist, /Surat Keterangan Cuti Melahirkan/);

	const pkg = buildMaternityDocumentPackageHtml(data);
	assert.match(pkg, /FORMULIR PENGAJUAN CUTI MELAHIRKAN/);
	assert.match(pkg, /SURAT KETERANGAN CUTI MELAHIRKAN/);
	assert.match(pkg, /CHECKLIST KELENGKAPAN DOKUMEN CUTI MELAHIRKAN/);
	assert.match(pkg, /page-break-before:always/);

	const summary = buildMaternityChecklistSummaryHtml();
	assert.match(summary, /Disiapkan &amp; diserahkan KARYAWAN|Disiapkan & diserahkan KARYAWAN/);
});

test("form HRD menyediakan panel paket cuti melahirkan dan melewati batas cuti bulanan", () => {
	const source = read("js/views/cuti.js");
	assert.match(source, /MATERNITY_LEAVE_TYPE/);
	assert.match(source, /id="btn-maternity-package"/);
	assert.match(source, /id="wrap-maternity"/);
	assert.match(source, /id="btn-mat-form"/);
	assert.match(source, /id="btn-mat-cert"/);
	assert.match(source, /id="btn-mat-checklist"/);
	assert.match(source, /id="btn-mat-package"/);
	assert.match(source, /countVal > empTenure\.maxLeaveDays && !isMaternity/);
	assert.match(source, /!isMaternityLeave\(curCfg\)/);
	assert.match(source, /is_maternity: isMaternityLeave\(curCfg\)/);
});

test("form self-service mewajibkan surat hamil dan melewati auto reject cuti bulanan", () => {
	const source = read("js/views/pengajuan-cuti.js");
	assert.match(source, /MATERNITY_SELF_SERVICE_TYPE/);
	assert.match(source, /id="fc-maternity-wrap"/);
	assert.match(source, /Upload Surat Keterangan Hamil dari Dokter\/Bidan/);
	assert.match(source, /const isAutoReject = !isMaternity && count > employeeTenure\.maxLeaveDays/);
	assert.match(source, /!isMaternitySelected\(\) && durasiNum > employeeTenure\.maxLeaveDays/);
	assert.match(source, /is_maternity: isMaternity/);
});

test("approval menyimpan cuti melahirkan sebagai tidak dipotong dan klasifikasi saldo aman", () => {
	const approval = read("js/views/approval.js");
	assert.match(approval, /"CM - Cuti Melahirkan": \{ jenis: "Tidak Dipotong", count: 0, maternity: true \}/);
	assert.match(approval, /const isMaternityLeave = rule\.maternity === true/);
	assert.match(approval, /count: isMaternityLeave \? multiplier : totalDeduction/);

	const utils = read("js/utils.js");
	assert.match(utils, /const isMaternityRecord = r\.is_maternity === true/);
	assert.match(utils, /return \{ category: "Tidak Dipotong", isDeducted: false, count: 0 \}/);
	assert.match(utils, /FORMULIR PENGAJUAN CUTI MELAHIRKAN/);
	assert.match(utils, /if \(isMaternityForm\) targetCat = "Tidak Dipotong"/);
});
