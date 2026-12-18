import { initializeApp } from "https://www.gstatic.com/firebasejs/10.13.0/firebase-app.js";
import {
 initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
 collection, doc, getDoc, getDocs, getDocsFromCache, addDoc, setDoc, updateDoc, deleteDoc,
 query, where, orderBy, limit, onSnapshot, writeBatch, serverTimestamp,
 Timestamp, increment, arrayUnion
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-firestore.js";

// TAMBAHKAN IMPORT STORAGE DI SINI
import { getStorage, ref, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/10.13.0/firebase-storage.js";
import { getMessaging, isSupported, onMessage } from "https://www.gstatic.com/firebasejs/10.13.0/firebase-messaging.js"; 
import {
 getAuth, signInWithCustomToken, signOut as firebaseSignOut, onAuthStateChanged,
 setPersistence, browserLocalPersistence, browserSessionPersistence
} from "https://www.gstatic.com/firebasejs/10.13.0/firebase-auth.js";
import { initializeAppCheck, ReCaptchaEnterpriseProvider, getToken as getAppCheckToken } from "https://www.gstatic.com/firebasejs/10.13.0/firebase-app-check.js";
// Pastikan versinya (10.7.1) sama dengan versi firebase-app.js yang Anda gunakan di baris atas

let firebaseConfig = {
 apiKey: "AIzaSyB7hYGj4DmellhfggbDbzQdubeL3T8lKHM",
 authDomain: "gen-lang-client-0670613891.firebaseapp.com",
 projectId: "gen-lang-client-0670613891",
 storageBucket: "gen-lang-client-0670613891.firebasestorage.app",
 messagingSenderId: "558851473740",
 appId: "1:558851473740:web:bb87504a9d5f324aec4fe9"
};

let customDbId = "ai-studio-ajhris-b3979000-ada8-4821-9f1a-49af228e2acb";

try {
 const resp = await fetch("/firebase-applet-config.json");
 if (resp.ok) {
 const config = await resp.json();
 if (config && config.apiKey && config.projectId) {
 firebaseConfig = config;
 if (config.firestoreDatabaseId) {
 customDbId = config.firestoreDatabaseId;
 }
 }
 }
} catch (e) {
 console.warn("Using fallback firebase config:", e);
}

export const app = initializeApp(firebaseConfig);
export { firebaseConfig };
export const auth = getAuth(app);
export let appCheck = null;
if (firebaseConfig.recaptchaSiteKey) {
 try {
  appCheck = initializeAppCheck(app, {
   provider: new ReCaptchaEnterpriseProvider(firebaseConfig.recaptchaSiteKey),
   isTokenAutoRefreshEnabled: true
  });
 } catch (error) {
  console.warn('Firebase App Check initialization failed:', error.message);
 }
}
export let messaging = null;

// Cek dulu apakah HP/Browser mendukung notifikasi sebelum menyalakan fiturnya
isSupported().then((supported) => {
 if (supported) {
 messaging = getMessaging(app);

 // PENTING: onBackgroundMessage di firebase-messaging-sw.js HANYA menangani
 // notifikasi saat tab tidak aktif/browser diminimize. Saat tab HRIS sedang
 // dibuka & difokus (foreground), pesan FCM TIDAK otomatis tampil kecuali
 // ditangkap manual di sini lewat onMessage().
 onMessage(messaging, (payload) => {
 const title = (payload.notification && payload.notification.title) || "HRIS Andela Jaya";
 const body = (payload.notification && payload.notification.body) || "Ada pembaruan baru.";
 const link = payload.data ? payload.data.link : "";

 if (typeof Notification !== "undefined" && Notification.permission === "granted") {
 const n = new Notification(title, { body, icon: "/assets/icon-192x192.png" });
 n.onclick = () => {
 window.focus();
 if (link) {
 window.location.hash = link.startsWith("#") ? link : "#" + link;
 }
 n.close();
 };
 }
 });
 } else {
 console.log("Firebase Messaging tidak didukung di tab ini (Harus Add to Home Screen).");
 }
}).catch((err) => {
 console.log("Gagal mengecek dukungan messaging:", err);
});

const firestoreSettings = {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
};

export const db = customDbId 
  ? initializeFirestore(app, firestoreSettings, customDbId)
  : initializeFirestore(app, firestoreSettings);

// INISIALISASI STORAGE
export const storage = getStorage(app);

// Helper exports (tambahkan ref, uploadBytes, getDownloadURL)
export {
 collection, doc, getDoc, getDocs, getDocsFromCache, addDoc, setDoc, updateDoc, deleteDoc,
 query, where, orderBy, limit, onSnapshot, writeBatch, serverTimestamp,
 Timestamp, increment, ref, uploadBytes, getDownloadURL, arrayUnion
};

export {
 signInWithCustomToken, firebaseSignOut, onAuthStateChanged, setPersistence,
 browserLocalPersistence, browserSessionPersistence
};
export { getAppCheckToken };

// Daftar Koleksi
export const COL = {
 USERS: "users",
 USER_PERMISSIONS: "user_permissions",
 MASTER_KARYAWAN: "master_karyawan",
 MASTER_DIVISI: "master_divisi",
 MASTER_CUTI: "master_cuti",
 MASTER_KENDARAAN: "master_kendaraan",
 MASTER_INVENTORY: "master_inventory",
 MASTER_KONTRAK: "master_kontrak",
 MASTER_SOAL_KPI: "master_soal_kpi",
 FORM_CONFIG: "form_config",
 FORM_PUBLIC_LINKS: "form_public_links",
 DATA_PENGAJUAN: "data_pengajuan",
 BROADCAST: "broadcast",
 LOG_SP_KONSELING: "log_sp_konseling",
 DATA_PEMANGGILAN: "data_pemanggilan",
 LOG_PENILAIAN_KPI: "log_penilaian_kpi",
 TUGAS_KPI_360: "tugas_kpi_360",
 LOG_KENDARAAN_FUEL: "log_kendaraan_fuel",
 LOG_KENDARAAN_SERVICE: "log_kendaraan_service",
 LOG_KENDARAAN_COMPLIANCE: "log_kendaraan_compliance",
 LOG_INVENTORY_PENGAMBILAN: "log_inventory_pengambilan",
 STOCK_OPNAME: "stock_opname",
 EVALUASI_KONTRAK: "evaluasi_kontrak",
 LOG_OFFBOARDING: "log_offboarding",
 KONFIGURASI_EMAIL: "konfigurasi_email",
 REKRUTMEN_PELAMAR: "pelamar_ats",
 DATA_REKRUTMEN: "data_rekrutmen",
 PELAMAR: "pelamar_ats",
 ATS_VACANCIES: "data_rekrutmen",
 ATS_CANDIDATES: "pelamar_ats",
 ATS_INTERVIEWS: "ats_interviews",
 ATS_RULES: "ats_rules",
 ATS_STATUS_HISTORY: "ats_status_history",
 GIMMICK_SOP: "gimmick_sop",
 SOP_DOKUMEN: "sop_dokumen",
 SOP_AUDIT: "sop_audit",
 SOP_PROJECTS: "sop_projects",
 SOP_PROJECT_ITEMS: "sop_project_items",
 PIP_PROGRAMS: "pip_programs",
 PERATURAN_PERUSAHAAN: "peraturan_perusahaan",
 GIMMICK_MASTER: "master_gimmick",
 GIMMICK_STOK: "gimmick_stok",
 GIMMICK_DISTRIBUSI: "gimmick_distribusi",
 GIMMICK_EFEKTIVITAS: "gimmick_efektivitas",
 KALENDER_HR: "kalender_hr_events",
 SIKLUS_KARYAWAN: "siklus_karyawan",
 UANG_MAKAN_EXPEDISI: "uang_makan_expedisi",
 NOTIFICATIONS: "notifications",
 MORNING_BRIEF_TODOS: "morning_brief_todos",
 APP_SETTINGS: "app_settings",
 DATA_ABSENSI: "data_absensi",
 LOG_LEMBUR: "log_lembur",
 OVERTIME_ORDERS: "overtime_orders",
 OVERTIME_PROPOSALS: "overtime_proposals",
 OVERTIME_APPROVALS: "overtime_approvals",
 OVERTIME_REALIZATIONS: "overtime_realizations",
 OVERTIME_CALCULATIONS: "overtime_calculation_details",
 OVERTIME_AUDIT_LOGS: "overtime_audit_logs",
 OVERTIME_PAYROLL_BATCHES: "overtime_payroll_batches",
 OVERTIME_SETTINGS: "overtime_settings",
 LOG_KASBON: "log_kasbon",
 DATA_TRAINING: "data_training",
 TRAINING_TNA_CAMPAIGNS: "training_tna_campaigns",
 TRAINING_TNA_ASSIGNMENTS: "training_tna_assignments",
 TRAINING_NEEDS: "training_needs",
 TRAINING_PLANS: "training_plans",
 TRAINING_PROGRESS: "training_progress",
 TRAINING_AUDIT_LOGS: "training_audit_logs",
 PERFORMANCE_REVIEW: "performance_review",
 KPI_MASTER: "kpi_master",
 KPI_SCORECARD_TEMPLATES: "kpi_scorecard_templates",
 KPI_SCORECARDS: "kpi_2027_scorecards",
 KPI_REVIEWS: "kpi_2027_reviews",
 KPI_COACHING: "kpi_2027_coaching_actions",
 KPI_AUDIT: "kpi_2027_audit_logs",
 KPI_SETTINGS: "kpi_2027_settings",
 SIGN_DOCUMENTS: "sign_documents",
 TARGET_BULANAN_KPI: "target_bulanan_kpi",
 SALES_KINERJA_BULANAN: "sales_kinerja_bulanan",
 SALES_DSR_BULANAN: "sales_dsr_bulanan",
 SALES_ALIAS_MAP: "sales_alias_map",
 SALES_ACHIEVEMENT_IMPORT: "sales_achievement_import",
 EVALUATION_CYCLES: "evaluation_cycles",
 LOG_PENILAIAN_HARIAN: "log_penilaian_harian",
 MASTER_REIMBURSEMENT_TYPE: "master_reimbursement_type",
 DATA_REIMBURSEMENT: "data_reimbursement",
  HR_CASES: "hr_cases",
  HR_CASE_ACTION_PLANS: "hr_case_action_plans",
  HR_CASE_FOLLOWUPS: "hr_case_followups",
  HR_CASE_AUDIT_LOGS: "hr_case_audit_logs",
  MASTER_STORES: "master_stores",
  FIELD_VISIT_REQUESTS: "field_visit_requests",
  FIELD_VISIT_REPORTS: "field_visit_reports",
  FIELD_VISIT_REPORT_ITEMS: "field_visit_report_items",
  FIELD_VISIT_FOLLOWUPS: "field_visit_followups",
  FIELD_VISIT_REMINDER_LOGS: "field_visit_reminder_logs"
};
