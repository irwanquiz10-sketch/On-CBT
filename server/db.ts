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

const dataDir = path.resolve(process.cwd(), 'data');
fs.mkdirSync(dataDir, { recursive: true });
const dbPath = path.resolve(dataDir, 'cbt.db');

export const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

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
`);

// Safe migration for existing databases adding roles_json column
try {
  const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  if (!userCols.some((c) => c.name === 'roles_json')) {
    db.exec("ALTER TABLE users ADD COLUMN roles_json TEXT NOT NULL DEFAULT '[]';");
  }
  db.exec(
    "UPDATE users SET roles_json = json_array(role) WHERE roles_json IS NULL OR TRIM(roles_json) = '' OR TRIM(roles_json) = '[]';"
  );
} catch (err) {
  console.error('Users roles_json migration warning:', err);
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
  extraTimePct: number;
  assignedPackages: string[];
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
    extraTimePct: Number(row.extra_time_pct) || 0,
    assignedPackages: assigned
  };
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
  const existingSettings = db.prepare('SELECT key FROM settings WHERE key = ?').get('app');
  if (!existingSettings) {
    saveSettings(createSeedSettings());
  }

  const userCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
  if ((userCountRow?.cnt || 0) === 0) {
    const seedUsers = createSeedUsers();
    const insertUser = db.prepare(`
      INSERT INTO users (
        id, role, roles_json, username, password_hash, password_is_nisn, pin_display,
        name, nis, nisn, class_name, no_absen, tempat_lahir, tanggal_lahir,
        email, foto, alamat, no_hp, jenis_kelamin, status_siswa, wali_kelas,
        guru_bk, tahun_ajaran, category, extra_time_pct, assigned_packages_json, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        u.extraTimePct,
        JSON.stringify(u.assignedPackages || []),
        idx
      );
    });
  } else {
    // Normalize any legacy seed or siswa<nis> accounts automatically to NIS / NISN
    const rows = getAllUserRows();
    const updateCred = db.prepare(`
      UPDATE users
      SET username = ?, password_hash = ?, password_is_nisn = 1, pin_display = ?, status_siswa = 'Aktif'
      WHERE id = ?
    `);
    rows.forEach((r) => {
      if (!isUserStaff(r) && hasUserRole(r, 'student') && r.nis && r.nisn) {
        const lowerUser = String(r.username || '').toLowerCase();
        const isLegacyUsername =
          ['ahmad', 'nadia', 'bagas', 'citra'].includes(lowerUser) ||
          lowerUser === `siswa${r.nis.toLowerCase()}`;
        if (isLegacyUsername) {
          const targetUsername = resolveUniqueUsername(r.nis, r.id);
          updateCred.run(targetUsername, hashPassword(r.nisn), r.nisn, r.id);
        }
      }
    });
  }

  const pkgCountRow = db.prepare('SELECT COUNT(*) AS cnt FROM packages').get() as { cnt: number };
  if ((pkgCountRow?.cnt || 0) === 0) {
    const pkgs = createSeedPackages();
    const insPkg = db.prepare('INSERT INTO packages (id, data_json, sort_order) VALUES (?, ?, ?)');
    pkgs.forEach((p, idx) => insPkg.run(p.id, JSON.stringify(p), idx));

    const qs = createSeedQuestions();
    const insQ = db.prepare(
      'INSERT INTO questions (id, package_id, data_json, sort_order) VALUES (?, ?, ?, ?)'
    );
    qs.forEach((q, idx) => insQ.run(q.id, q.packageId, JSON.stringify(q), idx));
  }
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

