import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  createSeedPackages,
  createSeedQuestions,
  createSeedSettings,
  createSeedUsers,
  type SeedSettings,
  type UserRole
} from './seed.ts';

const rawEnvDbPath = String(process.env.CBT_DB_PATH || '').trim();
const dbPath = rawEnvDbPath
  ? (path.isAbsolute(rawEnvDbPath) ? rawEnvDbPath : path.resolve(process.cwd(), rawEnvDbPath))
  : path.resolve(process.cwd(), 'data', 'cbt.db');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

export const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA synchronous = NORMAL;');
db.exec('PRAGMA busy_timeout = 5000;');
db.exec('PRAGMA foreign_keys = ON;');

export function getDatabasePath(): string {
  return dbPath;
}

export function checkpointDatabase(mode: 'PASSIVE' | 'TRUNCATE' = 'TRUNCATE'): void {
  try {
    db.exec(`PRAGMA wal_checkpoint(${mode});`);
  } catch (err) {
    console.warn(`SQLite WAL checkpoint (${mode}) warning:`, err);
  }
}

export function closeDatabaseGracefully(): void {
  checkpointDatabase('TRUNCATE');
  try {
    db.close();
  } catch {
    // ignore if already closed
  }
}

const stateBootId = Date.now().toString(36) + '_' + crypto.randomBytes(3).toString('hex');
let stateMutationSeq = 0;

export function getStateVersion(): string {
  return `${stateBootId}:${stateMutationSeq}`;
}

export function bumpStateVersion(): string {
  stateMutationSeq += 1;
  return getStateVersion();
}

