/**
 * =====================================================================
 * MATERNITY-LEAVE.MJS — Paket Cuti Melahirkan
 * ---------------------------------------------------------------------
 * Satu sumber kebenaran untuk:
 *  - jenis cuti "Cuti Melahirkan" (tidak memotong jatah cuti tahunan),
 *  - kebijakan durasi & upah (Pasal 41 Peraturan Perusahaan / UU 4/2024),
 *  - daftar dokumen yang harus disiapkan karyawan dan dokumen yang
 *    diserahkan HRD kepada karyawan,
 *  - template dokumen siap cetak (Formulir, Surat Keterangan, Checklist).
 * =====================================================================
 */

import { isoDocHeaderTable, letterheadHtml, officialPrintHtml, COMPANY_NAME } from "./branding.js";

export const MATERNITY_LEAVE_ID = "CM";
export const MATERNITY_LEAVE_NAME = "Cuti Melahirkan";

/** Jenis cuti untuk form HRD (kode pendek, dipakai di `DEFAULT_LEAVE_TYPES`). */
export const MATERNITY_LEAVE_TYPE = Object.freeze({
	id: MATERNITY_LEAVE_ID,
	name: MATERNITY_LEAVE_NAME,
	potong: "Tidak Dipotong",
	count: 0,
	cetak_form: true,
	maternity: true,
	requires_documents: true
});

/** Jenis cuti untuk form self-service (id mengikuti format "KODE - Nama"). */
export const MATERNITY_SELF_SERVICE_TYPE = Object.freeze({
	id: `${MATERNITY_LEAVE_ID} - ${MATERNITY_LEAVE_NAME}`,
	name: MATERNITY_LEAVE_NAME,
	potong_jatah: "Tidak Dipotong",
	count: 0,
	maternity: true,
	need_file: true,
	file_label: "Surat Keterangan Hamil dari Dokter/Bidan",
	cetak_form: true
});

export const MATERNITY_POLICY = Object.freeze({
	regulation: "Pasal 41 Peraturan Perusahaan — Cuti Melahirkan dan Keguguran",
	legalBasis: ["UU 4 Tahun 2024", "UU 13/2003", "Pasal 41 Peraturan Perusahaan"],
	baseMonths: 3,
	baseDays: 90,
	extensionMonths: 3,
	extensionDays: 90,
	maxMonths: 6,
	miscarriageMonths: 1.5,
	miscarriageDays: 45,
	noticeDays: 7,
	wageStages: [
		{ months: "1-4", label: "Bulan ke-1 s/d ke-4", rate: 1, percent: 100 },
		{ months: "5-6", label: "Bulan ke-5 s/d ke-6", rate: 0.75, percent: 75 }
	],
	notes: [
		"Cuti melahirkan diberikan paling singkat 3 bulan pertama dan dapat ditambah paling lama 3 bulan berikutnya bila ada kondisi khusus kesehatan ibu atau bayi yang dibuktikan surat dokter.",
		"Upah dibayar penuh (100%) pada bulan ke-1 sampai ke-4 dan 75% pada bulan ke-5 serta ke-6.",
		"Cuti melahirkan tidak menghapus hak cuti tahunan dan pekerja tidak diberhentikan karena menggunakan hak ini.",
		"Permohonan cuti terencana disampaikan sedapat mungkin 1 minggu sebelumnya; kondisi darurat tidak menghapus hak cuti atau upah.",
		"Keguguran diberikan istirahat 1,5 bulan atau sesuai surat keterangan dokter/bidan."
	]
});