export function getFullAdminState() {
  return {
    settings: getSettings(),
    users: getAllUserRows().map(rowToApiUser),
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

  db.exec('BEGIN IMMEDIATE;');
  try {
    if (isFullAdmin && payload.settings && typeof payload.settings === 'object') {
      saveSettings(payload.settings);
    }

    if (canEditTeachingData && Array.isArray(payload.users)) {
      const existingRows = getAllUserRows();
      const existingById = new Map(existingRows.map((r) => [r.id, r]));
      const incomingIds = new Set<string>();
      const delAuthForUser = db.prepare('DELETE FROM auth_sessions WHERE user_id = ?');

      const upsertUser = db.prepare(`
        INSERT INTO users (
          id, role, roles_json, username, password_hash, password_is_nisn, pin_display,
          name, nis, nisn, class_name, no_absen, tempat_lahir, tanggal_lahir,
          email, foto, alamat, no_hp, jenis_kelamin, status_siswa, wali_kelas,
          guru_bk, tahun_ajaran, category, extra_time_pct, assigned_packages_json, sort_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        const nis = String(u.nis || (hasStudent ? '' : '-')).trim();
        const nisn = String(u.nisn || (hasStudent ? '' : '-')).trim();
        const desiredUser = String(u.username || (hasStudent ? nis : '') || '').trim();
        const username = resolveUniqueUsername(desiredUser || userId, userId);

        const explicitPw =
          typeof u.newPassword === 'string' && u.newPassword.trim()
            ? u.newPassword.trim()
            : typeof u.password === 'string' &&
                u.password.trim() &&
                u.password.trim() !== '••••••'
              ? u.password.trim()
              : '';

        let pwHash = prev ? prev.password_hash : '';
        let pwIsNisn = prev ? prev.password_is_nisn : isPureStudent ? 1 : 0;
        let pinDisp = prev ? prev.pin_display : String(u.pin || '').trim();

        if (userId === 'adm_1' && !u.newPassword) {
          pwHash = prev ? prev.password_hash : '';
          pwIsNisn = 0;
          pinDisp = '';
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
        } else if (!prev && isPureStudent) {
          const fallbackPw = nisn || String(u.pin || '').trim() || nis || '123456';
          pwHash = hashPassword(fallbackPw);
          pwIsNisn = nisn && fallbackPw === nisn ? 1 : 0;
          pinDisp = String(u.pin || fallbackPw);
        } else if (prev && isPureStudent && prev.password_is_nisn === 1 && nisn && prev.nisn !== nisn) {
          pwHash = hashPassword(nisn);
          pwIsNisn = 1;
          pinDisp = nisn;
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
          String(u.noAbsen || ''),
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
          hasStudent ? (Number(u.extraTimePct) || 0) : 0,
          JSON.stringify(Array.isArray(u.assignedPackages) ? u.assignedPackages : []),
          idx
        );
      });

      const delUser = db.prepare('DELETE FROM users WHERE id = ?');
      existingRows.forEach((r) => {
        if (!incomingIds.has(r.id) && r.id !== callerId && r.id !== 'adm_1') {
          if (!isFullAdmin && isUserStaff(r)) return;
          delUser.run(r.id);
          delAuthForUser.run(r.id);
        }
      });
    }

    if (canEditTeachingData && Array.isArray(payload.packages)) {
      db.prepare('DELETE FROM packages').run();
      const insPkg = db.prepare('INSERT INTO packages (id, data_json, sort_order) VALUES (?, ?, ?)');
      payload.packages.forEach((p: any, idx: number) => {
        if (p && p.id) insPkg.run(String(p.id), JSON.stringify(p), idx);
      });
    }

    if (canEditTeachingData && Array.isArray(payload.questions)) {
      db.prepare('DELETE FROM questions').run();
      const insQ = db.prepare(
        'INSERT INTO questions (id, package_id, data_json, sort_order) VALUES (?, ?, ?, ?)'
      );
      payload.questions.forEach((q: any, idx: number) => {
        if (q && q.id) insQ.run(String(q.id), String(q.packageId || ''), JSON.stringify(q), idx);
      });
    }

    if (Array.isArray(payload.sessions)) {
      db.prepare('DELETE FROM sessions').run();
      const insS = db.prepare(
        'INSERT INTO sessions (id, student_id, package_id, data_json, updated_at) VALUES (?, ?, ?, ?, ?)'
      );
      payload.sessions.forEach((s: any) => {
        if (s && s.id) {
          insS.run(
            String(s.id),
            String(s.studentId || ''),
            String(s.packageId || ''),
            JSON.stringify(s),
            String(s.updatedAt || new Date().toISOString())
          );
        }
      });
    }

    if (Array.isArray(payload.results)) {
      db.prepare('DELETE FROM results').run();
      const insR = db.prepare(
        'INSERT INTO results (id, student_id, package_id, data_json, submitted_at) VALUES (?, ?, ?, ?, ?)'
      );
      payload.results.forEach((r: any) => {
        if (r && r.id) {
          insR.run(
            String(r.id),
            String(r.studentId || ''),
            String(r.packageId || ''),
            JSON.stringify(r),
            String(r.submittedAt || new Date().toISOString())
          );
        }
      });
    }

    if (Array.isArray(payload.broadcasts)) {
      db.prepare('DELETE FROM broadcasts').run();
      const insB = db.prepare(
        'INSERT INTO broadcasts (id, data_json, created_at) VALUES (?, ?, ?)'
      );
      payload.broadcasts.forEach((b: any) => {
        if (b && b.id) {
          insB.run(
            String(b.id),
            JSON.stringify(b),
            String(b.createdAt || new Date().toISOString())
          );
        }
      });
    }

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

export function activateStudentsToNisNisn(studentIds?: string[]): {
  updatedCount: number;
  users: ApiUser[];
} {
  const rows = getAllUserRows().filter((r) => !isUserStaff(r) && hasUserRole(r, 'student'));
  const targetSet =
    Array.isArray(studentIds) && studentIds.length > 0 ? new Set(studentIds) : null;
  let updatedCount = 0;

  db.exec('BEGIN IMMEDIATE;');
  try {
    const upd = db.prepare(`
      UPDATE users
      SET username = ?, password_hash = ?, password_is_nisn = 1, pin_display = ?, status_siswa = 'Aktif', nis = ?, nisn = ?
      WHERE id = ?
    `);
    rows.forEach((r, idx) => {
      if (targetSet && !targetSet.has(r.id)) return;
      const nis = String(r.nis || '').trim() || String(24001 + idx);
      const nisn = String(r.nisn || '').trim() || nis;
      const username = resolveUniqueUsername(nis, r.id);
      upd.run(username, hashPassword(nisn), nisn, nis, nisn, r.id);
      updatedCount += 1;
    });
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }

  return {
    updatedCount,
    users: getAllUserRows().map(rowToApiUser)
  };
}

export function resetDatabaseToSeedPreservingAdmin(): void {
  const admRow = getUserRowById('adm_1');
  const preservedHash = admRow ? admRow.password_hash : '';

  db.exec('BEGIN IMMEDIATE;');
  try {
    db.prepare('DELETE FROM users').run();
    db.prepare('DELETE FROM packages').run();
    db.prepare('DELETE FROM questions').run();
    db.prepare('DELETE FROM sessions').run();
    db.prepare('DELETE FROM results').run();
    db.prepare('DELETE FROM broadcasts').run();

    saveSettings(createSeedSettings());

    const seedUsers = createSeedUsers();
    const insUser = db.prepare(`
      INSERT INTO users (
        id, role, roles_json, username, password_hash, password_is_nisn, pin_display,
        name, nis, nisn, class_name, no_absen, tempat_lahir, tanggal_lahir,
        email, foto, alamat, no_hp, jenis_kelamin, status_siswa, wali_kelas,
        guru_bk, tahun_ajaran, category, extra_time_pct, assigned_packages_json, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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

    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

// --- Shared CBT Domain Logic (Targeting, Schedule, Scoring) ---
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
    const stuCls = String(stu.className || '').trim().toLowerCase();
    const matchCls = clsList.some((c) => String(c || '').trim().toLowerCase() === stuCls);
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
  const stuCls = String(stu.className || '').trim().toLowerCase();
  const matchCls =
    hasCls && q.targetClasses.some((c: string) => String(c || '').trim().toLowerCase() === stuCls);
  const matchStu = hasStu && q.targetStudentIds.includes(stu.id);
  return matchCls || matchStu;
}

export function isScheduleOpen(pkg: any): boolean {
  const d = new Date();
  const now = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  const start = pkg.startTime || '00:00';
  const end = pkg.endTime || '23:59';
  if (start <= end) return now >= start && now <= end;
  return now >= start || now <= end;
}

export function isQuestionAnswered(q: any, ans: any): boolean {
  if (ans === undefined || ans === null) return false;
  if (q.type === 'PG_SINGLE' || q.type === 'ANALYTICAL') return typeof ans === 'number';
  if (q.type === 'PG_COMPLEX') return Array.isArray(ans) && ans.length > 0;
  if (q.type === 'TRUE_FALSE') return Array.isArray(ans) && ans.some((v) => v === true || v === false);
  if (q.type === 'MATCHING') {
    return Array.isArray(ans) && ans.some((v) => v !== '' && v !== null && v !== undefined);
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
  return 0;
}

export function computeExamResult(questions: any[], answers: Record<string, any>) {
  let totalPoints = 0;
  const breakdown = questions.map((q) => {
    const pts = gradeQuestion(q, answers[q.id]);
    totalPoints += pts;
    return { questionId: q.id, earned: Number(pts.toFixed(2)) };
  });
  const finalScore =
    questions.length > 0 ? Number(((totalPoints / questions.length) * 100).toFixed(1)) : 0;
  return { score: finalScore, breakdown };
}

export function sanitizeQuestionForExam(q: any) {
  const clone = JSON.parse(JSON.stringify(q));
  delete clone.answer;
  delete clone.explanation;
  if (Array.isArray(clone.statements)) {
    clone.statements = clone.statements.map((st: any) => ({
      text: st.text,
      image: st.image || ''
    }));
  }
  return clone;
}
