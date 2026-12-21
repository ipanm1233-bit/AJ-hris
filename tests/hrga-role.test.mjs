import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf-8");
const require = createRequire(import.meta.url);

test("role HRGA terdaftar di dropdown akun, preset RBAC, undangan, Form Builder, dan API admin", () => {
  const pengaturan = read("../js/views/pengaturan.js");
  assert.ok(pengaturan.includes('["HRD", "GM", "FINANCE", "SPV", "MANAGER", "BRANCH MANAGER"'));
  assert.ok(pengaturan.includes('"HRGA"'), "opsi role HRGA wajib ada di Pengaturan");
  assert.ok(pengaturan.includes('["HRD", "HRGA"].includes(session.role)'));

  const pengaturanHtml = read("../views/pengaturan.html");
  assert.ok(pengaturanHtml.includes('<option value="HRGA">'));

  const utils = read("../js/utils.js");
  const invStart = utils.indexOf('id="inv-role"');
  const invEnd = utils.indexOf("</select>", invStart);
  assert.ok(invStart > -1 && utils.slice(invStart, invEnd).includes('<option value="HRGA">HRGA</option>'));

  const formBuilder = read("../js/views/form-builder.js");
  assert.ok(formBuilder.includes('"MANAGER", "BRANCH MANAGER"]'));
  assert.ok(formBuilder.includes('"HRGA"'));

  const adminUser = read("../api/admin-user.js");
  assert.ok(adminUser.includes("'HRGA'"));
  assert.ok(adminUser.includes("roles: ['HRD', 'HRGA', 'SUPERADMIN']"));
});

test("auth.js: HRGA bagian dari menu, full access, manajemen, dan preset permission", () => {
  const auth = read("../js/auth.js");
  assert.ok(auth.includes('export const FULL_ACCESS_ROLES = ["HRD", "HRGA", "SUPERADMIN", "DIREKTUR"];'));
  assert.ok(auth.includes('export const CENTRAL_BRANCH_ROLES = ["HRD", "HRGA", "SUPERADMIN", "DIREKTUR", "GM", "FINANCE"];'));
  assert.ok(auth.includes('const _MANAGEMENT_ROLES = ["HRD", "HRGA", "SUPERADMIN", "DIREKTUR", "MANAGER", "SPV", "KOORDINATOR", "GM", "FINANCE", "GA", "BRANCH MANAGER"];'));
  assert.ok(auth.includes('"GA", "BRANCH MANAGER"]'));
  assert.ok(auth.includes('const MANAJEMEN_ROLES = ["SPV", "HRD", "HRGA", "GM", "FINANCE", "MANAGER", "BRANCH MANAGER"];'));
  assert.ok(auth.includes("ROLE_PERMISSIONS_PRESETS.HRGA = ROLE_PERMISSIONS_PRESETS.HRD;"));
  for (const menu of ["cuti", "kendaraan", "inventory", "pengaturan", "dokumen", "manajemen-data", "approval"]) {
    const pattern = new RegExp(`id: "${menu}"[^\\n]*"HRGA"`);
    assert.match(auth, pattern, `menu ${menu} wajib dapat diakses HRGA`);
  }
});

test("firestore.rules: HRGA diakui sebagai role HRD/manajemen dan to-do morning brief dibatasi per uid", () => {
  const rules = read("../firestore.rules");
  assert.ok(rules.includes("function isHrd() { return role() in ['HRD', 'HRGA', 'SUPERADMIN']; }"));
  assert.ok(rules.includes("function isManagement() { return role() in ['HRD', 'HRGA', 'SUPERADMIN', 'GM', 'DIREKTUR', 'MANAGER', 'BRANCH MANAGER', 'SPV', 'ATASAN']; }"));
  assert.ok(rules.includes("function isCentralManagement() { return role() in ['HRD', 'HRGA', 'SUPERADMIN', 'GM', 'DIREKTUR']; }"));
  assert.ok(rules.includes("allow write: if role() in ['HRD', 'HRGA', 'SUPERADMIN', 'DIREKTUR'];"));
  assert.ok(rules.includes("allow write: if role() in ['HRD', 'HRGA', 'SUPERADMIN', 'GA'];"));
  const todoStart = rules.indexOf("match /morning_brief_todos/{id}");
  assert.ok(todoStart > -1, "rules morning_brief_todos wajib ada");
  const todoBlock = rules.slice(todoStart, rules.indexOf("\n    }", todoStart) + 1);
  assert.match(todoBlock, /allow create: if signedIn\(\) && request\.resource\.data\.uid == request\.auth\.uid;/);
  assert.match(todoBlock, /allow read, delete: if signedIn\(\) && resource\.data\.uid == request\.auth\.uid;/);
  assert.match(todoBlock, /allow update: if signedIn\(\)\s*&& resource\.data\.uid == request\.auth\.uid\s*&& request\.resource\.data\.uid == request\.auth\.uid;/);
});

