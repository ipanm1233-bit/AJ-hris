'use strict';

/**
 * Kebijakan identitas & proteksi akun founder (IPAN MAULANA) untuk server.
 * Logika diselaraskan dengan js/founder-policy.mjs (browser/test).
 */
const FOUNDER_IDENTITY = Object.freeze({
  username: 'IPAN',
  nama: 'IPAN MAULANA',
  nik_master: '1112307980',
  nik_pengajuan: '150798'
});

const FOUNDER_NIKS = Object.freeze([
  FOUNDER_IDENTITY.nik_master,
  FOUNDER_IDENTITY.nik_pengajuan
]);

const FOUNDER_PROTECTED_MESSAGE =
  'Akun founder (IPAN MAULANA) dilindungi: akses, role, dan hak menunya tidak dapat diubah oleh siapa pun.';

function normalizeFounderText(value) {
  return String(value == null ? '' : value)
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

function normalizeFounderNik(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw || raw === '-' || /^(null|undefined)$/i.test(raw)) return '';
  return raw.replace(/\.0+$/, '');
}

function isFounderNik(value) {
  const nik = normalizeFounderNik(value);
  return Boolean(nik) && FOUNDER_NIKS.includes(nik);
}

function isFounderKey(value) {
  const raw = normalizeFounderText(value);
  if (!raw) return false;
  if (raw === FOUNDER_IDENTITY.username || raw === FOUNDER_IDENTITY.nama) return true;
  return isFounderNik(raw);
}

function isFounderIdentity(input = {}) {
  if (!input || typeof input !== 'object') return isFounderKey(input);
  const username = normalizeFounderText(
    input.username || input.id_user || input.user_id || (typeof input.id === 'string' ? input.id : '')
  );
  const nama = normalizeFounderText(
    input.nama || input.name || input.nama_karyawan || input.display_name || input.displayName
  );
  const nikCandidates = [
    input.nik,
    input.nik_karyawan,
    input.nik_pemohon,
    input.nik_target
  ].map(normalizeFounderNik).filter(Boolean);

  if (nikCandidates.some(isFounderNik)) return true;
  if (nama === FOUNDER_IDENTITY.nama) return true;
  if (username === FOUNDER_IDENTITY.username || username === FOUNDER_IDENTITY.nama) {
    const otherNik = nikCandidates.find(nik => nik && nik !== '-' && nik !== 'NULL' && nik !== 'UNDEFINED');
    return !otherNik || isFounderNik(otherNik);
  }
  return false;
}

function isFounderRecord(record = {}, id = '') {
  const data = record && typeof record === 'object' ? record : {};
  if (id && isFounderKey(id)) return true;
  return isFounderIdentity({
    ...data,
    username: data.username || data.id || data.user_id || id
  });
}

function isFounderSession(session) {
  return Boolean(session) && isFounderIdentity({
    username: session.username || session.id || session.user_id || (isFounderKey(session.uid) ? session.uid : ''),
    nik: session.nik || session.nik_karyawan,
    nama: session.nama || session.name
  });
}

module.exports = {
  FOUNDER_IDENTITY,
  FOUNDER_NIKS,
  FOUNDER_PROTECTED_MESSAGE,
  normalizeFounderText,
  normalizeFounderNik,
  isFounderNik,
  isFounderKey,
  isFounderIdentity,
  isFounderRecord,
  isFounderSession
};