db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    role TEXT NOT NULL,
    roles_json TEXT NOT NULL DEFAULT '[]',
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL DEFAULT '',
    password_is_nisn INTEGER NOT NULL DEFAULT 1,
    pin_display TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL,
    nis TEXT NOT NULL DEFAULT '',
    nisn TEXT NOT NULL DEFAULT '',
    class_name TEXT NOT NULL DEFAULT '',
    no_absen TEXT NOT NULL DEFAULT '',
    tempat_lahir TEXT NOT NULL DEFAULT '',
    tanggal_lahir TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    foto TEXT NOT NULL DEFAULT '',
    alamat TEXT NOT NULL DEFAULT '',
    no_hp TEXT NOT NULL DEFAULT '',
    jenis_kelamin TEXT NOT NULL DEFAULT '',
    status_siswa TEXT NOT NULL DEFAULT 'Aktif',
    wali_kelas TEXT NOT NULL DEFAULT '',
    guru_bk TEXT NOT NULL DEFAULT '',
    tahun_ajaran TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT '',
    ruang TEXT NOT NULL DEFAULT '',
    sesi TEXT NOT NULL DEFAULT '',
    extra_time_pct INTEGER NOT NULL DEFAULT 0,
    assigned_packages_json TEXT NOT NULL DEFAULT '[]',
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS packages (
    id TEXT PRIMARY KEY,
    data_json TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS questions (
    id TEXT PRIMARY KEY,
    package_id TEXT NOT NULL,
    data_json TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    student_id TEXT NOT NULL,
    package_id TEXT NOT NULL,
    data_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS results (
    id TEXT PRIMARY KEY,
    student_id TEXT NOT NULL,
    package_id TEXT NOT NULL,
    data_json TEXT NOT NULL,
    submitted_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS broadcasts (
    id TEXT PRIMARY KEY,
    data_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT NOT NULL DEFAULT '',
    details_json TEXT NOT NULL DEFAULT '{}'
  );
`);

// Safe migration for existing databases adding roles_json, ruang, sesi columns
try {
  const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  if (!userCols.some((c) => c.name === 'roles_json')) {
    db.exec("ALTER TABLE users ADD COLUMN roles_json TEXT NOT NULL DEFAULT '[]';");
  }
  if (!userCols.some((c) => c.name === 'ruang')) {
    db.exec("ALTER TABLE users ADD COLUMN ruang TEXT NOT NULL DEFAULT '';");
  }
  if (!userCols.some((c) => c.name === 'sesi')) {
    db.exec("ALTER TABLE users ADD COLUMN sesi TEXT NOT NULL DEFAULT '';");
  }
  db.exec(
    "UPDATE users SET roles_json = json_array(role) WHERE roles_json IS NULL OR TRIM(roles_json) = '' OR TRIM(roles_json) = '[]';"
  );
} catch (err) {
  console.error('Users column migration warning:', err);
}

export type { UserRole };

export const ROLE_PRIORITY: UserRole[] = ['admin', 'guru', 'proktor', 'pengawas', 'student'];

export function normalizeUserRole(raw: unknown): UserRole {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'admin' || val === 'administrator' || val === 'koordinator' || val.includes('admin')) return 'admin';
  if (val === 'guru' || val === 'teacher' || val === 'pembuat_soal' || val === 'pembuat soal' || val === 'guru mapel' || val.includes('guru')) return 'guru';
  if (val === 'proktor' || val === 'proctor' || val === 'teknisi' || val.includes('proktor')) return 'proktor';
  if (val === 'pengawas' || val === 'supervisor' || val === 'pengawas ruang' || val.includes('pengawas')) return 'pengawas';
  return 'student';
}

export function normalizeUserRoles(rawRoles: unknown, fallbackRole?: unknown): UserRole[] {
  let tokens: unknown[] = [];
  if (Array.isArray(rawRoles)) {
    tokens = rawRoles;
  } else if (typeof rawRoles === 'string') {
    const trimmed = rawRoles.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) tokens = parsed;
      } catch {
        tokens = trimmed.split(/[,+;|/]+/);
      }
    } else if (trimmed) {
      tokens = trimmed.split(/[,+;|]+/);
    }
  }
  const set = new Set<UserRole>();
  tokens.forEach((t) => {
    const s = String(t || '').trim();
    if (!s) return;
    set.add(normalizeUserRole(s));
  });
  if (set.size === 0 && fallbackRole !== undefined && fallbackRole !== null && String(fallbackRole).trim()) {
    const fb = String(fallbackRole).trim();
    if (fb.includes(',') || fb.includes('+') || fb.includes(';') || fb.includes('|')) {
      fb.split(/[,+;|]+/).forEach((part) => {
        if (part.trim()) set.add(normalizeUserRole(part));
      });
    } else {
      set.add(normalizeUserRole(fb));
    }
  }
  if (set.size === 0) set.add('student');
  return ROLE_PRIORITY.filter((r) => set.has(r));
}

export function getUserRoles(userLike: any): UserRole[] {
  if (!userLike || typeof userLike !== 'object') return ['student'];
  if (Array.isArray(userLike.roles) && userLike.roles.length > 0) {
    return normalizeUserRoles(userLike.roles, userLike.role);
  }
  if (typeof userLike.roles_json === 'string' && userLike.roles_json.trim() && userLike.roles_json.trim() !== '[]') {
    return normalizeUserRoles(userLike.roles_json, userLike.role);
  }
  if (typeof userLike.roles === 'string' && userLike.roles.trim()) {
    return normalizeUserRoles(userLike.roles, userLike.role);
  }
  return normalizeUserRoles([], userLike.role);
}

export function hasUserRole(userLike: any, targetRole: UserRole): boolean {
  return getUserRoles(userLike).includes(targetRole);
}

export function isUserStaff(userLike: any): boolean {
  return getUserRoles(userLike).some((r) => r !== 'student');
}

export function isStaffRole(roleOrUser: unknown): boolean {
  if (roleOrUser && typeof roleOrUser === 'object') {
    return isUserStaff(roleOrUser);
  }
  const norm = normalizeUserRole(roleOrUser);
  return norm === 'admin' || norm === 'guru' || norm === 'proktor' || norm === 'pengawas';
}

export interface DbUserRow {
  id: string;
  role: UserRole;
  roles_json: string;
  username: string;
  password_hash: string;
  password_is_nisn: number;
  pin_display: string;
  name: string;
  nis: string;
  nisn: string;
  class_name: string;
  no_absen: string;
  tempat_lahir: string;
  tanggal_lahir: string;
  email: string;
  foto: string;
  alamat: string;
  no_hp: string;
  jenis_kelamin: string;
  status_siswa: string;
  wali_kelas: string;
  guru_bk: string;
  tahun_ajaran: string;
  category: string;
  ruang: string;
  sesi: string;
  extra_time_pct: number;
  assigned_packages_json: string;
  sort_order: number;
}

export interface ApiUser {
  id: string;
  role: UserRole;
  roles: UserRole[];
  username: string;
  password: string;
  passwordIsNisn: boolean;
  hasPassword: boolean;
  pin: string;
  name: string;
  nis: string;
  nisn: string;
  className: string;
  noAbsen: string;
  tempatLahir: string;
  tanggalLahir: string;
  email: string;
  foto: string;
  alamat: string;
  noHp: string;
  jenisKelamin: string;
  statusSiswa: string;
  waliKelas: string;
  guruBk: string;
  tahunAjaran: string;
  category: string;
  ruang: string;
  sesi: string;
  extraTimePct: number;
  assignedPackages: string[];
  authVerifier?: string;
}

export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(plain: string, storedHash: string): boolean {
  if (!plain || !storedHash || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const actualBuf = crypto.scryptSync(plain, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function sha256Hex(val: string): string {
  return crypto.createHash('sha256').update(val).digest('hex');
}

export function timingSafeEqualText(a: string, b: string): boolean {
  const bufA = crypto.createHash('sha256').update(a).digest();
  const bufB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(bufA, bufB);
}

export function rowToApiUser(row: DbUserRow): ApiUser {
  let assigned: string[] = [];
  try {
    const parsed = JSON.parse(row.assigned_packages_json || '[]');
    if (Array.isArray(parsed)) assigned = parsed;
  } catch {
    assigned = [];
  }
  const roles = getUserRoles(row);
  const role = roles[0];
  const hasStudent = roles.includes('student');
  const hasStaff = roles.some((r) => r !== 'student');
  const isPureStudent = hasStudent && !hasStaff;
  const isNisn = Boolean(row.password_is_nisn) && !hasStaff;
  const hasPassword = Boolean(row.password_hash) || (row.id === 'adm_1' && getEnvAdminPasscode().length > 0);
  return {
    id: row.id,
    role,
    roles,
    username: row.username,
    password: isPureStudent
      ? (isNisn && row.nisn ? row.nisn : (hasPassword ? '••••••' : ''))
      : (hasPassword ? '••••••' : ''),
    passwordIsNisn: isNisn,
    hasPassword,
    pin: isPureStudent ? (isNisn && row.nisn ? row.nisn : row.pin_display || '') : '',
    name: row.name,
    nis: row.nis,
    nisn: row.nisn,
    className: row.class_name,
    noAbsen: row.no_absen,
    tempatLahir: row.tempat_lahir,
    tanggalLahir: row.tanggal_lahir,
    email: row.email,
    foto: row.foto,
    alamat: row.alamat,
    noHp: row.no_hp,
    jenisKelamin: row.jenis_kelamin,
    statusSiswa: row.status_siswa || 'Aktif',
    waliKelas: row.wali_kelas,
    guruBk: row.guru_bk,
    tahunAjaran: row.tahun_ajaran,
    category: row.category,
    ruang: row.ruang || '',
    sesi: row.sesi || '',
    extraTimePct: Number(row.extra_time_pct) || 0,
    assignedPackages: assigned
  };
}

export interface WorkspaceMeta {
  initializedByUser: boolean;
  dataUpdatedAtMs: number;
  lastResetAtMs: number;
  cloudSyncVersion: string;
}

function detectLegacyCustomization(): WorkspaceMeta {
  const appRow = db.prepare('SELECT value_json FROM settings WHERE key = ?').get('app') as
    | { value_json: string }
    | undefined;
  let parsedSettings: Partial<SeedSettings> = {};
  if (appRow) {
    try {
      parsedSettings = JSON.parse(appRow.value_json);
    } catch {
      parsedSettings = {};
    }
  }
  const defSettings = createSeedSettings();
  const userCnt = Number((db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number })?.cnt || 0);
  const pkgCnt = Number((db.prepare('SELECT COUNT(*) AS cnt FROM packages').get() as { cnt: number })?.cnt || 0);
  const qCnt = Number((db.prepare('SELECT COUNT(*) AS cnt FROM questions').get() as { cnt: number })?.cnt || 0);
  const resCnt = Number((db.prepare('SELECT COUNT(*) AS cnt FROM results').get() as { cnt: number })?.cnt || 0);
  const bcCnt = Number((db.prepare('SELECT COUNT(*) AS cnt FROM broadcasts').get() as { cnt: number })?.cnt || 0);

  const settingsCustomized =
    Boolean(parsedSettings.settingsUpdatedAt) ||
    (parsedSettings.schoolName !== undefined && parsedSettings.schoolName !== defSettings.schoolName) ||
    (parsedSettings.coordinatorName !== undefined && parsedSettings.coordinatorName !== defSettings.coordinatorName) ||
    (parsedSettings.principalName !== undefined && parsedSettings.principalName !== defSettings.principalName) ||
    (parsedSettings.globalToken !== undefined && parsedSettings.globalToken !== defSettings.globalToken) ||
    (parsedSettings.siteTitle !== undefined && parsedSettings.siteTitle !== defSettings.siteTitle) ||
    Boolean(parsedSettings.siteIcon) ||
    Boolean(parsedSettings.faviconUrl) ||
    (parsedSettings.showScoreToStudent !== undefined && parsedSettings.showScoreToStudent !== defSettings.showScoreToStudent) ||
    (parsedSettings.showKeyToStudent !== undefined && parsedSettings.showKeyToStudent !== defSettings.showKeyToStudent) ||
    (parsedSettings.kkm !== undefined && Number(parsedSettings.kkm) !== defSettings.kkm) ||
    (parsedSettings.maxViolations !== undefined && Number(parsedSettings.maxViolations) !== defSettings.maxViolations);

  const countsDifferFromSeed =
    userCnt !== 5 || pkgCnt !== 4 || qCnt !== 20 || resCnt > 0 || bcCnt > 0;

  const customized = settingsCustomized || countsDifferFromSeed;
  const parsedTs = Date.parse(String(parsedSettings.settingsUpdatedAt || ''));
  return {
    initializedByUser: customized,
    dataUpdatedAtMs: customized ? (Number.isFinite(parsedTs) && parsedTs > 0 ? parsedTs : Date.now()) : 0,
    lastResetAtMs: 0,
    cloudSyncVersion: String(parsedSettings.cloudSyncVersion || ''),
  };
}

export function getWorkspaceMeta(): WorkspaceMeta {
  const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get('workspace_meta') as
    | { value_json: string }
    | undefined;
  if (!row) {
    const inferred = detectLegacyCustomization();
    saveWorkspaceMeta(inferred);
    return inferred;
  }
  try {
    const parsed = JSON.parse(row.value_json);
    return {
      initializedByUser: Boolean(parsed.initializedByUser),
      dataUpdatedAtMs: Math.max(0, Number(parsed.dataUpdatedAtMs) || 0),
      lastResetAtMs: Math.max(0, Number(parsed.lastResetAtMs) || 0),
      cloudSyncVersion: String(parsed.cloudSyncVersion || ''),
    };
  } catch {
    const fallback = detectLegacyCustomization();
    saveWorkspaceMeta(fallback);
    return fallback;
  }
}

export function saveWorkspaceMeta(meta: WorkspaceMeta): WorkspaceMeta {
  const clean: WorkspaceMeta = {
    initializedByUser: Boolean(meta.initializedByUser),
    dataUpdatedAtMs: Math.max(0, Number(meta.dataUpdatedAtMs) || 0),
    lastResetAtMs: Math.max(0, Number(meta.lastResetAtMs) || 0),
    cloudSyncVersion: String(meta.cloudSyncVersion || '').slice(0, 64),
  };
  db.prepare(
    'INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json'
  ).run('workspace_meta', JSON.stringify(clean));
  return clean;
}

export function markWorkspaceModified(overrideDataUpdatedAtMs?: number): WorkspaceMeta {
  const current = getWorkspaceMeta();
  const now = Date.now();
  const nextMs = Math.max(
    now,
    (current.dataUpdatedAtMs || 0) + 1,
    Number(overrideDataUpdatedAtMs) || 0
  );
  return saveWorkspaceMeta({
    ...current,
    initializedByUser: true,
    dataUpdatedAtMs: nextMs,
  });
}

export function setCloudSyncVersion(cloudSyncVersion: string, dataUpdatedAtMs?: number): WorkspaceMeta {
  const current = getWorkspaceMeta();
  const cleanVersion = String(cloudSyncVersion || '').trim().slice(0, 64);
  const nextDataMs =
    Number(dataUpdatedAtMs) > current.dataUpdatedAtMs
      ? Number(dataUpdatedAtMs)
      : current.dataUpdatedAtMs;
  const saved = saveWorkspaceMeta({
    ...current,
    cloudSyncVersion: cleanVersion,
    dataUpdatedAtMs: nextDataMs,
  });
  const appSettings = getSettings();
  db.prepare(
    'INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json'
  ).run('app', JSON.stringify({ ...appSettings, cloudSyncVersion: cleanVersion, dataUpdatedAtMs: nextDataMs }));
  bumpStateVersion();
  checkpointDatabase('TRUNCATE');
  return saved;
}

export function getSettings(): SeedSettings {
  const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get('app') as
    | { value_json: string }
    | undefined;
  const def = createSeedSettings();
  if (!row) return def;
  try {
    const parsed = JSON.parse(row.value_json);
    const merged = { ...def, ...parsed };
    if (!Array.isArray(merged.subjects) || merged.subjects.length === 0) {
      merged.subjects = [...(def.subjects || [])];
    }
    return merged;
  } catch {
    return def;
  }
}

export function saveSettings(settings: Partial<SeedSettings>): SeedSettings {
  const merged = { ...getSettings(), ...settings };
  if (!Array.isArray(merged.subjects) || merged.subjects.length === 0) {
    merged.subjects = createSeedSettings().subjects;
  }
  db.prepare(
    'INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json'
  ).run('app', JSON.stringify(merged));
  bumpStateVersion();
  return merged;
}

export function getAllUserRows(): DbUserRow[] {
  return db
    .prepare('SELECT * FROM users ORDER BY sort_order ASC, rowid ASC')
    .all() as unknown as DbUserRow[];
}

export function getUserRowById(id: string): DbUserRow | undefined {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as DbUserRow | undefined;
}

export function getEnvAdminPasscode(): string {
  return String(process.env.ADMIN_PASSCODE || '').trim();
}

export function isAdminSetupRequired(): boolean {
  if (getEnvAdminPasscode().length > 0) return false;
  const adm = getUserRowById('adm_1');
  if (!adm) return true;
  return !adm.password_hash;
}

export function ensureSeeded(): void {
  const seedFlag = db.prepare('SELECT value_json FROM settings WHERE key = ?').get('seed_initialized_v1') as
    | { value_json: string }
    | undefined;
  const existingSettings = db.prepare('SELECT key FROM settings WHERE key = ?').get('app');
  const userCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
  const pkgCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM packages').get() as { cnt: number };

  if (seedFlag) {
    if (!existingSettings) {
      saveSettings(createSeedSettings());
    }
    getWorkspaceMeta();
    return;
  }

  const alreadyHasData =
    Boolean(existingSettings) ||
    (userCountRow?.cnt || 0) > 0 ||
    (pkgCountRow?.cnt || 0) > 0;

  if (alreadyHasData) {
    if (!existingSettings) {
      saveSettings(createSeedSettings());
    }
    db.prepare(
      'INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json'
    ).run('seed_initialized_v1', '"1"');
    getWorkspaceMeta();
    return;
  }

  saveSettings(createSeedSettings());

  const seedUsers = createSeedUsers();
  const insertUser = db.prepare(`
    INSERT INTO users (
      id, role, roles_json, username, password_hash, password_is_nisn, pin_display,
      name, nis, nisn, class_name, no_absen, tempat_lahir, tanggal_lahir,
      email, foto, alamat, no_hp, jenis_kelamin, status_siswa, wali_kelas,
      guru_bk, tahun_ajaran, category, ruang, sesi, extra_time_pct, assigned_packages_json, sort_order
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  seedUsers.forEach((u, idx) => {
    const roles = normalizeUserRoles(u.roles, u.role);
    const primaryRole = roles[0];
    const pwHash = primaryRole === 'student' && u.defaultPlainPassword
      ? hashPassword(u.defaultPlainPassword)
      : '';
    const isNisn = primaryRole === 'student' ? 1 : 0;
    insertUser.run(
      u.id,
      primaryRole,
      JSON.stringify(roles),
      u.username,
      pwHash,
      isNisn,
      u.pin || '',
      u.name,
      u.nis,
      u.nisn,
      u.className,
      u.noAbsen || '',
      u.tempatLahir || '',
      u.tanggalLahir || '',
      u.email || '',
      u.foto || '',
      u.alamat || '',
      u.noHp || '',
      u.jenisKelamin || '',
      u.statusSiswa || 'Aktif',
      u.waliKelas || '',
      u.guruBk || '',
      u.tahunAjaran || '2026/2027',
      u.category,
      u.ruang || '',
      u.sesi || '',
      u.extraTimePct,
      JSON.stringify(u.assignedPackages || []),
      idx
    );
  });

  const pkgs = createSeedPackages();
  const insPkg = db.prepare('INSERT INTO packages (id, data_json, sort_order) VALUES (?, ?, ?)');
  pkgs.forEach((p, idx) => insPkg.run(p.id, JSON.stringify(p), idx));

  const qs = createSeedQuestions();
  const insQ = db.prepare(
    'INSERT INTO questions (id, package_id, data_json, sort_order) VALUES (?, ?, ?, ?)'
  );
  qs.forEach((q, idx) => insQ.run(q.id, q.packageId, JSON.stringify(q), idx));

  db.prepare(
    'INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json'
  ).run('seed_initialized_v1', '"1"');
  saveWorkspaceMeta({
    initializedByUser: false,
    dataUpdatedAtMs: 0,
    lastResetAtMs: 0,
    cloudSyncVersion: '',
  });
  checkpointDatabase('TRUNCATE');
}

export function resolveUniqueUsername(desired: string, excludeUserId?: string): string {
  const base = String(desired || '').trim() || `user_${Date.now().toString(36)}`;
  let candidate = base;
  let suffix = 1;
  while (true) {
    const existing = db
      .prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)')
      .get(candidate) as { id: string } | undefined;
    if (!existing || existing.id === excludeUserId) return candidate;
    suffix += 1;
    candidate = `${base}_${suffix}`;
  }
}

export function createAuthSession(userId: string, role: string): string {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = sha256Hex(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 1000 * 60 * 60 * 24 * 7); // 7 days
  db.prepare(
    'INSERT INTO auth_sessions (token_hash, user_id, role, expires_at, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(tokenHash, userId, role, expiresAt.toISOString(), now.toISOString());
  return rawToken;
}

export function verifyAuthToken(rawToken: string): DbUserRow | null {
  if (!rawToken) return null;
  const tokenHash = sha256Hex(rawToken);
  const sess = db
    .prepare('SELECT user_id, expires_at FROM auth_sessions WHERE token_hash = ?')
    .get(tokenHash) as { user_id: string; expires_at: string } | undefined;
  if (!sess) return null;
  if (new Date(sess.expires_at).getTime() <= Date.now()) {
    db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }
  const user = getUserRowById(sess.user_id);
  return user || null;
}

export function revokeAuthToken(rawToken: string): void {
  if (!rawToken) return;
  db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(sha256Hex(rawToken));
}

const DEFAULT_PKG_SUBJECTS: Record<string, string> = {
  pkg_akm: 'Literasi & Numerasi (AKM)',
  pkg_saintek: 'IPA Terpadu',
  pkg_soshum: 'IPS Terpadu',
  pkg_remedial: 'Matematika'
};

export function getAllPackages(): any[] {
  const rows = db
    .prepare('SELECT data_json FROM packages ORDER BY sort_order ASC, rowid ASC')
    .all() as { data_json: string }[];
  return rows.map((r) => {
    const pkg = JSON.parse(r.data_json);
    if (!pkg.subject) {
      pkg.subject = DEFAULT_PKG_SUBJECTS[pkg.id] || pkg.category || 'Umum';
    }
    return pkg;
  });
}

export function getAllQuestions(): any[] {
  const rows = db
    .prepare('SELECT data_json FROM questions ORDER BY sort_order ASC, rowid ASC')
    .all() as { data_json: string }[];
  return rows.map((r) => JSON.parse(r.data_json));
}

export function getAllSessions(): any[] {
  const rows = db
    .prepare('SELECT data_json FROM sessions ORDER BY updated_at DESC, rowid ASC')
    .all() as { data_json: string }[];
  return rows.map((r) => JSON.parse(r.data_json));
}

export function getAllResults(): any[] {
  const rows = db
    .prepare('SELECT data_json FROM results ORDER BY submitted_at DESC, rowid ASC')
    .all() as { data_json: string }[];
  return rows.map((r) => JSON.parse(r.data_json));
}

export function getAllBroadcasts(): any[] {
  const rows = db
    .prepare('SELECT data_json FROM broadcasts ORDER BY created_at ASC, rowid ASC')
    .all() as { data_json: string }[];
  return rows.map((r) => JSON.parse(r.data_json));
}

export function getFullAdminState(includeAdminSecrets = false) {
  const meta = getWorkspaceMeta();
  const rawSettings = getSettings();
  const settings = {
    ...rawSettings,
    cloudSyncVersion: meta.cloudSyncVersion || rawSettings.cloudSyncVersion || '',
    dataUpdatedAtMs: meta.dataUpdatedAtMs,
  };
  return {
    version: getStateVersion(),
    isUntouchedSeed: !meta.initializedByUser,
    dataUpdatedAtMs: meta.dataUpdatedAtMs,
    lastResetAtMs: meta.lastResetAtMs,
    cloudSyncVersion: meta.cloudSyncVersion || rawSettings.cloudSyncVersion || '',
    settings,
    users: getAllUserRows().map((row) => {
      const apiUser = rowToApiUser(row);
      if (
        includeAdminSecrets &&
        row.id !== 'adm_1' &&
        row.password_hash &&
        (isUserStaff(row) || row.password_is_nisn === 0)
      ) {
        return { ...apiUser, authVerifier: row.password_hash };
      }
      return apiUser;
    }),
    packages: getAllPackages(),
    questions: getAllQuestions(),
    sessions: getAllSessions(),
    results: getAllResults(),
    broadcasts: getAllBroadcasts()
  };
}

export function syncAdminFullState(
  payload: any,
  callerOrAdminId: string | { id: string; role?: UserRole; roles?: UserRole[] }
): void {
  const callerId = typeof callerOrAdminId === 'string' ? callerOrAdminId : callerOrAdminId.id;
  const callerRoles: UserRole[] =
    typeof callerOrAdminId === 'string'
      ? ['admin']
      : getUserRoles(callerOrAdminId);
  const isFullAdmin = callerRoles.includes('admin');
  const canEditTeachingData = isFullAdmin || callerRoles.includes('guru');
  const canManageTokens = isFullAdmin || callerRoles.includes('proktor');
  const canResetExam = canEditTeachingData || callerRoles.includes('proktor');
  const explicitDeletes = Boolean(payload?.explicitDeletes);
  const syncSource = String(payload?.source || 'ui');
  const isCloudPull = syncSource === 'cloud_pull';
  const currentMeta = getWorkspaceMeta();
  const delSet = (bucket: string): Set<string> => {
    const list = payload?.deletes?.[bucket];
    if (!Array.isArray(list)) return new Set<string>();
    return new Set(list.map((v: unknown) => String(v || '').trim()).filter(Boolean));
  };
  const delUsers = delSet('users');
  const delPackages = delSet('packages');
  const delQuestions = delSet('questions');
  const delSessions = delSet('sessions');
  const delResults = delSet('results');
  const delBroadcasts = delSet('broadcasts');
  const deletedUserIds = new Set<string>();
  const deletedPackageIds = new Set<string>();
  const nowIso = new Date().toISOString();

  db.exec('BEGIN IMMEDIATE;');
  try {
    if (isFullAdmin && payload.settings && typeof payload.settings === 'object') {
      const nextCloudVer = isCloudPull
        ? String(payload.cloudSyncVersion || payload.settings.cloudSyncVersion || currentMeta.cloudSyncVersion || '')
        : String(payload.settings.cloudSyncVersion || currentMeta.cloudSyncVersion || '');
      const savedSettings = saveSettings({
        ...payload.settings,
        cloudSyncVersion: nextCloudVer,
        settingsUpdatedAt: isCloudPull && payload.settings.settingsUpdatedAt
          ? String(payload.settings.settingsUpdatedAt)
          : nowIso
      });
      if (isCloudPull && nextCloudVer !== currentMeta.cloudSyncVersion) {
        saveWorkspaceMeta({ ...currentMeta, cloudSyncVersion: nextCloudVer });
      }
      void savedSettings;
    } else if ((canEditTeachingData || canManageTokens) && payload.settings && typeof payload.settings === 'object') {
      const settingsPatch: Partial<SeedSettings> = {};
      if (canManageTokens && payload.settings.globalToken !== undefined) {
        const nextToken = String(payload.settings.globalToken || '').trim().toUpperCase().slice(0, 40);
        if (nextToken) {
          settingsPatch.globalToken = nextToken;
        }
      }
      if (canEditTeachingData && Array.isArray(payload.settings.subjects)) {
        const seenSubj = new Set<string>();
        const cleanSubjects: string[] = [];
        for (const rawSubj of payload.settings.subjects) {
          const clean = String(rawSubj || '').trim().slice(0, 80);
          if (!clean) continue;
          const lower = clean.toLowerCase();
          if (seenSubj.has(lower)) continue;
          seenSubj.add(lower);
          cleanSubjects.push(clean);
          if (cleanSubjects.length >= 100) break;
        }
        if (cleanSubjects.length > 0) {
          settingsPatch.subjects = cleanSubjects;
        }
      }
      if (Object.keys(settingsPatch).length > 0) {
        settingsPatch.settingsUpdatedAt = nowIso;
        saveSettings(settingsPatch);
      }
    }

    if (canEditTeachingData && Array.isArray(payload.users)) {
      const existingRows = getAllUserRows();
      const existingById = new Map(existingRows.map((r) => [r.id, r]));
      const incomingIds = new Set<string>();
      const delAuthForUser = db.prepare('DELETE FROM auth_sessions WHERE user_id = ?');
      const classesToResequence = new Set<string>();

      const upsertUser = db.prepare(`
        INSERT INTO users (
          id, role, roles_json, username, password_hash, password_is_nisn, pin_display,
          name, nis, nisn, class_name, no_absen, tempat_lahir, tanggal_lahir,
          email, foto, alamat, no_hp, jenis_kelamin, status_siswa, wali_kelas,
          guru_bk, tahun_ajaran, category, ruang, sesi, extra_time_pct, assigned_packages_json, sort_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          role = excluded.role,
          roles_json = excluded.roles_json,
          username = excluded.username,
          password_hash = excluded.password_hash,
          password_is_nisn = excluded.password_is_nisn,
          pin_display = excluded.pin_display,
          name = excluded.name,
          nis = excluded.nis,
          nisn = excluded.nisn,
          class_name = excluded.class_name,
          no_absen = excluded.no_absen,
          tempat_lahir = excluded.tempat_lahir,
          tanggal_lahir = excluded.tanggal_lahir,
          email = excluded.email,
          foto = excluded.foto,
          alamat = excluded.alamat,
          no_hp = excluded.no_hp,
          jenis_kelamin = excluded.jenis_kelamin,
          status_siswa = excluded.status_siswa,
          wali_kelas = excluded.wali_kelas,
          guru_bk = excluded.guru_bk,
          tahun_ajaran = excluded.tahun_ajaran,
          category = excluded.category,
          ruang = excluded.ruang,
          sesi = excluded.sesi,
          extra_time_pct = excluded.extra_time_pct,
          assigned_packages_json = excluded.assigned_packages_json,
          sort_order = excluded.sort_order
      `);

      const defaultCategoryForRole = (r: UserRole): string => {
        if (r === 'admin') return 'Admin';
        if (r === 'guru') return 'Guru';
        if (r === 'proktor') return 'Proktor';
        if (r === 'pengawas') return 'Pengawas';
        return 'Saintek';
      };

      payload.users.forEach((u: any, idx: number) => {
        if (!u || !u.id) return;
        const userId = String(u.id);
        const prev = existingById.get(userId);
        let roles = normalizeUserRoles(u.roles !== undefined ? u.roles : u.role, u.role);

        // Non-admin teaching staff ('guru') may only add/update pure student rows, never staff accounts
        if (!isFullAdmin) {
          const prevIsStaff = prev && isUserStaff(prev);
          const nextHasStaff = roles.some((r) => r !== 'student');
          if (prevIsStaff || nextHasStaff) {
            if (prev) incomingIds.add(userId);
            return;
          }
          roles = ['student'];
        }

        // Primary admin must always retain 'admin'; current caller cannot remove own admin/staff access
        if (userId === 'adm_1') {
          if (!roles.includes('admin')) {
            roles = normalizeUserRoles(['admin', ...roles]);
          }
        } else if (userId === callerId && prev) {
          const prevRoles = getUserRoles(prev);
          if (prevRoles.includes('admin') && !roles.includes('admin')) {
            roles = normalizeUserRoles(['admin', ...roles]);
          }
          if (prevRoles.some((r) => r !== 'student') && !roles.some((r) => r !== 'student')) {
            const firstPrevStaff = prevRoles.find((r) => r !== 'student')!;
            roles = normalizeUserRoles([firstPrevStaff, ...roles]);
          }
        }

        const primaryRole = roles[0];
        const hasStudent = roles.includes('student');
        const hasStaff = roles.some((r) => r !== 'student');
        const isPureStudent = hasStudent && !hasStaff;

        incomingIds.add(userId);
        const explicitPw =
          typeof u.newPassword === 'string' && u.newPassword.trim()
            ? u.newPassword.trim()
            : typeof u.password === 'string' &&
                u.password.trim() &&
                u.password.trim() !== '••••••'
              ? u.password.trim()
              : '';

        const rawUser = String(u.username || '').trim();
        const rawNis = String(u.nis || '').trim();
        const rawNisn = String(u.nisn || '').trim();
        let nis = rawNis === '-' ? '' : rawNis;
        let nisn = rawNisn === '-' ? '' : rawNisn;

        if (isPureStudent) {
          if (!nis) nis = rawUser || (prev?.nis && prev.nis !== '-' ? prev.nis : '');
          if (!nisn) nisn = explicitPw || String(u.pin || '').trim() || (prev?.nisn && prev.nisn !== '-' ? prev.nisn : '') || nis;
        } else {
          if (!nis) nis = hasStudent ? '' : '-';
          if (!nisn) nisn = hasStudent ? '' : '-';
        }

        const shouldFollowNisUsername =
          isPureStudent &&
          prev &&
          prev.nis &&
          prev.username === prev.nis &&
          nis &&
          nis !== prev.nis &&
          (!rawUser || rawUser === prev.username);

        const desiredUser = shouldFollowNisUsername
          ? nis
          : String(rawUser || (hasStudent ? nis : '') || '').trim();
        const username = resolveUniqueUsername(desiredUser || userId, userId);

        let pwHash = prev ? prev.password_hash : '';
        let pwIsNisn = prev ? prev.password_is_nisn : isPureStudent ? 1 : 0;
        let pinDisp = prev ? prev.pin_display : String(u.pin || '').trim();
        const incomingVerifier =
          isFullAdmin &&
          typeof u.authVerifier === 'string' &&
          /^[a-f0-9]{16,64}:[a-f0-9]{64,256}$/i.test(u.authVerifier.trim())
            ? u.authVerifier.trim()
            : '';

        if (userId === 'adm_1' && !u.newPassword) {
          pwHash = prev ? prev.password_hash : '';
          pwIsNisn = 0;
          pinDisp = '';
        } else if (
          prev &&
          isPureStudent &&
          prev.password_is_nisn === 1 &&
          nisn &&
          prev.nisn !== nisn &&
          (!u.newPassword || explicitPw === prev.nisn || !explicitPw)
        ) {
          pwHash = hashPassword(nisn);
          pwIsNisn = 1;
          pinDisp = nisn;
        } else if (explicitPw) {
          if (
            prev &&
            isPureStudent &&
            prev.password_is_nisn === 1 &&
            explicitPw === nisn &&
            prev.nisn === nisn
          ) {
            pwHash = prev.password_hash;
            pwIsNisn = 1;
            pinDisp = nisn;
          } else {
            pwHash = hashPassword(explicitPw);
            pwIsNisn = isPureStudent && nisn && explicitPw === nisn ? 1 : 0;
            pinDisp = isPureStudent ? String(u.pin || explicitPw) : '';
          }
        } else if (incomingVerifier && (!prev || !prev.password_hash)) {
          pwHash = incomingVerifier;
          pwIsNisn = 0;
          pinDisp = hasStaff ? '' : String(u.pin || '');
        } else if (!prev && isPureStudent) {
          const fallbackPw = nisn || String(u.pin || '').trim() || nis || '123456';
          pwHash = hashPassword(fallbackPw);
          pwIsNisn = nisn && fallbackPw === nisn ? 1 : 0;
          pinDisp = String(u.pin || fallbackPw);
        } else if (hasStaff) {
          pwIsNisn = 0;
          pinDisp = '';
        }

        const nextStatus =
          userId === 'adm_1' || userId === callerId
            ? 'Aktif'
            : String(u.statusSiswa || 'Aktif').trim() || 'Aktif';

        if (prev && userId !== callerId) {
          const prevRolesStr = JSON.stringify(getUserRoles(prev));
          const nextRolesStr = JSON.stringify(roles);
          const roleChanged = prevRolesStr !== nextRolesStr;
          const deactivated = nextStatus.toLowerCase() !== 'aktif';
          const passwordUpdated = Boolean(explicitPw) && pwHash !== prev.password_hash;
          if (roleChanged || deactivated || passwordUpdated) {
            delAuthForUser.run(userId);
          }
        }

        const nextClassName = String(u.className || '').trim();
        const nextActive = nextStatus.toLowerCase() === 'aktif';
        let nextNoAbsen = String(u.noAbsen || '').trim();
        if (hasStudent && !nextActive) {
          nextNoAbsen = '';
        }

        if (prev) {
          const prevHadStudent = hasUserRole(prev, 'student');
          const prevActive = String(prev.status_siswa || 'Aktif').trim().toLowerCase() === 'aktif';
          const prevClass = String(prev.class_name || '').trim();
          const prevAbsen = String(prev.no_absen || '').trim();
          if (
            (prevHadStudent || hasStudent) &&
            (prevHadStudent !== hasStudent ||
              prevActive !== nextActive ||
              prevClass !== nextClassName ||
              (!nextActive && prevAbsen !== ''))
          ) {
            if (prevHadStudent && prevClass && prevClass !== '-') classesToResequence.add(prevClass);
            if (hasStudent && nextClassName && nextClassName !== '-') classesToResequence.add(nextClassName);
            if (hasStudent && nextActive && prevClass && prevClass !== nextClassName && nextNoAbsen === prevAbsen) {
              nextNoAbsen = '';
            }
          }
        } else if (hasStudent && nextClassName && nextClassName !== '-' && (!nextActive || !nextNoAbsen)) {
          classesToResequence.add(nextClassName);
        }

        upsertUser.run(
          userId,
          primaryRole,
          JSON.stringify(roles),
          username,
          pwHash,
          pwIsNisn,
          pinDisp,
          String(u.name || '').trim() || username,
          nis,
          nisn,
          String(u.className || ''),
          nextNoAbsen,
          String(u.tempatLahir || ''),
          String(u.tanggalLahir || ''),
          String(u.email || ''),
          String(u.foto || ''),
          String(u.alamat || ''),
          String(u.noHp || ''),
          String(u.jenisKelamin || ''),
          nextStatus,
          String(u.waliKelas || ''),
          String(u.guruBk || ''),
          String(u.tahunAjaran || ''),
          String(u.category || defaultCategoryForRole(primaryRole)),
          String(u.ruang || '').trim().slice(0, 80),
          String(u.sesi || '').trim().slice(0, 40),
          hasStudent ? (Number(u.extraTimePct) || 0) : 0,
          JSON.stringify(Array.isArray(u.assignedPackages) ? u.assignedPackages : []),
          idx
        );
      });

      const delUser = db.prepare('DELETE FROM users WHERE id = ?');
      existingRows.forEach((r) => {
        if (r.id === callerId || r.id === 'adm_1') return;
        if (!isFullAdmin && isUserStaff(r)) return;
        const shouldDelete = explicitDeletes
          ? delUsers.has(r.id) && !incomingIds.has(r.id)
          : !incomingIds.has(r.id);
        if (shouldDelete) {
          if (hasUserRole(r, 'student')) {
            const cls = String(r.class_name || '').trim();
            if (cls && cls !== '-') classesToResequence.add(cls);
          }
          delUser.run(r.id);
          delAuthForUser.run(r.id);
          deletedUserIds.add(r.id);
        }
      });

      if (classesToResequence.size > 0) {
        resequenceClassAbsenInDb(Array.from(classesToResequence));
      }
    }

    if (canEditTeachingData && Array.isArray(payload.packages)) {
      const existingPkgRows = db.prepare('SELECT id FROM packages').all() as Array<{ id: string }>;
      const incomingPkgIds = new Set<string>();
      const upsertPkg = db.prepare(
        `INSERT INTO packages (id, data_json, sort_order)
         VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           data_json = excluded.data_json,
           sort_order = excluded.sort_order`
      );
      payload.packages.forEach((p: any, idx: number) => {
        if (!p || !p.id) return;
        const pkgId = String(p.id);
        incomingPkgIds.add(pkgId);
        upsertPkg.run(pkgId, JSON.stringify(normalizePackageRecord(p)), idx);
      });

      const delPkgStmt = db.prepare('DELETE FROM packages WHERE id = ?');
      const delQByPkgStmt = db.prepare('DELETE FROM questions WHERE package_id = ?');
      existingPkgRows.forEach((row) => {
        const shouldDelete = explicitDeletes
          ? delPackages.has(row.id) && !incomingPkgIds.has(row.id)
          : !incomingPkgIds.has(row.id);
        if (shouldDelete) {
          delPkgStmt.run(row.id);
          delQByPkgStmt.run(row.id);
          deletedPackageIds.add(row.id);
        }
      });
    } else if (!canEditTeachingData && canManageTokens && Array.isArray(payload.packages)) {
      const incomingById = new Map<string, any>();
      payload.packages.forEach((p: any) => {
        if (p && p.id) incomingById.set(String(p.id), p);
      });
      const existingPkgRows = db
        .prepare('SELECT id, data_json FROM packages')
        .all() as Array<{ id: string; data_json: string }>;
      const updPkgToken = db.prepare('UPDATE packages SET data_json = ? WHERE id = ?');
      existingPkgRows.forEach((row) => {
        const inc = incomingById.get(row.id);
        if (!inc) return;
        try {
          const parsed = JSON.parse(row.data_json);
          const nextMode =
            inc.tokenMode === 'custom' || inc.tokenMode === 'per_target' ? inc.tokenMode : 'global';
          const nextCustom =
            typeof inc.customToken === 'string'
              ? inc.customToken.trim().toUpperCase().slice(0, 40)
              : parsed.customToken;
          const nextClassTokens =
            inc.targetClassTokens !== undefined
              ? normalizePackageTokenMap(inc.targetClassTokens, false)
              : normalizePackageTokenMap(parsed.targetClassTokens, false);
          const nextStudentTokens =
            inc.targetStudentTokens !== undefined
              ? normalizePackageTokenMap(inc.targetStudentTokens, true)
              : normalizePackageTokenMap(parsed.targetStudentTokens, true);
          const changed =
            parsed.tokenMode !== nextMode ||
            parsed.customToken !== nextCustom ||
            JSON.stringify(parsed.targetClassTokens || {}) !== JSON.stringify(nextClassTokens) ||
            JSON.stringify(parsed.targetStudentTokens || {}) !== JSON.stringify(nextStudentTokens);
          if (changed) {
            parsed.tokenMode = nextMode;
            parsed.customToken = nextCustom;
            parsed.targetClassTokens = nextClassTokens;
            parsed.targetStudentTokens = nextStudentTokens;
            updPkgToken.run(JSON.stringify(parsed), row.id);
          }
        } catch {
          // ignore malformed row
        }
      });
    }

    if (canEditTeachingData && Array.isArray(payload.questions)) {
      const existingQRows = db.prepare('SELECT id, package_id FROM questions').all() as Array<{
        id: string;
        package_id: string;
      }>;
      const incomingQIds = new Set<string>();
      const upsertQ = db.prepare(
        `INSERT INTO questions (id, package_id, data_json, sort_order)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           package_id = excluded.package_id,
           data_json = excluded.data_json,
           sort_order = excluded.sort_order`
      );
      payload.questions.forEach((q: any, idx: number) => {
        if (!q || !q.id) return;
        const qId = String(q.id);
        const pkgId = String(q.packageId || '');
        if (deletedPackageIds.has(pkgId)) return;
        incomingQIds.add(qId);
        upsertQ.run(qId, pkgId, JSON.stringify(q), idx);
      });

      const delQStmt = db.prepare('DELETE FROM questions WHERE id = ?');
      existingQRows.forEach((row) => {
        const shouldDelete = explicitDeletes
          ? (delQuestions.has(row.id) || deletedPackageIds.has(row.package_id)) && !incomingQIds.has(row.id)
          : !incomingQIds.has(row.id);
        if (shouldDelete) {
          delQStmt.run(row.id);
        }
      });
    }

    if (Array.isArray(payload.sessions)) {
      const existingSessionRows = db
        .prepare('SELECT id, student_id, package_id, data_json, updated_at FROM sessions')
        .all() as Array<{
          id: string;
          student_id: string;
          package_id: string;
          data_json: string;
          updated_at: string;
        }>;
      const existingSessionById = new Map(existingSessionRows.map((r) => [r.id, r]));
      const existingSessionByPair = new Map(
        existingSessionRows.map((r) => [`${r.student_id}::${r.package_id}`, r])
      );
      const upsertSess = db.prepare(
        `INSERT INTO sessions (id, student_id, package_id, data_json, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           student_id = excluded.student_id,
           package_id = excluded.package_id,
           data_json = excluded.data_json,
           updated_at = excluded.updated_at`
      );
      const incomingSessIds = new Set<string>();

      payload.sessions.forEach((s: any) => {
        if (!s || !s.id) return;
        const sessId = String(s.id);
        const stuId = String(s.studentId || '');
        const pkgId = String(s.packageId || '');
        if (deletedUserIds.has(stuId) || deletedPackageIds.has(pkgId)) return;
        incomingSessIds.add(sessId);

        const existingRow =
          existingSessionById.get(sessId) || existingSessionByPair.get(`${stuId}::${pkgId}`);
        const incomingUpdatedAt = String(s.updatedAt || new Date().toISOString());

        if (existingRow) {
          let existingParsed: any = null;
          try {
            existingParsed = JSON.parse(existingRow.data_json);
          } catch {
            existingParsed = null;
          }
          // Never downgrade an already finished exam session or overwrite newer live student state
          if (existingParsed?.status === 'Selesai' && s.status !== 'Selesai') return;
          const existingMs = Date.parse(existingRow.updated_at || existingParsed?.updatedAt || '') || 0;
          const incomingMs = Date.parse(incomingUpdatedAt) || 0;
          if (incomingMs <= existingMs) return;

          if (!canEditTeachingData && existingParsed) {
            const safeSession = {
              ...existingParsed,
              id: existingRow.id,
              status: s.status === 'Terkunci' ? 'Terkunci' : existingParsed.status === 'Terkunci' ? 'Sedang Ujian' : existingParsed.status,
              violations: Number.isFinite(Number(s.violations)) ? Number(s.violations) : existingParsed.violations,
              violationEpoch: Number.isFinite(Number(s.violationEpoch))
                ? Math.max(Number(existingParsed.violationEpoch) || 0, Number(s.violationEpoch))
                : existingParsed.violationEpoch,
              violationLogs: Array.isArray(s.violationLogs) ? s.violationLogs : existingParsed.violationLogs,
              updatedAt: incomingUpdatedAt
            };
            upsertSess.run(existingRow.id, existingRow.student_id, existingRow.package_id, JSON.stringify(safeSession), incomingUpdatedAt);
            return;
          }

          upsertSess.run(existingRow.id, stuId, pkgId, JSON.stringify({ ...s, id: existingRow.id }), incomingUpdatedAt);
          return;
        }

        if (canEditTeachingData) {
          upsertSess.run(sessId, stuId, pkgId, JSON.stringify(s), incomingUpdatedAt);
        }
      });

      const delSessStmt = db.prepare('DELETE FROM sessions WHERE id = ?');
      existingSessionRows.forEach((row) => {
        const cascadeDeleted = deletedUserIds.has(row.student_id) || deletedPackageIds.has(row.package_id);
        const explicitTarget = canResetExam && explicitDeletes && delSessions.has(row.id) && !incomingSessIds.has(row.id);
        if (cascadeDeleted || explicitTarget) {
          delSessStmt.run(row.id);
        }
      });
    }

    if (canEditTeachingData && Array.isArray(payload.results)) {
      const existingResultRows = db
        .prepare('SELECT id, student_id, package_id, data_json, submitted_at FROM results')
        .all() as Array<{
          id: string;
          student_id: string;
          package_id: string;
          data_json: string;
          submitted_at: string;
        }>;
      const existingResById = new Map(existingResultRows.map((r) => [r.id, r]));
      const upsertRes = db.prepare(
        `INSERT INTO results (id, student_id, package_id, data_json, submitted_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           student_id = excluded.student_id,
           package_id = excluded.package_id,
           data_json = excluded.data_json,
           submitted_at = excluded.submitted_at`
      );
      const incomingResIds = new Set<string>();

      payload.results.forEach((r: any) => {
        if (!r || !r.id) return;
        const resId = String(r.id);
        const stuId = String(r.studentId || '');
        const pkgId = String(r.packageId || '');
        if (deletedUserIds.has(stuId) || deletedPackageIds.has(pkgId)) return;
        incomingResIds.add(resId);

        const existingRow = existingResById.get(resId);
        const submittedAt = String(r.submittedAt || new Date().toISOString());
        if (existingRow) {
          let existingParsed: any = null;
          try {
            existingParsed = JSON.parse(existingRow.data_json);
          } catch {
            existingParsed = null;
          }
          const incomingEditMs = Date.parse(String(r.editedAt || '')) || 0;
          const existingEditMs = Date.parse(String(existingParsed?.editedAt || '')) || 0;
          const incomingSubMs = Date.parse(submittedAt) || 0;
          const existingSubMs = Date.parse(existingRow.submitted_at || '') || 0;

          if (incomingEditMs > existingEditMs || incomingSubMs > existingSubMs) {
            upsertRes.run(resId, stuId, pkgId, JSON.stringify(r), submittedAt);
          }
          return;
        }

        upsertRes.run(resId, stuId, pkgId, JSON.stringify(r), submittedAt);
      });

      const delResStmt = db.prepare('DELETE FROM results WHERE id = ?');
      existingResultRows.forEach((row) => {
        const cascadeDeleted = deletedUserIds.has(row.student_id) || deletedPackageIds.has(row.package_id);
        const explicitTarget = explicitDeletes && delResults.has(row.id) && !incomingResIds.has(row.id);
        if (cascadeDeleted || explicitTarget) {
          delResStmt.run(row.id);
        }
      });
    }

    if (Array.isArray(payload.broadcasts)) {
      const existingBcRows = db.prepare('SELECT id FROM broadcasts').all() as Array<{ id: string }>;
      const incomingBcIds = new Set<string>();
      const upsertBc = db.prepare(
        `INSERT INTO broadcasts (id, data_json, created_at)
         VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           data_json = excluded.data_json,
           created_at = excluded.created_at`
      );
      payload.broadcasts.forEach((b: any) => {
        if (!b || !b.id) return;
        const bcId = String(b.id);
        incomingBcIds.add(bcId);
        upsertBc.run(bcId, JSON.stringify(b), String(b.createdAt || new Date().toISOString()));
      });

      if (canResetExam && explicitDeletes && delBroadcasts.size > 0) {
        const delBcStmt = db.prepare('DELETE FROM broadcasts WHERE id = ?');
        existingBcRows.forEach((row) => {
          if (delBroadcasts.has(row.id) && !incomingBcIds.has(row.id)) {
            delBcStmt.run(row.id);
          }
        });
      }
    }

    const overrideMs = isCloudPull && Number(payload?.dataUpdatedAtMs) > 0
      ? Number(payload.dataUpdatedAtMs)
      : undefined;
    markWorkspaceModified(overrideMs);

    if (!isFullAdmin) {
      saveSettings({ settingsUpdatedAt: nowIso });
    }

    db.exec('COMMIT;');
    bumpStateVersion();
    checkpointDatabase('TRUNCATE');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function resequenceClassAbsenInDb(targetClassNames?: string[]): number {
  const allRows = getAllUserRows();
  const classList = Array.isArray(targetClassNames) && targetClassNames.length > 0
    ? Array.from(new Set(targetClassNames.map((c) => String(c || '').trim()).filter((c) => c && c !== '-')))
    : Array.from(new Set(
        allRows
          .filter((r) => hasUserRole(r, 'student'))
          .map((r) => String(r.class_name || '').trim())
          .filter((c) => c && c !== '-')
      ));
  if (classList.length === 0) return 0;

  let adjustedCount = 0;
  const updAbsen = db.prepare('UPDATE users SET no_absen = ? WHERE id = ?');

  classList.forEach((cls) => {
    const classStudents = allRows.filter(
      (r) => hasUserRole(r, 'student') && String(r.class_name || '').trim() === cls
    );
    if (classStudents.length === 0) return;

    const activeRows: DbUserRow[] = [];
    classStudents.forEach((r) => {
      const isAct = String(r.status_siswa || 'Aktif').trim().toLowerCase() === 'aktif';
      if (isAct) {
        activeRows.push(r);
      } else if (String(r.no_absen || '').trim() !== '') {
        updAbsen.run('', r.id);
        adjustedCount += 1;
      }
    });

    const useZeroPad = activeRows.some((r) => /^\s*0\d\s*$/.test(String(r.no_absen || '')));
    activeRows.sort((a, b) => {
      const na = parseInt(String(a.no_absen || '').trim(), 10);
      const nb = parseInt(String(b.no_absen || '').trim(), 10);
      const va = Number.isFinite(na) && na > 0 ? na : Number.MAX_SAFE_INTEGER;
      const vb = Number.isFinite(nb) && nb > 0 ? nb : Number.MAX_SAFE_INTEGER;
      if (va !== vb) return va - vb;
      const cmpName = String(a.name || '').localeCompare(String(b.name || ''), 'id', { sensitivity: 'base' });
      if (cmpName !== 0) return cmpName;
      const cmpNis = String(a.nis || '').localeCompare(String(b.nis || ''), 'id');
      if (cmpNis !== 0) return cmpNis;
      return (a.sort_order || 0) - (b.sort_order || 0);
    });

    activeRows.forEach((r, idx) => {
      const nextNo = useZeroPad ? String(idx + 1).padStart(2, '0') : String(idx + 1);
      if (String(r.no_absen || '').trim() !== nextNo) {
        updAbsen.run(nextNo, r.id);
        adjustedCount += 1;
      }
    });
  });

  return adjustedCount;
}

export function activateStudentsToNisNisn(studentIds?: string[]): {
  updatedCount: number;
  users: ApiUser[];
} {
  const rows = getAllUserRows().filter((r) => !isUserStaff(r) && hasUserRole(r, 'student'));
  const targetSet =
    Array.isArray(studentIds) && studentIds.length > 0 ? new Set(studentIds) : null;
  let updatedCount = 0;
  const affectedClasses = new Set<string>();

  db.exec('BEGIN IMMEDIATE;');
  try {
    const upd = db.prepare(`
      UPDATE users
      SET username = ?, password_hash = ?, password_is_nisn = 1, pin_display = ?, status_siswa = 'Aktif', nis = ?, nisn = ?
      WHERE id = ?
    `);
    rows.forEach((r, idx) => {
      if (targetSet && !targetSet.has(r.id)) return;
      const wasActive = String(r.status_siswa || 'Aktif').trim().toLowerCase() === 'aktif';
      const nis = String(r.nis || '').trim() || String(24001 + idx);
      const nisn = String(r.nisn || '').trim() || nis;
      const username = resolveUniqueUsername(nis, r.id);
      upd.run(username, hashPassword(nisn), nisn, nis, nisn, r.id);
      if (!wasActive && r.class_name && String(r.class_name).trim() !== '-') {
        affectedClasses.add(String(r.class_name).trim());
      }
      updatedCount += 1;
    });
    if (affectedClasses.size > 0) {
      resequenceClassAbsenInDb(Array.from(affectedClasses));
    }
    if (updatedCount > 0) {
      markWorkspaceModified();
      saveSettings({ settingsUpdatedAt: new Date().toISOString() });
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  bumpStateVersion();
  checkpointDatabase('TRUNCATE');

  return {
    updatedCount,
    users: getAllUserRows().map(rowToApiUser)
  };
}

export function createBroadcastRecord(input: {
  id?: string;
  targetId: string;
  message: string;
  sender?: string;
  createdAt?: string;
}): { id: string; targetId: string; message: string; sender: string; createdAt: string } {
  const id = String(input.id || `bc_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`).trim();
  const targetId = String(input.targetId || 'ALL').trim() || 'ALL';
  const message = String(input.message || '').trim().slice(0, 1000);
  const sender = String(input.sender || 'Admin CBT').trim().slice(0, 160) || 'Admin CBT';
  const createdAt = String(input.createdAt || new Date().toISOString());
  const record = { id, targetId, message, sender, createdAt };
  db.prepare(
    `INSERT INTO broadcasts (id, data_json, created_at)
     VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json, created_at = excluded.created_at`
  ).run(id, JSON.stringify(record), createdAt);
  markWorkspaceModified();
  bumpStateVersion();
  checkpointDatabase('TRUNCATE');
  return record;
}

export function updateGlobalTokenConfig(input: {
  globalToken?: string;
  syncAllPackages?: boolean;
}): { globalToken: string; packages: any[] } {
  const curSettings = getSettings();
  const nextToken = String(input.globalToken || curSettings.globalToken || 'AKM26X')
    .trim()
    .toUpperCase()
    .slice(0, 40) || curSettings.globalToken;

  db.exec('BEGIN IMMEDIATE;');
  try {
    saveSettings({ globalToken: nextToken, settingsUpdatedAt: new Date().toISOString() });
    if (input.syncAllPackages) {
      const pkgRows = db
        .prepare('SELECT id, data_json FROM packages ORDER BY sort_order ASC, rowid ASC')
        .all() as Array<{ id: string; data_json: string }>;
      const updPkg = db.prepare('UPDATE packages SET data_json = ? WHERE id = ?');
      pkgRows.forEach((row) => {
        try {
          const parsed = JSON.parse(row.data_json);
          const hasClassOverrides =
            parsed.targetClassTokens && Object.keys(parsed.targetClassTokens).length > 0;
          const hasStudentOverrides =
            parsed.targetStudentTokens && Object.keys(parsed.targetStudentTokens).length > 0;
          if (parsed.tokenMode !== 'global' || hasClassOverrides || hasStudentOverrides) {
            parsed.tokenMode = 'global';
            parsed.targetClassTokens = {};
            parsed.targetStudentTokens = {};
            updPkg.run(JSON.stringify(parsed), row.id);
          }
        } catch {
          // ignore malformed package
        }
      });
    }
    markWorkspaceModified();
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
  bumpStateVersion();
  checkpointDatabase('TRUNCATE');
  return {
    globalToken: nextToken,
    packages: getAllPackages()
  };
}

export function resetDatabaseToSeedPreservingAdmin(): void {
  const admRow = getUserRowById('adm_1');
  const preservedHash = admRow ? admRow.password_hash : '';
  const resetTs = Date.now();

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare('DELETE FROM users').run();
    db.prepare('DELETE FROM packages').run();
    db.prepare('DELETE FROM questions').run();
    db.prepare('DELETE FROM sessions').run();
    db.prepare('DELETE FROM results').run();
    db.prepare('DELETE FROM broadcasts').run();

    const seedSettings = createSeedSettings();
    db.prepare(
      'INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json'
    ).run('app', JSON.stringify(seedSettings));

    const seedUsers = createSeedUsers();
    const insUser = db.prepare(`
      INSERT INTO users (
        id, role, roles_json, username, password_hash, password_is_nisn, pin_display,
        name, nis, nisn, class_name, no_absen, tempat_lahir, tanggal_lahir,
        email, foto, alamat, no_hp, jenis_kelamin, status_siswa, wali_kelas,
        guru_bk, tahun_ajaran, category, ruang, sesi, extra_time_pct, assigned_packages_json, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    seedUsers.forEach((u, idx) => {
      const roles = normalizeUserRoles(u.roles, u.role);
      const primaryRole = roles[0];
      const pwHash =
        u.id === 'adm_1'
          ? preservedHash
          : primaryRole === 'student' && u.defaultPlainPassword
            ? hashPassword(u.defaultPlainPassword)
            : '';
      insUser.run(
        u.id,
        primaryRole,
        JSON.stringify(roles),
        u.username,
        pwHash,
        primaryRole === 'student' ? 1 : 0,
        u.pin || '',
        u.name,
        u.nis,
        u.nisn,
        u.className,
        u.noAbsen || '',
        u.tempatLahir || '',
        u.tanggalLahir || '',
        u.email || '',
        u.foto || '',
        u.alamat || '',
        u.noHp || '',
        u.jenisKelamin || '',
        u.statusSiswa || 'Aktif',
        u.waliKelas || '',
        u.guruBk || '',
        u.tahunAjaran || '2026/2027',
        u.category,
        u.ruang || '',
        u.sesi || '',
        u.extraTimePct,
        JSON.stringify(u.assignedPackages || []),
        idx
      );
    });

    const insPkg = db.prepare('INSERT INTO packages (id, data_json, sort_order) VALUES (?, ?, ?)');
    createSeedPackages().forEach((p, idx) => insPkg.run(p.id, JSON.stringify(p), idx));

    const insQ = db.prepare(
      'INSERT INTO questions (id, package_id, data_json, sort_order) VALUES (?, ?, ?, ?)'
    );
    createSeedQuestions().forEach((q, idx) => insQ.run(q.id, q.packageId, JSON.stringify(q), idx));

    db.prepare(
      'INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json'
    ).run('seed_initialized_v1', '"1"');
    saveWorkspaceMeta({
      initializedByUser: false,
      dataUpdatedAtMs: 0,
      lastResetAtMs: resetTs,
      cloudSyncVersion: '',
    });

    db.exec('COMMIT;');
    bumpStateVersion();
    checkpointDatabase('TRUNCATE');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

// --- Shared CBT Domain Logic (Targeting, Token Resolution, Schedule, Scoring) ---
export function normalizePackageTokenMap(rawMap: unknown, isStudentMap = false): Record<string, string> {
  const out: Record<string, string> = {};
  if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return out;
  const seenLower = new Set<string>();
  Object.entries(rawMap as Record<string, unknown>).forEach(([rawKey, rawVal]) => {
    const key = isStudentMap
      ? String(rawKey || '').trim().slice(0, 128)
      : String(rawKey || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const tok = String(rawVal || '').trim().toUpperCase().slice(0, 40);
    if (!key || !tok) return;
    const dedupeKey = isStudentMap ? key : key.toLowerCase();
    if (seenLower.has(dedupeKey)) return;
    seenLower.add(dedupeKey);
    out[key] = tok;
  });
  return out;
}

export function normalizePackageRecord(pkg: any): any {
  if (!pkg || typeof pkg !== 'object') return pkg;
  const tokenMode =
    pkg.tokenMode === 'custom' || pkg.tokenMode === 'per_target' ? pkg.tokenMode : 'global';
  const targetMode =
    pkg.targetMode === 'ALL' || pkg.targetMode === 'CUSTOM' ? pkg.targetMode : 'MANUAL';
  return {
    ...pkg,
    tokenMode,
    customToken: String(pkg.customToken || '').trim().toUpperCase().slice(0, 40),
    targetMode,
    targetClasses: Array.isArray(pkg.targetClasses)
      ? pkg.targetClasses.map((c: unknown) => String(c || '').replace(/\s+/g, ' ').trim()).filter(Boolean)
      : [],
    targetStudentIds: Array.isArray(pkg.targetStudentIds)
      ? pkg.targetStudentIds.map((id: unknown) => String(id || '').trim()).filter(Boolean)
      : [],
    targetClassTokens: normalizePackageTokenMap(pkg.targetClassTokens, false),
    targetStudentTokens: normalizePackageTokenMap(pkg.targetStudentTokens, true),
    shuffleQuestions: Boolean(pkg.shuffleQuestions),
    shuffleOptions: Boolean(pkg.shuffleOptions),
    enforceEndTime: Boolean(pkg.enforceEndTime),
    requireFullscreen: Boolean(pkg.requireFullscreen),
  };
}

export function resolveExpectedPackageToken(
  pkg: any,
  stu: Pick<ApiUser, 'id' | 'className'> | null | undefined,
  settings: Pick<SeedSettings, 'globalToken'>
): { token: string; source: 'student' | 'class' | 'custom' | 'global' } {
  const stuId = String(stu?.id || '').trim();
  const stuTokens = normalizePackageTokenMap(pkg?.targetStudentTokens, true);
  if (stuId && stuTokens[stuId]) {
    return { token: stuTokens[stuId], source: 'student' };
  }

  const stuClsNorm = String(stu?.className || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (stuClsNorm) {
    const clsTokens = normalizePackageTokenMap(pkg?.targetClassTokens, false);
    for (const [clsKey, tok] of Object.entries(clsTokens)) {
      if (clsKey.replace(/\s+/g, ' ').trim().toLowerCase() === stuClsNorm && tok) {
        return { token: tok, source: 'class' };
      }
    }
  }

  const customTok = String(pkg?.customToken || '').trim().toUpperCase();
  if ((pkg?.tokenMode === 'custom' || pkg?.tokenMode === 'per_target') && customTok) {
    return { token: customTok, source: 'custom' };
  }

  return {
    token: String(settings?.globalToken || 'AKM26X').trim().toUpperCase(),
    source: 'global',
  };
}

export function isPackageKeyVisible(pkg: any, settings: SeedSettings): boolean {
  if (pkg && (pkg.showKey === 'show' || pkg.showKey === true)) return true;
  if (pkg && (pkg.showKey === 'hide' || pkg.showKey === false)) return false;
  return Boolean(settings.showKeyToStudent);
}

export function isStudentTargetedByPackage(pkg: any, stu: ApiUser): boolean {
  if (!pkg || !stu) return false;
  const mode = pkg.targetMode || 'MANUAL';
  if (mode === 'ALL') return true;
  if (mode === 'CUSTOM') {
    const clsList: string[] = Array.isArray(pkg.targetClasses) ? pkg.targetClasses : [];
    const stuList: string[] = Array.isArray(pkg.targetStudentIds) ? pkg.targetStudentIds : [];
    const stuCls = String(stu.className || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const matchCls = clsList.some(
      (c) => String(c || '').replace(/\s+/g, ' ').trim().toLowerCase() === stuCls
    );
    const matchStu = stuList.includes(stu.id);
    return matchCls || matchStu;
  }
  return Array.isArray(stu.assignedPackages) && stu.assignedPackages.includes(pkg.id);
}

export function isQuestionVisibleToStudent(q: any, stu: ApiUser): boolean {
  if (!q || !stu) return true;
  const hasCls = Array.isArray(q.targetClasses) && q.targetClasses.length > 0;
  const hasStu = Array.isArray(q.targetStudentIds) && q.targetStudentIds.length > 0;
  if (!hasCls && !hasStu) return true;
  const stuCls = String(stu.className || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const matchCls =
    hasCls &&
    q.targetClasses.some(
      (c: string) => String(c || '').replace(/\s+/g, ' ').trim().toLowerCase() === stuCls
    );
  const matchStu = hasStu && q.targetStudentIds.includes(stu.id);
  return matchCls || matchStu;
}

export function getNowWibClock(): { hhmm: string; secondsOfDay: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).formatToParts(new Date());
    const hhRaw = parts.find((p) => p.type === 'hour')?.value || '00';
    const hh = hhRaw === '24' ? '00' : hhRaw;
    const mm = parts.find((p) => p.type === 'minute')?.value || '00';
    const ss = parts.find((p) => p.type === 'second')?.value || '00';
    return {
      hhmm: `${hh}:${mm}`,
      secondsOfDay: Number(hh) * 3600 + Number(mm) * 60 + Number(ss)
    };
  } catch {
    const d = new Date(Date.now() + 7 * 60 * 60 * 1000);
    const hh = d.getUTCHours();
    const mm = d.getUTCMinutes();
    const ss = d.getUTCSeconds();
    return {
      hhmm: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
      secondsOfDay: hh * 3600 + mm * 60 + ss
    };
  }
}

export function getNowWibHHMM(): string {
  return getNowWibClock().hhmm;
}

export function parseHHMMToSeconds(hhmm: string, isEnd = false): number {
  const m = String(hhmm || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return isEnd ? 86399 : 0;
  const h = Math.max(0, Math.min(23, Number(m[1])));
  const min = Math.max(0, Math.min(59, Number(m[2])));
  return h * 3600 + min * 60 + (isEnd ? 59 : 0);
}

export function capRemainingSecondsWithEndTime(
  pkg: any,
  baseSeconds: number
): { remainingSeconds: number; cappedByEndTime: boolean } {
  const safeBase = Math.max(0, Math.floor(baseSeconds));
  if (!pkg || !pkg.enforceEndTime) {
    return { remainingSeconds: safeBase, cappedByEndTime: false };
  }
  const start = pkg.startTime || '00:00';
  const end = pkg.endTime || '23:59';
  const { secondsOfDay } = getNowWibClock();
  const startSec = parseHHMMToSeconds(start, false);
  const endSec = parseHHMMToSeconds(end, true);
  let secondsUntilEnd = 0;
  if (start <= end) {
    secondsUntilEnd = Math.max(0, endSec - secondsOfDay);
  } else {
    secondsUntilEnd =
      secondsOfDay >= startSec
        ? 86400 - secondsOfDay + endSec
        : Math.max(0, endSec - secondsOfDay);
  }
  if (secondsUntilEnd < safeBase) {
    return { remainingSeconds: Math.max(0, secondsUntilEnd), cappedByEndTime: true };
  }
  return { remainingSeconds: safeBase, cappedByEndTime: false };
}

export function isScheduleOpen(pkg: any): boolean {
  const now = getNowWibHHMM();
  const start = pkg.startTime || '00:00';
  const end = pkg.endTime || '23:59';
  if (start <= end) return now >= start && now <= end;
  return now >= start || now <= end;
}

export function deterministicShuffleQuestions(questions: any[], seedStr: string): any[] {
  const arr = [...questions];
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  const rand = () => {
    h = (h + 0x6d2b79f5) >>> 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function orderQuestionsByIds(questions: any[], questionIds: unknown): any[] {
  if (!Array.isArray(questionIds) || questionIds.length === 0) return questions;
  const byId = new Map(questions.map((q) => [String(q.id), q]));
  const ordered: any[] = [];
  const seen = new Set<string>();
  questionIds.forEach((rawId) => {
    const id = String(rawId || '');
    const found = byId.get(id);
    if (found && !seen.has(id)) {
      ordered.push(found);
      seen.add(id);
    }
  });
  questions.forEach((q) => {
    if (!seen.has(String(q.id))) {
      ordered.push(q);
    }
  });
  return ordered;
}

export function normalizeShortAnswerText(val: unknown, caseSensitive = false): string {
  const s = String(val ?? '').trim().replace(/\s+/g, ' ');
  return caseSensitive ? s : s.toLowerCase();
}

export function isQuestionAnswered(q: any, ans: any): boolean {
  if (ans === undefined || ans === null) return false;
  if (q.type === 'PG_SINGLE' || q.type === 'ANALYTICAL') return typeof ans === 'number';
  if (q.type === 'PG_COMPLEX') return Array.isArray(ans) && ans.length > 0;
  if (q.type === 'TRUE_FALSE') return Array.isArray(ans) && ans.some((v) => v === true || v === false);
  if (q.type === 'MATCHING') {
    return Array.isArray(ans) && ans.some((v) => v !== '' && v !== null && v !== undefined);
  }
  if (q.type === 'SHORT_ANSWER' || q.type === 'ESSAY') {
    return typeof ans === 'string' && ans.trim().length > 0;
  }
  return false;
}

export function gradeQuestion(q: any, ans: any): number {
  if (!isQuestionAnswered(q, ans)) return 0;
  if (q.type === 'PG_SINGLE' || q.type === 'ANALYTICAL') {
    return ans === q.answer ? 1 : 0;
  }
  if (q.type === 'PG_COMPLEX') {
    const correctSet: number[] = Array.isArray(q.answer) ? q.answer : [];
    if (correctSet.length === 0) return 0;
    const selected: number[] = Array.isArray(ans) ? ans : [];
    const correctHits = selected.filter((idx) => correctSet.includes(idx)).length;
    const wrongHits = selected.filter((idx) => !correctSet.includes(idx)).length;
    const raw = (correctHits - 0.5 * wrongHits) / correctSet.length;
    return Math.max(0, Math.min(1, raw));
  }
  if (q.type === 'TRUE_FALSE') {
    const stmts: any[] = q.statements || [];
    if (stmts.length === 0) return 0;
    let hits = 0;
    stmts.forEach((st, idx) => {
      if (ans[idx] === st.answer) hits += 1;
    });
    return hits / stmts.length;
  }
  if (q.type === 'MATCHING') {
    const pairs: any[] = q.pairs || [];
    if (pairs.length === 0) return 0;
    let hits = 0;
    pairs.forEach((p, idx) => {
      if (ans[idx] === p.right) hits += 1;
    });
    return hits / pairs.length;
  }
  if (q.type === 'SHORT_ANSWER') {
    const rawList: string[] = Array.isArray(q.acceptedAnswers)
      ? q.acceptedAnswers
      : (typeof q.answer === 'string' && q.answer ? [q.answer] : []);
    const caseSensitive = Boolean(q.caseSensitive);
    const stuNorm = normalizeShortAnswerText(ans, caseSensitive);
    if (!stuNorm) return 0;
    return rawList.some((acc) => normalizeShortAnswerText(acc, caseSensitive) === stuNorm) ? 1 : 0;
  }
  if (q.type === 'ESSAY') {
    return 0;
  }
  return 0;
}

export function computeExamResult(questions: any[], answers: Record<string, any>) {
  let totalPoints = 0;
  let needsManualReview = false;
  const breakdown = questions.map((q) => {
    const answered = isQuestionAnswered(q, answers[q.id]);
    const pts = gradeQuestion(q, answers[q.id]);
    totalPoints += pts;
    const isEssay = q.type === 'ESSAY';
    if (isEssay) needsManualReview = true;
    return {
      questionId: q.id,
      earned: Number(pts.toFixed(2)),
      answered,
      ...(isEssay ? { needsManualReview: true, manualGraded: false } : {})
    };
  });
  const finalScore =
    questions.length > 0 ? Number(((totalPoints / questions.length) * 100).toFixed(1)) : 0;
  return { score: finalScore, breakdown, needsManualReview };
}

export function gradeResultEssayItems(
  resultId: string,
  grades: Record<string, { earnedPct: number; teacherNote?: string }>,
  actorName: string
): any | null {
  const row = db.prepare('SELECT id, data_json FROM results WHERE id = ?').get(resultId) as
    | { id: string; data_json: string }
    | undefined;
  if (!row) return null;
  const parsed = JSON.parse(row.data_json);
  const stuRow = getUserRowById(String(parsed.studentId || ''));
  const stu = stuRow ? rowToApiUser(stuRow) : null;
  const qs = getAllQuestions().filter(
    (q) => q.packageId === parsed.packageId && (!stu || isQuestionVisibleToStudent(q, stu))
  );
  const existingBreakdown: any[] = Array.isArray(parsed.breakdown) ? parsed.breakdown : [];
  const byQId = new Map(existingBreakdown.map((b: any) => [String(b.questionId), b]));
  const orderedQuestions = qs.length > 0
    ? qs
    : existingBreakdown.map((b: any) => ({ id: b.questionId, type: 'ESSAY' }));

  let totalPoints = 0;
  let anyPending = false;
  const updatedBreakdown = orderedQuestions.map((q: any) => {
    const prevBd = byQId.get(String(q.id));
    const ans = parsed.answers ? parsed.answers[q.id] : undefined;
    const baseEarned = prevBd ? Number(prevBd.earned) || 0 : gradeQuestion(q, ans);
    const gradeInput = grades[String(q.id)];
    if (q.type === 'ESSAY' || (prevBd && (prevBd.needsManualReview !== undefined || prevBd.manualGraded !== undefined))) {
      if (gradeInput && Number.isFinite(Number(gradeInput.earnedPct))) {
        const clampedPct = Math.max(0, Math.min(100, Number(gradeInput.earnedPct)));
        const earned = Number((clampedPct / 100).toFixed(2));
        totalPoints += earned;
        return {
          ...(prevBd || {}),
          questionId: q.id,
          answered: prevBd ? Boolean(prevBd.answered) : isQuestionAnswered(q, ans),
          earned,
          needsManualReview: false,
          manualGraded: true,
          teacherNote: String(gradeInput.teacherNote || '').trim().slice(0, 500)
        };
      }
      if (prevBd?.needsManualReview) anyPending = true;
      totalPoints += baseEarned;
      return prevBd || { questionId: q.id, earned: baseEarned, answered: isQuestionAnswered(q, ans), needsManualReview: true, manualGraded: false };
    }
    totalPoints += baseEarned;
    return prevBd || { questionId: q.id, earned: baseEarned, answered: isQuestionAnswered(q, ans) };
  });

  const nextScore =
    updatedBreakdown.length > 0
      ? Number(((totalPoints / updatedBreakdown.length) * 100).toFixed(1))
      : Number(parsed.score) || 0;
  const nowIso = new Date().toISOString();
  const updated = {
    ...parsed,
    breakdown: updatedBreakdown,
    score: nextScore,
    needsManualReview: anyPending,
    editedAt: nowIso,
    editedBy: actorName
  };

  db.prepare('UPDATE results SET data_json = ? WHERE id = ?').run(JSON.stringify(updated), resultId);
  markWorkspaceModified();
  bumpStateVersion();
  checkpointDatabase('TRUNCATE');
  return updated;
}

export interface AuditLogEntry {
  id: number;
  createdAt: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  action: string;
  target: string;
  details: Record<string, any>;
}

export function recordAuditLog(entry: {
  actorId: string;
  actorName: string;
  actorRole: string;
  action: string;
  target?: string;
  details?: Record<string, any>;
}): void {
  try {
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO audit_logs (created_at, actor_id, actor_name, actor_role, action, target, details_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      nowIso,
      String(entry.actorId || 'system').slice(0, 128),
      String(entry.actorName || 'System').slice(0, 160),
      String(entry.actorRole || 'system').slice(0, 64),
      String(entry.action || 'UNKNOWN').slice(0, 80),
      String(entry.target || '').slice(0, 200),
      JSON.stringify(entry.details || {}).slice(0, 2000)
    );
    db.exec('DELETE FROM audit_logs WHERE id NOT IN (SELECT id FROM audit_logs ORDER BY id DESC LIMIT 1500)');
  } catch (err) {
    console.warn('Audit log write warning:', err);
  }
}

export function getAuditLogs(limit = 150): AuditLogEntry[] {
  const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
  const rows = db
    .prepare(
      'SELECT id, created_at, actor_id, actor_name, actor_role, action, target, details_json FROM audit_logs ORDER BY id DESC LIMIT ?'
    )
    .all(safeLimit) as Array<{
    id: number;
    created_at: string;
    actor_id: string;
    actor_name: string;
    actor_role: string;
    action: string;
    target: string;
    details_json: string;
  }>;
  return rows.map((r) => {
    let details: Record<string, any> = {};
    try {
      details = JSON.parse(r.details_json || '{}');
    } catch {
      details = {};
    }
    return {
      id: Number(r.id),
      createdAt: r.created_at,
      actorId: r.actor_id,
      actorName: r.actor_name,
      actorRole: r.actor_role,
      action: r.action,
      target: r.target,
      details
    };
  });
}

export function sanitizeQuestionForExam(q: any) {
  const clone = JSON.parse(JSON.stringify(q));
  delete clone.answer;
  delete clone.explanation;
  delete clone.acceptedAnswers;
  delete clone.caseSensitive;
  delete clone.rubric;
  if (Array.isArray(clone.statements)) {
    clone.statements = clone.statements.map((st: any) => ({
      text: st.text,
      image: st.image || ''
    }));
  }
  return clone;
}