test("view terkait mengenali role HRGA seperti HRD", () => {
  const dashboard = read("../js/views/dashboard.js");
  assert.ok(dashboard.includes('const isHrd = ["HRD", "HRGA"].includes(session.role) || session.role === "SUPERADMIN";'));
  assert.ok(dashboard.includes('["HRD", "HRGA", "SUPERADMIN"].includes(String(session?.role || "").toUpperCase())'));

  const kendaraan = read("../js/views/kendaraan.js");
  assert.ok(kendaraan.includes('const isHrd = ["HRD", "HRGA", "SUPERADMIN", "GA"].includes((session.role || "").toUpperCase());'));

  const dokumen = read("../js/views/dokumen.js");
  assert.ok(dokumen.includes('const isHrd = ["HRD", "HRGA"].includes(session.role) || session.role === "SUPERADMIN";'));

  const cuti = read("../js/views/cuti.js");
  assert.ok(cuti.includes("FULL_ACCESS_ROLES.includes(role)"), "cuti memakai FULL_ACCESS_ROLES sehingga HRGA otomatis full access");

  const approval = read("../js/views/approval.js");
  assert.ok(approval.includes('myRole === "HRGA"'));
  assert.ok(approval.includes('["HRD", "HRGA", "SUPERADMIN"].includes(actingRole)') || approval.includes('["HRD", "HRGA", "HR", "SUPERADMIN"].includes(actingRole)'));
});

test("employee-profile: inferensi role mengenali HRGA", () => {
  const profilePath = new URL("../lib/employee-profile.js", import.meta.url);
  assert.ok(existsSync(profilePath));
  const { inferRoleFromEmployee } = require("../lib/employee-profile.js");
  assert.equal(inferRoleFromEmployee({ jabatan: "HRGA STAFF" }), "HRGA");
  assert.equal(inferRoleFromEmployee({ divisi: "GENERAL AFFAIRS" }), "HRGA");
  assert.equal(inferRoleFromEmployee({ role: "HRGA" }), "HRGA");
  assert.equal(inferRoleFromEmployee({ jabatan: "STAFF HRD" }), "HRD");
});

test("popup morning brief memiliki to-do list berdeadline dan scheduler pengingat", () => {
  const dashboard = read("../js/views/dashboard.js");
  assert.ok(dashboard.includes('id="morning-brief-todo-form"'));
  assert.ok(dashboard.includes('id="morning-brief-todo-title"'));
  assert.ok(dashboard.includes('id="morning-brief-todo-date"'));
  assert.ok(dashboard.includes('id="morning-brief-todo-time"'));
  assert.ok(dashboard.includes('id="morning-brief-todo-submit"'));
  assert.ok(dashboard.includes("COL.MORNING_BRIEF_TODOS"));
  assert.ok(dashboard.includes("fetchMorningBriefTodos(session)"));
  assert.match(dashboard, /where\("uid", "==", uid\)/);
  assert.ok(dashboard.includes('sections.includes("todos")'));
  assert.ok(dashboard.includes("bindMorningBriefTodoForm(modal, session, data)"));

  const app = read("../js/app.js");
  assert.ok(app.includes("startMorningBriefReminderScheduler(session)"));
  assert.ok(app.includes("buildTodoReminderCandidates"));
  assert.ok(app.includes("showNotification"));
  assert.ok(app.includes("markTodoReminderSent"));
  assert.ok(app.includes("COL.MORNING_BRIEF_TODOS"));

  const firebaseConfig = read("../js/firebase-config.js");
  assert.ok(firebaseConfig.includes('MORNING_BRIEF_TODOS: "morning_brief_todos"'));
});