const DOCUMENT_GROUPS = [
	{
		id: "employee-before",
		title: "Disiapkan & diserahkan KARYAWAN kepada HRD — sebelum cuti",
		stage: "before",
		direction: "employee-to-hrd",
		description: "Dokumen ini menjadi dasar penerbitan Surat Keterangan Cuti Melahirkan dan pencatatan di HRIS.",
		items: [
			{ id: "form-pengajuan", label: "Formulir Pengajuan Cuti Melahirkan", required: true, copies: "1 lembar asli", note: "Diisi lengkap, ditandatangani karyawan dan atasan langsung." },
			{ id: "surat-hamil", label: "Surat keterangan hamil dari dokter kandungan/bidan", required: true, copies: "1 lembar asli/fotokopi", note: "Memuat usia kehamilan dan perkiraan tanggal lahir (HPL)." },
			{ id: "ktp", label: "Fotokopi KTP karyawan", required: true, copies: "1 lembar" },
			{ id: "kk", label: "Fotokopi Kartu Keluarga", required: true, copies: "1 lembar" },
			{ id: "buku-nikah", label: "Fotokopi buku nikah / akta pernikahan", required: true, copies: "1 lembar" },
			{ id: "usg", label: "Hasil USG atau catatan pemeriksaan kandungan", required: false, copies: "1 lembar", note: "Bila tersedia, membantu verifikasi HPL." },
			{ id: "rencana-tugas", label: "Rencana pengalihan pekerjaan sementara", required: false, copies: "1 lembar", note: "Nama pejabat pengganti dan serah terima tugas." }
		]
	},
	{
		id: "employee-after",
		title: "Disiapkan & diserahkan KARYAWAN kepada HRD — setelah melahirkan / perpanjangan",
		stage: "after",
		direction: "employee-to-hrd",
		description: "Dilengkapi paling lambat 7 hari kerja setelah melahirkan atau sebelum masa cuti berakhir.",
		items: [
			{ id: "surat-melahirkan", label: "Surat keterangan melahirkan dari RS/klinik/bidan", required: true, copies: "1 lembar asli/fotokopi" },
			{ id: "akta-lahir", label: "Fotokopi akta kelahiran anak", required: true, copies: "1 lembar" },
			{ id: "kk-terbaru", label: "Fotokopi Kartu Keluarga terbaru", required: false, copies: "1 lembar", note: "Setelah anak tercatat di KK." },
			{ id: "surat-perpanjangan", label: "Surat keterangan dokter untuk perpanjangan cuti", required: false, copies: "1 lembar", note: "Wajib bila mengajukan tambahan paling lama 3 bulan." },
			{ id: "surat-keguguran", label: "Surat keterangan keguguran dari dokter/bidan", required: false, copies: "1 lembar", note: "Untuk cuti keguguran 1,5 bulan." }
		]
	},
	{
		id: "hrd-handover",
		title: "Disiapkan HRD & diserahkan kepada KARYAWAN",
		stage: "process",
		direction: "hrd-to-employee",
		description: "Paket dokumen yang wajib diterima karyawan saat pengajuan diproses.",
		items: [
			{ id: "form-blanko", label: "Formulir Pengajuan Cuti Melahirkan (blanko)", required: true, copies: "1 set" },
			{ id: "sk-cuti", label: "Surat Keterangan Cuti Melahirkan", required: true, copies: "1 lembar asli untuk karyawan + 1 salinan arsip HRD", note: "Memuat tanggal mulai, tanggal selesai, tanggal kembali bekerja, dan ketentuan upah." },
			{ id: "checklist", label: "Checklist kelengkapan dokumen cuti melahirkan", required: true, copies: "1 lembar" },
			{ id: "form-iso", label: "Form Cuti ISO (F-ISO-CUTI) yang sudah dicetak dan ditandatangani", required: true, copies: "1 lembar" },
			{ id: "pengalihan-tugas", label: "Surat pemberitahuan pengalihan tugas sementara", required: false, copies: "1 lembar", note: "Bila ada pejabat pengganti." },
			{ id: "info-upah", label: "Informasi hak upah dan jaminan sosial selama cuti", required: true, copies: "1 lembar", note: "Termasuk BPJS Kesehatan/Ketenagakerjaan dan skema upah bulan ke-1 s/d ke-6." },
			{ id: "jadwal-kembali", label: "Jadwal kembali bekerja & form serah terima pekerjaan", required: true, copies: "1 lembar" }
		]
	}
];

