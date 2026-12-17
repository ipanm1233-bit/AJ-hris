import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const components = readFileSync(new URL("../js/components.js", import.meta.url), "utf8");
const manajemenData = readFileSync(new URL("../js/views/manajemen-data.js", import.meta.url), "utf8");

test("export Excel/CSV memakai exportFormat untuk nilai yang berbeda dari tampilan tabel", () => {
  const start = components.indexOf("function plainCellValue");
  const end = components.indexOf("function buildFullColumnList", start);
  assert.ok(start > -1 && end > start, "plainCellValue harus tersedia di components.js");
  const body = components.slice(start, end);

  assert.ok(body.includes("col.exportFormat"), "plainCellValue wajib memakai exportFormat bila tersedia");
  assert.ok(
    body.indexOf("col.exportFormat") < body.indexOf("col.format"),
    "exportFormat harus diproses sebelum format tampilan tabel"
  );
});

test("alamat Database Karyawan tampil dipotong di tabel tetapi diekspor lengkap", () => {
  // Tampilan tabel tetap memotong alamat agar kolom ringkas.
  assert.match(manajemenData, /const short = text\.length > 42 \? `\$\{text\.slice\(0, 42\)\}…` : text;/);

  // Kolom export wajib menyediakan alamat utuh (tanpa formatAddressCell).
  assert.match(
    manajemenData,
    /key: "alamat", label: "Alamat Domisili", format: \(v, r\) => formatAddressCell\(r\.alamat \|\| r\.alamat_domisili\), exportFormat: \(v, r\) => r\.alamat \|\| r\.alamat_domisili \|\| ""/
  );
  assert.match(
    manajemenData,
    /key: "alamat_ktp", label: "Alamat Sesuai KTP", format: \(v\) => formatAddressCell\(v\), exportFormat: \(v\) => v \|\| ""/
  );

  // Export Data koleksi Master Karyawan juga sudah memakai alamat lengkap.
  assert.ok(
    manajemenData.includes('label: "Alamat Domisili", getValue: (row) => row.alamat || row.alamat_domisili || ""'),
    "kolom tambahan export alamat domisili wajib memakai nilai lengkap"
  );
  assert.ok(
    manajemenData.includes('label: "Alamat Sesuai KTP", getValue: (row) => row.alamat_ktp || ""'),
    "kolom tambahan export alamat KTP wajib memakai nilai lengkap"
  );
});