test("founder-policy: identitas IPAN MAULANA dikenali konsisten di browser dan server", async () => {
  const browser = await import("../js/founder-policy.mjs");
  const server = require("../lib/founder-policy.js");
  for (const mod of [browser, server]) {
    assert.equal(mod.isFounderIdentity({ username: "IPAN" }), true);
    assert.equal(mod.isFounderIdentity({ username: "ipan maulana" }), true);
    assert.equal(mod.isFounderIdentity({ nik: "1112307980" }), true);
    assert.equal(mod.isFounderIdentity({ nik: 150798 }), true);
    assert.equal(mod.isFounderIdentity({ nama: "IPAN MAULANA" }), true);
    assert.equal(mod.isFounderIdentity({ username: "IPAN", nik: "999" }), false);
    assert.equal(mod.isFounderIdentity({ username: "IPAN2", nama: "Budi", nik: "123" }), false);
    assert.equal(mod.isFounderKey("IPAN"), true);
    assert.equal(mod.isFounderKey("150798"), true);
    assert.equal(mod.isFounderKey("BUDI"), false);
    assert.equal(mod.isFounderRecord({ id: "IPAN", role: "STAFF" }, "IPAN"), true);
    assert.equal(mod.isFounderSession({ username: "IPAN", role: "STAFF", nik: "150798" }), true);
    assert.equal(mod.isFounderSession({ username: "BUDI", role: "HRD", nik: "123" }), false);
    assert.ok(mod.FOUNDER_PROTECTED_MESSAGE.includes("IPAN MAULANA"));
  }
});

test("founder: server, sesi, dan login memaksa SUPERADMIN serta menolak perubahan akun/hak akses", () => {
  const auth = read("../js/auth.js");
  assert.ok(auth.includes("if (isFounderSession(parsed))"));
  assert.ok(auth.includes('parsed.role = "SUPERADMIN";'));
  assert.ok(auth.includes("if (isFounderSession(payload))"));
  assert.ok(auth.includes('payload.role = "SUPERADMIN";'));
  assert.ok(auth.includes('if (isFounderSession(session)) return MENU_CONFIG.slice();'));
  assert.ok(auth.includes('if (!session || isFounderSession(session)) return null;'));
  assert.ok(auth.includes('const rows = (isFounderSession(session) || [\'HRD\', \'HRGA\', \'SUPERADMIN\'].includes(role))'));
  assert.ok(auth.includes("role: founder ? 'SUPERADMIN' : String(p.role || 'STAFF').toUpperCase(),"));

  const security = read("../lib/security.js");
  assert.ok(security.includes("return { ...profile, role: 'SUPERADMIN', active: true };"));
  assert.ok(security.includes("&& !isFounderSession(user)"));

  const adminUser = read("../api/admin-user.js");
  assert.ok(adminUser.includes("FOUNDER_PROTECTED_MESSAGE"));
  assert.ok(adminUser.includes("isFounderRecord(existing, username)"));

  const login = read("../api/auth-login.js");
  assert.ok(login.includes("function applyFounderAccess(profile)"));
  assert.ok(login.includes("role: 'SUPERADMIN', active: true, status_akun: 'AKTIF'"));

  const google = read("../handlers/auth-google.js");
  assert.ok(google.includes("const founder = isFounderIdentity({ username, nik, nama, id: userId });"));
  assert.ok(google.includes("role: founder ? 'SUPERADMIN'"));
});

test("founder: UI pengaturan mengunci akun & hak akses founder dan rules melindunginya", () => {
  const pengaturan = read("../js/views/pengaturan.js");
  assert.ok(pengaturan.includes("FOUNDER_PROTECTED_MESSAGE"));
  assert.ok(pengaturan.includes("if ((existing && isFounderRecord(existing, existing.id)) || isFounderRecord(payload))"));
  assert.ok(pengaturan.includes("if (isSelectedFounder())"));
  assert.ok(pengaturan.includes("applyFounderLock(founderTarget);"));
  assert.ok(pengaturan.includes("applyFormFounderLock(true);"));
  assert.ok(pengaturan.includes("const mergeableUsers = allUsers.filter(user => !isFounderRecord(user, user.id));"));

  const html = read("../views/pengaturan.html");
  assert.ok(html.includes('id="rbac-founder-lock"'));
  assert.ok(html.includes('id="rbac-form-founder-lock"'));

  const rules = read("../firestore.rules");
  assert.ok(rules.includes("function isFounderToken()"));
  assert.ok(rules.includes("function founderString(value)"));
  assert.ok(rules.includes("function isFounderData(data)"));
  assert.ok(rules.includes("allow create: if isHrd() && !founderString(id) && !isFounderData(request.resource.data);"));
  assert.ok(rules.includes("allow update: if isHrd() && !founderString(id)"));
  assert.ok(rules.includes("allow delete: if isHrd() && !founderString(id) && !isFounderData(resource.data);"));
  assert.ok(rules.includes("function role() { return signedIn() ? (isFounderToken() ? 'SUPERADMIN' : request.auth.token.get('role', 'STAFF')) : 'ANONYMOUS'; }"));

  const storage = read("../storage.rules");
  assert.ok(storage.includes("function isFounderToken()"));
  assert.ok(storage.includes("function isHrd() { return role() in ['HRD', 'HRGA', 'SUPERADMIN']; }"));
});

