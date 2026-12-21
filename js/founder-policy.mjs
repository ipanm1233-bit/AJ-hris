/**
 * Kebijakan identitas & proteksi akun founder (IPAN MAULANA).
 *
 * Satu sumber kebenaran untuk browser/test: identitas founder dikenali dari
 * username IPAN, NIK master 1112307980, NIK Data_Pengajuan 150798, atau nama
 * IPAN MAULANA. Email sengaja TIDAK dipakai sebagai identifier karena email
 * ipanmaulana033@gmail.com dipakai bersama oleh banyak akun.
 */
export const FOUNDER_IDENTITY = Object.freeze({
  username: "IPAN",
  nama: "IPAN MAULANA",
  nik_master: "1112307980",
  nik_pengajuan: "150798"
});

export const FOUNDER_NIKS = Object.freeze([
  FOUNDER_IDENTITY.nik_master,
  FOUNDER_IDENTITY.nik_pengajuan
]);

export const FOUNDER_PROTECTED_MESSAGE =
  "Akun founder (IPAN MAULANA) dilindungi: akses, role, dan hak menunya tidak dapat diubah oleh siapa pun.";

export function normalizeFounderText(value) {
  return String(value == null ? "" : value)
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase();
}

export function normalizeFounderNik(value) {
  const raw = String(value == null ? "" : value).trim();
  if (!raw || raw === "-" || /^(null|undefined)$/i.test(raw)) return "";
  return raw.replace(/\.0+$/, "");
}

export function isFounderNik(value) {
  const nik = normalizeFounderNik(value);
  return Boolean(nik) && FOUNDER_NIKS.includes(nik);
}

export function isFounderKey(value) {
  const raw = normalizeFounderText(value);
  if (!raw) return false;
  if (raw === FOUNDER_IDENTITY.username || raw === FOUNDER_IDENTITY.nama) return true;
  return isFounderNik(raw);
}

export function isFounderIdentity(input = {}) {
  if (!input || typeof input !== "object") return isFounderKey(input);
  const username = normalizeFounderText(
    input.username || input.id_user || input.user_id || (typeof input.id === "string" ? input.id : "")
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
    // Username IPAN adalah founder. Pengecualian hanya bila record/ejaan itu
    // jelas milik NIK karyawan lain (bukan NIK founder).
    const otherNik = nikCandidates.find(nik => nik && nik !== "-" && nik !== "NULL" && nik !== "UNDEFINED");
    return !otherNik || isFounderNik(otherNik);
  }
  return false;
}

export function isFounderRecord(record = {}, id = "") {
  const data = record && typeof record === "object" ? record : {};
  if (id && isFounderKey(id)) return true;
  return isFounderIdentity({
    ...data,
    username: data.username || data.id || data.user_id || id
  });
}

export function isFounderSession(session) {
  return Boolean(session) && isFounderIdentity({
    username: session.username || session.id || session.user_id || (isFounderKey(session.uid) ? session.uid : ""),
    nik: session.nik || session.nik_karyawan,
    nama: session.nama || session.name
  });
}