export const MATERNITY_DOCUMENT_GROUPS = Object.freeze(
	DOCUMENT_GROUPS.map(group => Object.freeze({
		...group,
		items: Object.freeze(group.items.map(item => Object.freeze({ ...item })))
	}))
);

/** Semua dokumen dalam satu daftar datar (untuk validasi & penyimpanan). */
export const MATERNITY_DOCUMENTS = Object.freeze(
	MATERNITY_DOCUMENT_GROUPS.flatMap(group => group.items.map(item => Object.freeze({
		...item,
		group_id: group.id,
		stage: group.stage,
		direction: group.direction
	})))
);

/**
 * Deteksi jenis cuti melahirkan dari config, id, atau nama.
 * "Izin Istri Melahirkan" / cuti pendampingan suami sengaja TIDAK dianggap
 * cuti melahirkan karena durasi & skemanya berbeda.
 */
export function isMaternityLeave(value) {
	if (!value) return false;
	const text = typeof value === "object"
		? `${value.id || ""} ${value.code || ""} ${value.kode || ""} ${value.name || ""} ${value.nama || ""} ${value.label || ""}`
		: String(value);
	const key = text.trim().toLowerCase();
	if (!key) return false;
	if (typeof value === "object" && value.maternity === true) return true;
	const code = typeof value === "object"
		? String(value.id || value.code || value.kode || "").split(" - ")[0].trim().toLowerCase()
		: "";
	if (code === MATERNITY_LEAVE_ID.toLowerCase()) return true;
	if (/pendampingan|istri|suami/.test(key)) return false;
	return /cuti melahirkan|melahirkan|persalinan/.test(key);
}

export function maternityDocumentsFor(direction) {
	if (!direction) return MATERNITY_DOCUMENTS;
	return MATERNITY_DOCUMENTS.filter(item => item.direction === direction);
}

export function requiredMaternityDocuments() {
	return MATERNITY_DOCUMENTS.filter(item => item.required);
}

export function maternityDocumentIds() {
	return MATERNITY_DOCUMENTS.map(item => item.id);
}

function parseIsoDate(value) {
	if (!value) return null;
	if (value instanceof Date) {
		if (Number.isNaN(value.getTime())) return null;
		return new Date(Date.UTC(value.getFullYear(), value.getMonth(), value.getDate()));
	}
	const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
	if (match) return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
	const parsed = new Date(value);
	if (Number.isNaN(parsed.getTime())) return null;
	return new Date(Date.UTC(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()));
}

function toIso(date) {
	if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "";
	return date.toISOString().slice(0, 10);
}

function addDaysIso(iso, days) {
	const date = parseIsoDate(iso);
	if (!date) return "";
	date.setUTCDate(date.getUTCDate() + Number(days || 0));
	return toIso(date);
}

/**
 * Tanggal kembali bekerja setelah cuti melahirkan (default 3 bulan).
 * Contoh: mulai 2026-01-15 → kembali 2026-04-15.
 */
export function maternityReturnDate(startDate, months = MATERNITY_POLICY.baseMonths) {
	const date = parseIsoDate(startDate);
	if (!date) return "";
	const total = Number(months);
	if (!Number.isFinite(total) || total <= 0) return "";
	const day = date.getUTCDate();
	const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + total, 1));
	const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
	target.setUTCDate(Math.min(day, lastDay));
	return toIso(target);
}

/** Tanggal selesai cuti (inklusif) = sehari sebelum tanggal kembali bekerja. */
export function maternityEndDate(startDate, months = MATERNITY_POLICY.baseMonths) {
	const returnDate = maternityReturnDate(startDate, months);
	return returnDate ? addDaysIso(returnDate, -1) : "";
}

