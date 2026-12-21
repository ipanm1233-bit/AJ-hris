const crypto = require('crypto');
const { getFirebaseAdmin } = require('./firebase-admin.js');
const { supabaseConfigured } = require('./supabase.js');
const { consumeMemoryBucket, consumeDistributedBucket } = require('./rate-limit.js');
const { isFounderIdentity, isFounderSession } = require('./founder-policy.js');

function getClientIp(req) {
  const forwarded = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || req.socket?.remoteAddress || 'unknown';
}

function applyRateLimitHeaders(res, result) {
  res.setHeader('X-RateLimit-Limit', String(result.limit));
  res.setHeader('X-RateLimit-Remaining', String(result.remaining));
  res.setHeader('X-RateLimit-Reset', String(Math.ceil(result.resetAt / 1000)));
}

function rejectRateLimit(req, res, result) {
  applyRateLimitHeaders(res, result);
  res.setHeader('Retry-After', String(Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1000))));
  res.status(429).json({ success: false, error: 'Terlalu banyak permintaan. Silakan coba kembali beberapa saat lagi.' });
  return false;
}

function enforceRateLimit(req, res, options = {}) {
  const {
    namespace = 'default',
    limit = 30,
    windowMs = 60_000,
    key = getClientIp(req)
  } = options;
  const result = consumeMemoryBucket({ namespace, limit, windowMs, key });
  if (!result.allowed) return rejectRateLimit(req, res, result);
  applyRateLimitHeaders(res, result);
  return true;
}

let distributedRetryAt = 0;

/**
 * Rate limit dua lapis untuk endpoint berisiko. Lapisan memori selalu jalan;
 * lapisan Supabase mencegah bypass antar-instance Vercel. Jika Supabase belum
 * dikonfigurasi atau sedang gangguan, permintaan tetap dilayani dengan batas
 * memori (fail-safe, bukan fail-open tanpa batas).
 */
async function enforceDistributedRateLimit(req, res, options = {}) {
  const {
    namespace = 'default',
    limit = 30,
    windowMs = 60_000,
    key = getClientIp(req),
    distributed = true
  } = options;

  if (!enforceRateLimit(req, res, { namespace: `${namespace}-memory`, limit, windowMs, key })) return false;
  if (!distributed || !supabaseConfigured()) return true;
  if (Date.now() < distributedRetryAt) return true;

  try {
    const result = await consumeDistributedBucket({ namespace, limit, windowMs, key });
    if (!result.allowed) return rejectRateLimit(req, res, result);
    applyRateLimitHeaders(res, result);
    return true;
  } catch (error) {
    distributedRetryAt = Date.now() + 60_000;
    console.warn('[security] Distributed rate limit unavailable; memory limit still active:', error.message);
    return true;
  }
}

