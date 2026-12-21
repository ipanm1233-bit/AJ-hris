import { employeeIsActive } from "./master-employee-dashboard.mjs";

const CENTRAL_LEAVE_ROLES = new Set(['HRD', 'HRGA', 'SUPERADMIN', 'DIREKTUR', 'GM']);

/**
 * Karyawan yang boleh tampil di layar cuti: status aktif menurut aturan yang
 * sama dengan Dashboard Data Karyawan (tahan spasi/alias status lama) dan
 * memiliki nama (field `nama_karyawan` atau fallback `nama`).
 * Karyawan berstatus TIDAK AKTIF / NONAKTIF / RESIGN tetap disembunyikan.
 */
export function filterActiveLeaveEmployees(employees = []) {
  const rows = [];
  (Array.isArray(employees) ? employees : []).forEach(employee => {
    if (!employee || !employeeIsActive(employee)) return;
    const currentName = String(employee.nama_karyawan ?? "");
    if (currentName.trim() !== "") {
      rows.push(employee);
      return;
    }
    const aliasName = String(employee.nama ?? "").trim();
    if (!aliasName) return;
    rows.push({ ...employee, nama_karyawan: aliasName });
  });
  return rows;
}

function normalizeToken(value) {
  return String(value || '').trim().toUpperCase();
}

export function resolveLeaveBranchScope({ role, branch, canViewAll }) {
  const normalizedRole = normalizeToken(role);
  const normalizedBranch = String(branch || '').trim();
  if (!canViewAll || !normalizedBranch || normalizedBranch === '-' || CENTRAL_LEAVE_ROLES.has(normalizedRole)) return '';
  return normalizedBranch;
}

export function filterEmployeesForLeaveBranch(employees, branch) {
  const target = normalizeToken(branch);
  if (!target) return [...(employees || [])];
  return (employees || []).filter(employee => normalizeToken(employee.cabang) === target);
}

export function filterLeaveRowsForEmployees(rows, employees) {
  const allowedNiks = new Set();
  const allowedNames = new Set();
  (employees || []).forEach(employee => {
    const nik = normalizeToken(employee.nik || employee.nik_karyawan);
    const name = normalizeToken(employee.nama_karyawan || employee.nama);
    if (nik) allowedNiks.add(nik);
    if (name) allowedNames.add(name);
  });
  return (rows || []).filter(row => {
    const nik = normalizeToken(row.nik || row.nik_karyawan);
    const name = normalizeToken(row.nama_karyawan || row.nama);
    return Boolean((nik && allowedNiks.has(nik)) || (name && allowedNames.has(name)));
  });
}

export function filterLeaveRowsForBranch(rows, employees, branch) {
  const target = normalizeToken(branch);
  if (!target) return [...(rows || [])];

  const allowedRows = new Set(filterLeaveRowsForEmployees(rows, employees));

  return (rows || []).filter(row => {
    const rowBranch = normalizeToken(row.cabang);
    if (rowBranch) return rowBranch === target;
    return allowedRows.has(row);
  });
}
