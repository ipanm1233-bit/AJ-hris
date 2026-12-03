# Paket Cuti Melahirkan

Dokumen ini menjadi acuan HRD untuk memproses **cuti melahirkan** mulai dari
template dokumen sampai penyerahan berkas kepada karyawan. Implementasi di
aplikasi berada pada:

- `js/maternity-leave.mjs` — kebijakan, daftar dokumen, dan template HTML.
- `js/views/cuti.js` — tombol **Paket Cuti Melahirkan** dan panel dokumen pada
  form input cuti HRD.
- `js/views/pengajuan-cuti.js` — panel informasi & unggah surat keterangan hamil
  pada form pengajuan karyawan.
- `js/views/approval.js` — pencatatan cuti melahirkan ke Master Cuti saat
  pengajuan disetujui final.
- `js/utils.js` — klasifikasi saldo: cuti melahirkan **tidak memotong** cuti
  tahunan.

## 1. Dasar kebijakan

Mengacu pada **Pasal 41 Peraturan Perusahaan — Cuti Melahirkan dan Keguguran**
serta **UU No. 4 Tahun 2024**:

| Hal | Ketentuan |
| --- | --- |
| Durasi dasar | 3 bulan (90 hari kalender) |
| Perpanjangan | Paling lama 3 bulan berikutnya, dengan surat keterangan dokter |
| Upah bulan ke-1 s/d ke-4 | 100% |
| Upah bulan ke-5 s/d ke-6 | 75% |
| Keguguran | 1,5 bulan atau sesuai surat dokter/bidan |
| Cuti tahunan | Tidak berkurang karena cuti melahirkan |
| Pemberitahuan | Sedapat mungkin 1 minggu sebelum cuti terencana; kondisi darurat tetap dilayani |

Jenis cuti di HRIS: **`CM - Cuti Melahirkan`**, kategori pemotongan
**Tidak Dipotong**.

## 2. Dokumen yang harus disiapkan & diserahkan KARYAWAN kepada HRD

### Sebelum cuti

| # | Dokumen | Wajib | Jumlah |
| --- | --- | --- | --- |
| 1 | Formulir Pengajuan Cuti Melahirkan (ditandatangani karyawan & atasan) | Ya | 1 lembar asli |
| 2 | Surat keterangan hamil dari dokter kandungan/bidan (usia kehamilan & HPL) | Ya | 1 lembar |
| 3 | Fotokopi KTP karyawan | Ya | 1 lembar |
| 4 | Fotokopi Kartu Keluarga | Ya | 1 lembar |
| 5 | Fotokopi buku nikah / akta pernikahan | Ya | 1 lembar |
| 6 | Hasil USG / catatan pemeriksaan kandungan | Bila ada | 1 lembar |
| 7 | Rencana pengalihan pekerjaan sementara | Bila ada | 1 lembar |

### Setelah melahirkan / perpanjangan

| # | Dokumen | Wajib | Jumlah |
| --- | --- | --- | --- |
| 8 | Surat keterangan melahirkan dari RS/klinik/bidan | Ya | 1 lembar |
| 9 | Fotokopi akta kelahiran anak | Ya | 1 lembar |
| 10 | Fotokopi Kartu Keluarga terbaru | Bila ada | 1 lembar |
| 11 | Surat keterangan dokter untuk perpanjangan cuti | Bila mengajukan perpanjangan | 1 lembar |
| 12 | Surat keterangan keguguran dari dokter/bidan | Bila keguguran | 1 lembar |

Batas pelengkapan dokumen setelah melahirkan: **7 hari kerja**.

## 3. Dokumen yang disiapkan HRD & diserahkan kepada KARYAWAN

| # | Dokumen | Wajib | Keterangan |
| --- | --- | --- | --- |
| 1 | Formulir Pengajuan Cuti Melahirkan (blanko) | Ya | Diisi karyawan bersama atasan |
| 2 | Surat Keterangan Cuti Melahirkan | Ya | 1 lembar asli untuk karyawan + 1 salinan arsip HRD |
| 3 | Checklist kelengkapan dokumen cuti melahirkan | Ya | Ditandatangani HRD & karyawan |
| 4 | Form Cuti ISO (F-ISO-CUTI) yang sudah dicetak & ditandatangani | Ya | Mengikuti format Form Cuti perusahaan |
| 5 | Surat pemberitahuan pengalihan tugas sementara | Bila ada | Memuat nama pejabat pengganti |
| 6 | Informasi hak upah & jaminan sosial selama cuti | Ya | Skema 100% (bulan 1–4) dan 75% (bulan 5–6), BPJS |
| 7 | Jadwal kembali bekerja & form serah terima pekerjaan | Ya | Termasuk tanggal kembali bekerja |

## 4. Alur proses

1. **Karyawan** membuka menu Pengajuan Cuti, memilih **Cuti Melahirkan**, lalu
   mengisi tanggal mulai. Sistem otomatis mengisi tanggal selesai 3 bulan dan
   menampilkan checklist dokumen.
2. Karyawan mengunggah **Surat Keterangan Hamil** (wajib) dan mengirim
   pengajuan.
3. **Atasan** menyetujui, lalu **HRD** memverifikasi kelengkapan dokumen.
4. HRD membuka menu **Manajemen Cuti → Paket Cuti Melahirkan**, memilih
   karyawan, lalu mengunduh:
   - Formulir Pengajuan Cuti Melahirkan,
   - Surat Keterangan Cuti Melahirkan,
   - Checklist kelengkapan dokumen,
   - atau **Paket Lengkap** dalam satu PDF.
5. HRD menyerahkan paket dokumen kepada karyawan dan menyimpan salinan di
   berkas kepegawaian.
6. Setelah melahirkan, karyawan melengkapi surat keterangan melahirkan dan akta
   kelahiran. Bila ada kondisi khusus, ajukan perpanjangan dengan surat dokter.

## 5. Template dokumen

| Template | Fungsi | Fungsi pembuat |
| --- | --- | --- |
| Formulir Pengajuan Cuti Melahirkan | Pengajuan resmi + checklist dokumen + tanda tangan | `buildMaternityLeaveFormHtml()` |
| Surat Keterangan Cuti Melahirkan | Surat resmi HRD berisi durasi, tanggal kembali, dan skema upah | `buildMaternityCertificateHtml()` |
| Checklist Kelengkapan Dokumen | Verifikasi berkas oleh HRD | `buildMaternityChecklistHtml()` |
| Paket Lengkap | Ketiga dokumen di atas dalam satu PDF | `buildMaternityDocumentPackageHtml()` |

Semua template memakai kop resmi, logo perusahaan, dan ukuran A4 portrait yang
sama dengan dokumen HRIS lainnya.

## 6. Catatan implementasi

- Cuti melahirkan **tidak** terkena batas cuti bulanan berdasarkan masa kerja
  dan **tidak** memotong saldo cuti tahunan/khusus/akumulasi.
- Durasi dihitung dalam **hari kalender** (3 bulan = 90 hari), bukan hari kerja.
- `is_maternity`, `maternity_documents_required`, dan `rencana_kembali_kerja`
  disimpan bersama catatan cuti agar audit trail lengkap.
- Data lama yang belum memiliki flag `is_maternity` tetap dikenali dari nama
  jenis cuti yang mengandung "Cuti Melahirkan"/"Persalinan".