test("HRGA diselaraskan di komponen, pencarian, scope, dan akses server lintas cabang", () => {
  const components = read("../js/components.js");
  assert.ok(components.includes('["HRD", "SUPERADMIN"].includes(String(_crudSession?.role || "").toUpperCase())'));
  assert.ok(components.includes('|| String(_crudSession?.role || "").toUpperCase() === "HRGA"'));
  assert.ok(components.includes('const isHrd = ["HRD", "HRGA", "SUPERADMIN", "ADMIN"].includes((session?.role || "").toUpperCase());'));

  const globalSearch = read("../js/global-search.js");
  assert.ok(globalSearch.includes('roles: ["HRD", "HRGA", "SUPERADMIN"]'));
  assert.ok(globalSearch.includes('const isHrdRole = ["HRD", "HRGA", "SUPERADMIN"].includes(userRole);'));

  const leaveScope = read("../js/leave-scope.mjs");
  assert.ok(leaveScope.includes("const CENTRAL_LEAVE_ROLES = new Set(['HRD', 'HRGA', 'SUPERADMIN', 'DIREKTUR', 'GM']);"));

  const salesTrack = read("../js/views/sales-track.js");
  assert.ok(salesTrack.includes('const isSuperOrHrd = ["SUPERADMIN", "ADMIN", "HRD", "HRGA", "DIREKTUR", "DIRECTOR", "GM"].includes(userRole);'));
  assert.ok(salesTrack.includes("const resolveSalesBranch ="));

  const salesAccess = read("../lib/sales-tracking-access.js");
  assert.ok(salesAccess.includes("const PRIVILEGED = new Set(['HRD', 'HRGA', 'SUPERADMIN', 'ADMIN', 'DIREKTUR', 'DIRECTOR', 'GM']);"));

  const trainingAccess = read("../lib/training-access.js");
  assert.ok(trainingAccess.includes("const HRD = ['HRD', 'HRGA', 'SUPERADMIN'];"));
});

test("SUPERADMIN/founder dapat mengelola pengguna dan hak akses menu sistem", () => {
  const pengaturan = read("../js/views/pengaturan.js");
  assert.ok(pengaturan.includes('const isHrd = ["HRD", "HRGA"].includes(session.role) || ["SUPERADMIN"].includes(session.role) || isFounderSession(session);'));
  assert.match(pengaturan, /if \(isSelectedFounder\(\)\) \{\r?\n  const firstEditable = users\.find\(u => !isFounderUser\(u, u\.username \|\| u\.id\)\);\r?\n  if \(firstEditable\) select\.value = firstEditable\.username \|\| firstEditable\.id;\r?\n \}/);

  const auth = read("../js/auth.js");
  assert.ok(auth.includes('if (["HRD", "HRGA"].includes(session.role.toUpperCase()) || session.role.toUpperCase() === "SUPERADMIN") return true;'));

  const approval = read("../js/views/approval.js");
  assert.ok(approval.includes('const isHrd = ["HRD", "HRGA"].includes(session.role) || session.role === "SUPERADMIN";'));
});

test("asset version dinaikkan agar modul baru tidak tertahan cache", () => {
  const app = read("../js/app.js");
  const index = read("../index.html");
  const versionMatch = app.match(/const APP_ASSET_VERSION = "([^"]+)";/);
  assert.ok(versionMatch, "APP_ASSET_VERSION harus ada");
  assert.ok(index.includes(`js/app.js?v=${versionMatch[1]}`));
});