/** Jumlah hari kalender inklusif antara dua tanggal. */
export function maternityLeaveDays(startDate, endDate) {
	const start = parseIsoDate(startDate);
	const end = parseIsoDate(endDate);
	if (!start || !end || end < start) return 0;
	return Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
}

/**
 * Persentase upah cuti melahirkan berdasarkan bulan cuti ke-1..6.
 * Bulan 1-4 = 100%, bulan 5-6 = 75%, di luar itu = 0.
 */
export function maternityWageRate(monthNumber) {
	const month = Number(monthNumber);
	if (!Number.isFinite(month) || month < 1) return 0;
	if (month <= 4) return 1;
	if (month <= 6) return 0.75;
	return 0;
}

const MONTHS_ID = [
	"Januari", "Februari", "Maret", "April", "Mei", "Juni",
	"Juli", "Agustus", "September", "Oktober", "November", "Desember"
];
const DAYS_ID = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

export function formatTanggalIndonesia(value, { withDay = false } = {}) {
	const date = parseIsoDate(value);
	if (!date) return "-";
	const text = `${date.getUTCDate()} ${MONTHS_ID[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
	return withDay ? `${DAYS_ID[date.getUTCDay()]}, ${text}` : text;
}

function esc(value) {
	return String(value ?? "").replace(/[&<>"']/g, ch => ({
		"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
	}[ch]));
}

function safeNumber(value, fallback = 0) {
	const num = Number(value);
	return Number.isFinite(num) ? num : fallback;
}

function documentMeta(opts = {}) {
	const start = opts.tglMulai || new Date().toISOString().slice(0, 10);
	const months = safeNumber(opts.months, MATERNITY_POLICY.baseMonths) || MATERNITY_POLICY.baseMonths;
	const end = opts.tglSelesai || maternityEndDate(start, months);
	const returnDate = opts.tglKembali || maternityReturnDate(start, months);
	const days = Math.max(1, safeNumber(opts.jumlahHari, maternityLeaveDays(start, end)));
	return { start, end, returnDate, days, months };
}

function identityRows(opts = {}) {
	return [
		["Nama Karyawan", opts.namaKaryawan || "-"],
		["NIK / NIK Karyawan", opts.nik || "-"],
		["Jabatan", opts.jabatan || "-"],
		["Divisi / Cabang", [opts.divisi, opts.cabang].filter(Boolean).join(" / ") || "-"],
		["No. HP / Alamat", [opts.noHp, opts.alamat].filter(Boolean).join(" / ") || "-"]
	];
}

function identityTable(opts = {}) {
	return `
	<table style="width:100%;border-collapse:collapse;font-size:10pt;margin:2px 0 10px 0;">
		${identityRows(opts).map(([label, value]) => `
		<tr>
			<td style="width:34%;padding:2px 4px;vertical-align:top;color:#333;">${esc(label)}</td>
			<td style="width:2%;padding:2px 4px;vertical-align:top;">:</td>
			<td style="padding:2px 4px;vertical-align:top;font-weight:600;">${esc(value)}</td>
		</tr>`).join("")}
	</table>`;
}

function checklistTable(groups = MATERNITY_DOCUMENT_GROUPS) {
	return groups.map(group => `
	<div style="margin:0 0 10px 0;page-break-inside:auto;">
		<div style="background:#f1f5f9;border:1px solid #94a3b8;padding:4px 7px;font-size:10pt;font-weight:700;">${esc(group.title)}</div>
		<table style="width:100%;border-collapse:collapse;font-size:9.5pt;">
			<thead>
				<tr style="background:#fafafa;">
					<th style="width:28px;border:1px solid #94a3b8;padding:3px;text-align:center;">&#10003;</th>
					<th style="border:1px solid #94a3b8;padding:3px;text-align:left;">Dokumen</th>
					<th style="width:120px;border:1px solid #94a3b8;padding:3px;text-align:left;">Jumlah</th>
					<th style="width:82px;border:1px solid #94a3b8;padding:3px;text-align:center;">Wajib</th>
				</tr>
			</thead>
			<tbody>
				${group.items.map(item => `
				<tr>
					<td style="border:1px solid #94a3b8;padding:4px;text-align:center;">&#9744;</td>
					<td style="border:1px solid #94a3b8;padding:4px;">
						<div style="font-weight:600;">${esc(item.label)}</div>
						${item.note ? `<div style="font-size:8.5pt;color:#475569;">${esc(item.note)}</div>` : ""}
					</td>
					<td style="border:1px solid #94a3b8;padding:4px;">${esc(item.copies || "-")}</td>
					<td style="border:1px solid #94a3b8;padding:4px;text-align:center;">${item.required ? "Ya" : "Bila ada"}</td>
				</tr>`).join("")}
			</tbody>
		</table>
	</div>`).join("");
}

function signatureTable(opts = {}) {
	const tempat = opts.kota || "Cirebon";
	const tanggal = formatTanggalIndonesia(opts.tglPengajuan || new Date().toISOString().slice(0, 10));
	return `
	<div style="margin-top:14px;font-size:10pt;page-break-inside:avoid;">
		<div style="text-align:right;margin-bottom:6px;">${esc(tempat)}, ${esc(tanggal)}</div>
		<table style="width:100%;border-collapse:collapse;text-align:center;">
			<tr>
				<td style="width:33.33%;padding:0 6px;vertical-align:top;">
					<div style="font-weight:700;">Pemohon</div>
					<div style="height:58px;"></div>
					<div style="border-top:1px solid #333;padding-top:3px;font-weight:600;">${esc(opts.namaKaryawan || "................................")}</div>
				</td>
				<td style="width:33.33%;padding:0 6px;vertical-align:top;">
					<div style="font-weight:700;">Atasan Langsung</div>
					<div style="height:58px;"></div>
					<div style="border-top:1px solid #333;padding-top:3px;font-weight:600;">${esc(opts.namaAtasan || "................................")}</div>
				</td>
				<td style="width:33.33%;padding:0 6px;vertical-align:top;">
					<div style="font-weight:700;">HRD / Perusahaan</div>
					<div style="height:58px;"></div>
					<div style="border-top:1px solid #333;padding-top:3px;font-weight:600;">${esc(opts.namaHrd || "................................")}</div>
				</td>
			</tr>
		</table>
	</div>`;
}

function policySummaryHtml() {
	return `
	<div style="border:1px solid #94a3b8;background:#f8fafc;padding:6px 8px;font-size:9pt;line-height:1.45;page-break-inside:avoid;">
		<div style="font-weight:700;margin-bottom:2px;">Ketentuan pokok (${esc(MATERNITY_POLICY.regulation)})</div>
		<ul style="margin:0;padding-left:16px;">
			${MATERNITY_POLICY.notes.slice(0, 3).map(note => `<li>${esc(note)}</li>`).join("")}
		</ul>
	</div>`;
}

/**
 * Ringkasan checklist untuk ditampilkan di modal aplikasi (HTML ringkas).
 */
export function buildMaternityChecklistSummaryHtml() {
	return MATERNITY_DOCUMENT_GROUPS.map(group => `
	<div class="rounded-xl border border-pink-200 bg-white p-2.5">
		<div class="text-[11px] font-bold text-pink-900 mb-1">${esc(group.title)}</div>
		<ul class="space-y-1 text-[11px] text-slate-700">
			${group.items.map(item => `<li class="flex gap-1.5"><span class="text-pink-600 font-bold">${item.required ? "&#9744;" : "&#9744;"}</span><span>${esc(item.label)}${item.required ? ' <b class="text-rose-600">*</b>' : ' <span class="text-slate-400">(bila ada)</span>'}</span></li>`).join("")}
		</ul>
	</div>`).join("");
}

export function buildMaternityLeaveFormHtml(opts = {}) {
	const { start, end, returnDate, days } = documentMeta(opts);
	const header = isoDocHeaderTable({
		judul: "FORMULIR PENGAJUAN CUTI MELAHIRKAN",
		noDok: "HR4-ML",
		terbitRevisi: "1/1",
		tglTerbit: "1 Desember 2026",
		hal: "1 dari 1"
	});
	const content = `
	<div style="border:1.5px solid #0f172a;padding:10px 12px;background:#fff;">
		${header}
		<div style="text-align:center;font-weight:800;font-size:11pt;margin:10px 0 4px 0;letter-spacing:.4px;">FORMULIR PENGAJUAN CUTI MELAHIRKAN</div>
		<div style="text-align:center;font-size:9pt;color:#475569;margin-bottom:8px;">${esc(MATERNITY_POLICY.regulation)}</div>

		<div style="font-weight:700;font-size:10.5pt;border-left:3px solid #7a1f2b;background:#f8fafc;padding:3px 7px;margin:8px 0 5px 0;">A. DATA KARYAWAN</div>
		${identityTable(opts)}

		<div style="font-weight:700;font-size:10.5pt;border-left:3px solid #7a1f2b;background:#f8fafc;padding:3px 7px;margin:8px 0 5px 0;">B. DATA KEHAMILAN &amp; RENCANA CUTI</div>
		<table style="width:100%;border-collapse:collapse;font-size:10pt;">
			<tr>
				<td style="width:34%;padding:3px 4px;color:#333;">Perkiraan Tanggal Lahir (HPL)</td>
				<td style="width:2%;padding:3px 4px;">:</td>
				<td style="padding:3px 4px;font-weight:600;">${esc(opts.hpl ? formatTanggalIndonesia(opts.hpl) : "-")}</td>
			</tr>
			<tr>
				<td style="padding:3px 4px;color:#333;">Nama Suami / Pendamping</td>
				<td style="padding:3px 4px;">:</td>
				<td style="padding:3px 4px;font-weight:600;">${esc(opts.namaSuami || "-")}</td>
			</tr>
			<tr>
				<td style="padding:3px 4px;color:#333;">Tanggal Mulai Cuti</td>
				<td style="padding:3px 4px;">:</td>
				<td style="padding:3px 4px;font-weight:600;">${esc(formatTanggalIndonesia(start, { withDay: true }))}</td>
			</tr>
			<tr>
				<td style="padding:3px 4px;color:#333;">Tanggal Selesai Cuti</td>
				<td style="padding:3px 4px;">:</td>
				<td style="padding:3px 4px;font-weight:600;">${esc(formatTanggalIndonesia(end, { withDay: true }))}</td>
			</tr>
			<tr>
				<td style="padding:3px 4px;color:#333;">Lama Cuti</td>
				<td style="padding:3px 4px;">:</td>
				<td style="padding:3px 4px;font-weight:600;">${esc(opts.lamaCuti || `${Math.max(1, Math.round(days / 30))} bulan (${days} hari kalender)`)}</td>
			</tr>
			<tr>
				<td style="padding:3px 4px;color:#333;">Rencana Kembali Bekerja</td>
				<td style="padding:3px 4px;">:</td>
				<td style="padding:3px 4px;font-weight:600;">${esc(formatTanggalIndonesia(returnDate, { withDay: true }))}</td>
			</tr>
			<tr>
				<td style="padding:3px 4px;color:#333;">Pejabat Pengganti / Catatan</td>
				<td style="padding:3px 4px;">:</td>
				<td style="padding:3px 4px;font-weight:600;">${esc(opts.pejabatPengganti || opts.catatan || "-")}</td>
			</tr>
		</table>

		<div style="font-weight:700;font-size:10.5pt;border-left:3px solid #7a1f2b;background:#f8fafc;padding:3px 7px;margin:10px 0 5px 0;">C. CHECKLIST DOKUMEN YANG DISERAHKAN</div>
		${checklistTable()}

		<div style="font-weight:700;font-size:10.5pt;border-left:3px solid #7a1f2b;background:#f8fafc;padding:3px 7px;margin:10px 0 5px 0;">D. PERNYATAAN KARYAWAN</div>
		<p style="margin:2px 0;text-align:justify;font-size:10pt;">Dengan ini saya mengajukan cuti melahirkan sesuai ketentuan Perusahaan dan menyatakan bahwa data serta dokumen yang saya serahkan adalah benar. Saya memahami skema upah selama cuti: <b>100% pada bulan ke-1 s/d ke-4</b> dan <b>75% pada bulan ke-5 s/d ke-6</b>, serta hak cuti tahunan saya tidak berkurang karena cuti melahirkan ini.</p>

		<div style="margin-top:8px;">${policySummaryHtml()}</div>
		${signatureTable(opts)}
	</div>`;

	return officialPrintHtml({ title: "Formulir Pengajuan Cuti Melahirkan", contentHtml: content });
}

export function buildMaternityCertificateHtml(opts = {}) {
	const { start, end, returnDate, days, months } = documentMeta(opts);
	const nomor = opts.nomor || `HRD/ML/${new Date(start).getUTCFullYear()}/${opts.nik || "----"}`;
	const wageNote = MATERNITY_POLICY.wageStages.map(stage => `${stage.label}: ${stage.percent}%`).join("; ");
	const content = `
	<div class="aj-doc" style="font-family:Arial,Helvetica,sans-serif;color:#000;">
		${letterheadHtml()}
		<div style="text-align:center;margin:8px 0 4px 0;">
			<div style="font-size:13pt;font-weight:800;text-decoration:underline;letter-spacing:.4px;">SURAT KETERANGAN CUTI MELAHIRKAN</div>
			<div style="font-size:10pt;margin-top:3px;">Nomor: ${esc(nomor)}</div>
		</div>
		<p style="margin:12px 0 8px 0;text-align:justify;">Yang bertanda tangan di bawah ini, HRD ${esc(COMPANY_NAME)}, dengan ini menerangkan bahwa:</p>
		${identityTable(opts)}
		<p style="margin:0 0 8px 0;text-align:justify;">Berdasarkan surat keterangan hamil dari dokter/bidan dan ketentuan ${esc(MATERNITY_POLICY.regulation)}, yang bersangkutan berhak mengambil <b>cuti melahirkan</b> selama <b>${esc(opts.lamaCuti || `${Math.max(1, Math.round(days / 30))} bulan (${days} hari kalender)`)}</b>, terhitung sejak <b>${esc(formatTanggalIndonesia(start, { withDay: true }))}</b> sampai dengan <b>${esc(formatTanggalIndonesia(end, { withDay: true }))}</b>, dan dijadwalkan kembali bekerja pada <b>${esc(formatTanggalIndonesia(returnDate, { withDay: true }))}</b>.</p>
		<p style="margin:0 0 8px 0;text-align:justify;">Selama menjalani cuti melahirkan, hak upah diberikan sesuai ketentuan: <b>${esc(wageNote)}</b>. Cuti melahirkan ini tidak mengurangi hak cuti tahunan karyawan.</p>
		${opts.perpanjangan ? `<p style="margin:0 0 8px 0;text-align:justify;">Perpanjangan cuti paling lama ${esc(String(MATERNITY_POLICY.extensionMonths))} bulan dapat diberikan apabila terdapat kondisi khusus kesehatan ibu atau bayi yang dibuktikan dengan surat keterangan dokter, sesuai ketentuan yang berlaku.</p>` : ""}
		${opts.catatan ? `<p style="margin:0 0 8px 0;text-align:justify;"><b>Catatan:</b> ${esc(opts.catatan)}</p>` : ""}
		<p style="margin:0 0 4px 0;text-align:justify;">Demikian surat keterangan ini dibuat untuk dipergunakan sebagaimana mestinya.</p>
		<div style="margin-top:20px;font-size:10.5pt;page-break-inside:avoid;">
			<div style="margin-left:56%;line-height:1.5;">
				<div>${esc(opts.kota || "Cirebon")}, ${esc(formatTanggalIndonesia(opts.tglPengajuan || new Date().toISOString().slice(0, 10)))}</div>
				<div style="font-weight:700;">HRD ${esc(COMPANY_NAME)}</div>
				<div style="height:62px;"></div>
				<div style="font-weight:700;text-decoration:underline;">${esc(opts.namaHrd || "................................")}</div>
				<div style="font-size:9pt;">${esc(opts.jabatanHrd || "HRD / People Operations")}</div>
			</div>
		</div>
		<div style="margin-top:18px;padding-top:5px;border-top:1px solid #333;font-size:8pt;color:#333;text-align:center;">
			Dokumen ini diterbitkan oleh sistem HRIS ${esc(COMPANY_NAME)}. Salinan arsip disimpan pada berkas kepegawaian.
		</div>
	</div>`;
	return officialPrintHtml({ title: "Surat Keterangan Cuti Melahirkan", contentHtml: content });
}

export function buildMaternityChecklistHtml(opts = {}) {
	const content = `
	<div class="aj-doc" style="font-family:Arial,Helvetica,sans-serif;color:#000;">
		${letterheadHtml()}
		<div style="text-align:center;margin:8px 0 4px 0;">
			<div style="font-size:13pt;font-weight:800;text-decoration:underline;letter-spacing:.4px;">CHECKLIST KELENGKAPAN DOKUMEN CUTI MELAHIRKAN</div>
			<div style="font-size:10pt;margin-top:3px;">${esc(MATERNITY_POLICY.regulation)}</div>
		</div>
		<p style="margin:10px 0 6px 0;">Nama: <b>${esc(opts.namaKaryawan || "................................")}</b> &nbsp;|&nbsp; NIK: <b>${esc(opts.nik || "................................")}</b> &nbsp;|&nbsp; Jabatan: <b>${esc(opts.jabatan || "-")}</b></p>
		${checklistTable()}
		<div style="margin-top:10px;font-size:9pt;color:#475569;">
			Kolom &#10003; diisi HRD saat dokumen diterima. Dokumen bertanda <b>*</b> wajib dilengkapi sebelum Surat Keterangan Cuti Melahirkan diterbitkan.
		</div>
		${signatureTable({ ...opts, namaHrd: opts.namaHrd || "", namaAtasan: opts.namaAtasan || "" })}
	</div>`;
	return officialPrintHtml({ title: "Checklist Dokumen Cuti Melahirkan", contentHtml: content });
}

/**
 * Paket lengkap 3 dokumen dalam satu PDF (Formulir + Surat Keterangan +
 * Checklist) dengan pemisah halaman.
 */
export function buildMaternityDocumentPackageHtml(opts = {}) {
	const form = buildMaternityLeaveFormHtml(opts);
	const certificate = buildMaternityCertificateHtml(opts);
	const checklist = buildMaternityChecklistHtml(opts);
	const extractBody = html => {
		const match = String(html).match(/<body[^>]*>([\s\S]*)<\/body>/i);
		return match ? match[1] : html;
	};
	const styles = (String(form).match(/<style[^>]*>([\s\S]*?)<\/style>/i) || ["", ""])[1];
	const content = [extractBody(form), extractBody(certificate), extractBody(checklist)]
		.map((body, index) => `<div style="${index > 0 ? "page-break-before:always;" : ""}">${body}</div>`)
		.join("");
	return `<!DOCTYPE html><html lang="id"><head><meta charset="utf-8"><title>Paket Dokumen Cuti Melahirkan</title><style>${styles}</style></head><body>${content}</body></html>`;
}