function getBearerToken(req) {
  const header = String(req.headers?.authorization || '');
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

function normalizeRole(value) {
  return String(value || 'STAFF').trim().toUpperCase();
}

function normalizeBranch(value) {
  return String(value || '').trim().toLowerCase();
}

function isFirestoreQuotaError(error) {
  const code = String(error?.code ?? '');
  const message = String(error?.message || error?.details || '').toLowerCase();
  return code === '8' || code.includes('resource-exhausted') || message.includes('quota exceeded') || message.includes('resource_exhausted');
}

function publicAuthEmail(value) {
  const email = String(value || '').trim();
  return email.endsWith('@auth.andelajaya.internal') ? '' : email;
}

function authProfileFromClaims(uid, decoded = {}) {
  const profile = {
    uid,
    id: decoded.username || uid,
    email: publicAuthEmail(decoded.email),
    role: normalizeRole(decoded.role),
    branch: String(decoded.branch || '').trim(),
    division: String(decoded.division || '').trim(),
    active: decoded.active !== false,
    username: decoded.username || '',
    nik: decoded.nik || '',
    name: decoded.name || decoded.username || '',
    position: decoded.position || '-',
    photo_url: decoded.picture || null,
    must_change_password: decoded.password_change_required === true,
    auth_provider: decoded.auth_provider || '',
    profile_verification_required: decoded.profile_verification_required === true,
    profile_verified_at: decoded.profile_verified_at || null,
    last_location: null,
    linked: Boolean(decoded.username || decoded.role || decoded.nik)
  };
  return applyFounderAccess(profile);
}

/**
 * Founder selalu memiliki akses penuh; role/active yang tersimpan tidak boleh
 * menurunkan hak aksesnya.
 */
function applyFounderAccess(profile) {
  if (!profile) return profile;
  if (isFounderIdentity({ username: profile.username, nik: profile.nik, nama: profile.nama || profile.name }) ||
      isFounderSession(profile)) {
    return { ...profile, role: 'SUPERADMIN', active: true };
  }
  return profile;
}

async function loadAuthProfile(db, uid, decoded = {}) {
  let profile = {};
  try {
    const profileSnap = await db.collection('auth_profiles').doc(uid).get();
    profile = profileSnap.exists ? profileSnap.data() : {};
  } catch (error) {
    if (!isFirestoreQuotaError(error)) throw error;
    console.warn('[security] Firestore profile quota exhausted; using verified Firebase claims.');
    return authProfileFromClaims(uid, decoded);
  }
  const hasProfileIdentity = Boolean(profile.username || profile.role || profile.nik || profile.email || profile.auth_email);
  const hasClaimIdentity = Boolean(decoded.username || decoded.role || decoded.nik);
  const publicEmail = publicAuthEmail(profile.email)
    || publicAuthEmail(decoded.email)
    || publicAuthEmail(profile.auth_email)
    || '';
  return applyFounderAccess({
    uid,
    id: profile.id || profile.username || uid,
    email: publicEmail,
    role: normalizeRole(profile.role || decoded.role),
    branch: String(profile.cabang || decoded.branch || '').trim(),
    division: String(profile.divisi || decoded.division || '').trim(),
    active: decoded.active !== false && profile.active !== false,
    username: profile.username || '',
    nik: profile.nik || '',
    name: profile.nama || decoded.name || '',
    position: profile.posisi || '-',
    photo_url: profile.foto_url || null,
    must_change_password: profile.must_change_password === true || decoded.password_change_required === true,
    auth_provider: profile.auth_provider || decoded.auth_provider || '',
    profile_verification_required: profile.profile_verification_required === true,
    profile_verified_at: profile.profile_verified_at || null,
    last_location: profile.last_location || null,
    linked: hasProfileIdentity || hasClaimIdentity
  });
}

async function requireFirebaseAuth(req, res, options = {}) {
  const token = getBearerToken(req);
  if (!token) {
    res.status(401).json({ success: false, error: 'Sesi login diperlukan.' });
    return null;
  }

  try {
    const { admin, db, error } = getFirebaseAdmin();
    if (!admin || !db) throw new Error(error || 'Firebase Admin belum tersedia.');
    const decoded = await admin.auth().verifyIdToken(token, true);
    await verifyAppCheck(req, admin);
    const user = await loadAuthProfile(db, decoded.uid, decoded);
    if (!user.active) {
      res.status(403).json({ success: false, error: 'Akun sudah dinonaktifkan.' });
      return null;
    }
    if (!user.linked) {
      res.status(403).json({
        success: false,
        code: 'ACCOUNT_NOT_LINKED',
        error: 'Akun Google ini belum ditautkan ke data karyawan. Hubungi HRD.'
      });
      return null;
    }
    if (user.profile_verification_required && !isFounderSession(user) && options.allowProfileVerificationRequired !== true) {
      res.status(403).json({
        success: false,
        code: 'PROFILE_VERIFICATION_REQUIRED',
        error: 'Lengkapi verifikasi data diri terlebih dahulu sebelum melanjutkan.'
      });
      return null;
    }
    if (decoded.password_change_required === true && options.allowPasswordChangeRequired !== true) {
      res.status(403).json({ success: false, error: 'Password wajib diperbarui sebelum melanjutkan.' });
      return null;
    }

    const allowedRoles = (options.roles || []).map(normalizeRole);
    if (allowedRoles.length && !allowedRoles.includes(user.role) && !isFounderSession(user)) {
      res.status(403).json({ success: false, error: 'Anda tidak memiliki hak untuk menjalankan tindakan ini.' });
      return null;
    }
    return { admin, db, decoded, user };
  } catch (error) {
    console.warn('[security] Firebase token rejected:', error.code || error.message);
    res.status(401).json({ success: false, error: 'Sesi tidak valid atau telah berakhir. Silakan login kembali.' });
    return null;
  }
}

async function verifyAppCheck(req, admin) {
  if (process.env.REQUIRE_APP_CHECK !== 'true') return true;
  const appCheckToken = String(req.headers?.['x-firebase-appcheck'] || '');
  if (!appCheckToken) throw new Error('App Check token is required.');
  await admin.appCheck().verifyToken(appCheckToken);
  return true;
}

function requireCronSecret(req, res) {
  const expected = process.env.CRON_SECRET;
  const actual = getBearerToken(req);
  if (!expected) {
    res.status(503).json({ success: false, error: 'CRON_SECRET belum dikonfigurasi.' });
    return false;
  }
  const expectedBuffer = Buffer.from(expected);
  const actualBuffer = Buffer.from(actual);
  const valid = expectedBuffer.length === actualBuffer.length && crypto.timingSafeEqual(expectedBuffer, actualBuffer);
  if (!valid) {
    res.status(401).json({ success: false, error: 'Cron authorization tidak valid.' });
    return false;
  }
  return true;
}

async function writeAuditLog(db, req, actor, event) {
  try {
    await db.collection('audit_logs').add({
      actor_uid: actor?.uid || 'SYSTEM',
      actor_name: actor?.name || actor?.username || 'SYSTEM',
      actor_role: actor?.role || 'SYSTEM',
      actor_branch: actor?.branch || '',
      action: String(event.action || 'UNKNOWN').slice(0, 80),
      module: String(event.module || '').slice(0, 80),
      record_id: String(event.recordId || '').slice(0, 180),
      success: event.success !== false,
      metadata: event.metadata || {},
      ip_hash: crypto.createHash('sha256').update(getClientIp(req)).digest('hex'),
      user_agent: String(req.headers?.['user-agent'] || '').slice(0, 300),
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.warn('[security] Audit log write failed:', error.message);
  }
}

function assertAllowedKeys(body, allowedKeys) {
  const extras = Object.keys(body || {}).filter(key => !allowedKeys.includes(key));
  if (extras.length) throw new Error(`Field tidak diizinkan: ${extras.join(', ')}`);
}

function isSameBranch(user, branch) {
  return Boolean(normalizeBranch(user?.branch)) && normalizeBranch(user.branch) === normalizeBranch(branch);
}

module.exports = {
  enforceRateLimit,
  enforceDistributedRateLimit,
  getBearerToken,
  getClientIp,
  normalizeRole,
  normalizeBranch,
  isFirestoreQuotaError,
  authProfileFromClaims,
  requireFirebaseAuth,
  verifyAppCheck,
  requireCronSecret,
  writeAuditLog,
  assertAllowedKeys,
  isSameBranch
};
