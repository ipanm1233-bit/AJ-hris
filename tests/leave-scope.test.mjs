import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  resolveLeaveBranchScope,
  filterEmployeesForLeaveBranch,
  filterLeaveRowsForEmployees,
  filterLeaveRowsForBranch,
  filterActiveLeaveEmployees
} from '../js/leave-scope.mjs';

test('filterActiveLeaveEmployees menyamakan kriteria aktif dengan Database Karyawan', () => {
  const employees = [
    { id: '1', nama_karyawan: 'Aktif Normal', aktif_tdk_aktif: 'AKTIF' },
    { id: '2', nama_karyawan: 'Aktif Spasi', aktif_tdk_aktif: ' aktif ' },
    { id: '3', nama_karyawan: 'Aktif Varian', aktif_tdk_aktif: 'AKTIF (PKWT)' },
    { id: '4', nama_karyawan: 'Alias Status', 'aktif/tidak_aktif': 'AKTIF' },
    { id: '5', nama: 'Hanya Field Nama', aktif_tdk_aktif: 'AKTIF' },
    { id: '6', nama_karyawan: 'Tidak Aktif', aktif_tdk_aktif: 'TIDAK AKTIF' },
    { id: '7', nama_karyawan: 'Resign', aktif_tdk_aktif: 'RESIGN' },
    { id: '8', nama_karyawan: '', nama: '', aktif_tdk_aktif: 'AKTIF' },
    { id: '9', nama_karyawan: '   ', aktif_tdk_aktif: '' },
    null
  ];
  const result = filterActiveLeaveEmployees(employees);
  assert.deepEqual(result.map(row => row.id), ['1', '2', '3', '4', '5']);
  assert.equal(result.find(row => row.id === '5').nama_karyawan, 'Hanya Field Nama');

  const cutiView = readFileSync(new URL('../js/views/cuti.js', import.meta.url), 'utf8');
  const manajemenCutiView = readFileSync(new URL('../js/views/manajemen-cuti.js', import.meta.url), 'utf8');
  assert.match(cutiView, /filterActiveLeaveEmployees\(snapK\)/);
  assert.match(manajemenCutiView, /filterActiveLeaveEmployees\(dataKaryawan\)/);
  assert.doesNotMatch(cutiView, /toUpperCase\(\)\s*===\s*"AKTIF"[^;]*nama_karyawan/);
  assert.doesNotMatch(manajemenCutiView, /toUpperCase\(\)\s*===\s*"AKTIF"[^;]*nama_karyawan/);
});

test('branch PIC with cuti.view_all is scoped to the account branch', () => {
  assert.equal(resolveLeaveBranchScope({ role: 'STAFF', branch: 'Malang', canViewAll: true }), 'Malang');
  assert.equal(resolveLeaveBranchScope({ role: 'STAFF', branch: 'Malang', canViewAll: false }), '');
  assert.equal(resolveLeaveBranchScope({ role: 'HRD', branch: 'Malang', canViewAll: true }), '');
});

test('Malang PIC only receives Malang employees and their leave rows', () => {
  const employees = [
    { nik: 'M-01', nama_karyawan: 'Gelora', cabang: 'MALANG' },
    { nik: 'C-01', nama_karyawan: 'Karyawan Cirebon', cabang: 'CIREBON' }
  ];
  const scopedEmployees = filterEmployeesForLeaveBranch(employees, 'Malang');
  assert.deepEqual(scopedEmployees.map(row => row.nik), ['M-01']);

  const leaveRows = [
    { id: '1', nik: 'M-01', nama_karyawan: 'Gelora', cabang: 'MALANG' },
    { id: '2', nik: 'C-01', nama_karyawan: 'Karyawan Cirebon', cabang: 'CIREBON' },
    { id: '3', nik: 'M-01', nama_karyawan: 'Gelora' },
    { id: '4', nik: 'UNKNOWN', nama_karyawan: 'Tidak Dikenal' }
  ];
  assert.deepEqual(filterLeaveRowsForBranch(leaveRows, scopedEmployees, 'Malang').map(row => row.id), ['1', '3']);
  assert.deepEqual(filterLeaveRowsForEmployees(leaveRows, scopedEmployees).map(row => row.id), ['1', '3']);
});
