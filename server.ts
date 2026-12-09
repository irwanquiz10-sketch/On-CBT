import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  activateStudentsToNisNisn,
  bumpStateVersion,
  checkpointDatabase,
  closeDatabaseGracefully,
  computeExamResult,
  createAuthSession,
  createBroadcastRecord,
  db,
  ensureSeeded,
  getAllBroadcasts,
  getAllPackages,
  getAllQuestions,
  getAllResults,
  getAllSessions,
  getAllUserRows,
  getEnvAdminPasscode,
  getFullAdminState,
  getSettings,
  getStateVersion,
  getUserRowById,
  getUserRoles,
  hashPassword,
  hasUserRole,
  isAdminSetupRequired,
  isPackageKeyVisible,
  isQuestionVisibleToStudent,
  isScheduleOpen,
  isStaffRole,
  isStudentTargetedByPackage,
  isUserStaff,
  normalizeUserRole,
  normalizeUserRoles,
  resetDatabaseToSeedPreservingAdmin,
  resolveUniqueUsername,
  revokeAuthToken,
  rowToApiUser,
  sanitizeQuestionForExam,
  syncAdminFullState,
  timingSafeEqualText,
  updateGlobalTokenConfig,
  verifyAuthToken,
  verifyPassword,
  type DbUserRow
} from './server/db.ts';
import {
  analyzeUploadedDocument,
  evaluateWithDecisionsApi,
  normalizeUpstreamError,
  semanticSearchAndMatch
} from './server/ai.ts';

interface AuthedRequest extends Request {
  authUser?: DbUserRow;
  authToken?: string;
}

ensureSeeded();
checkpointDatabase('TRUNCATE');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.set('trust proxy', true);
app.use(express.json({ limit: '50mb' }));

app.use('/api', (req, res, next) => {
  const origin = String(req.headers.origin || '');
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

function extractBearerToken(req: Request): string {
  const authHeader = String(req.headers.authorization || '');
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  return '';
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const user = verifyAuthToken(token);
  if (!user) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Sesi tidak valid atau telah berakhir. Silakan masuk ulang.' });
    return;
  }
  req.authUser = user;
  req.authToken = token;
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    if (!req.authUser || !hasUserRole(req.authUser, 'admin')) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Akses ditolak. Khusus Admin / Koordinator CBT.' });
      return;
    }
    next();
  });
}

function requireStaff(req: AuthedRequest, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    if (!req.authUser || !isUserStaff(req.authUser)) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Akses ditolak. Khusus Staf / Guru / Proktor / Admin CBT.' });
      return;
    }
    next();
  });
}

function requireTeacherOrAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    if (!req.authUser || (!hasUserRole(req.authUser, 'admin') && !hasUserRole(req.authUser, 'guru'))) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Akses ditolak. Khusus Guru atau Admin CBT.' });
      return;
    }
    next();
  });
}

// ============================================================================
// PUBLIC & AUTH ROUTES
// ============================================================================
app.get('/api/health', (_req, res) => {
  try {
    const row = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number } | undefined;
    res.json({
      ok: true,
      status: 'healthy',
      database: { connected: true, engine: 'sqlite', usersCount: Number(row?.cnt) || 0 },
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    res.status(503).json({
      ok: false,
      status: 'degraded',
      database: { connected: false, engine: 'sqlite' },
      message: err instanceof Error ? err.message : 'Database connection check failed'
    });
  }
});

app.get('/api/public/bootstrap', (_req, res) => {
  const settings = getSettings();
  const rows = getAllUserRows();
  const demoIds = new Set(['stu_1', 'stu_2', 'stu_3']);
  const demoStudents = rows
    .filter((r) => hasUserRole(r, 'student') && demoIds.has(r.id) && (r.status_siswa || 'Aktif').toLowerCase() === 'aktif')
    .map((r) => ({
      id: r.id,
      name: r.name,
      nis: r.nis,
      className: r.class_name,
      category: r.category,
      extraTimePct: Number(r.extra_time_pct) || 0
    }));

  res.json({
    settings: {
      schoolName: settings.schoolName,
      academicYear: settings.academicYear,
      schoolAddress: settings.schoolAddress,
      principalName: settings.principalName,
      principalNip: settings.principalNip,
      coordinatorName: settings.coordinatorName,
      siteTitle: settings.siteTitle,
      siteIcon: settings.siteIcon,
      faviconUrl: settings.faviconUrl,
      showDemoQuickAccess: settings.showDemoQuickAccess !== false
    },
    adminSetupRequired: isAdminSetupRequired(),
    demoStudents
  });
});

app.post('/api/auth/claim-admin', (req, res) => {
  if (!isAdminSetupRequired()) {
    res.status(409).json({
      error: 'ALREADY_CLAIMED',
      message: 'Sandi admin sudah dikonfigurasi. Gunakan form login seperti biasa.'
    });
    return;
  }
  const password = String(req.body?.password || '').trim();
  if (password.length < 3) {
    res.status(400).json({ error: 'INVALID_PASSWORD', message: 'Kata sandi admin minimal 3 karakter.' });
    return;
  }

  const adm = getUserRowById('adm_1');
  if (!adm) {
    res.status(404).json({ error: 'ADMIN_NOT_FOUND', message: 'Akun admin utama tidak ditemukan.' });
    return;
  }

  const pwHash = hashPassword(password);
  const result = db
    .prepare("UPDATE users SET password_hash = ? WHERE id = 'adm_1' AND (password_hash = '' OR password_hash IS NULL)")
    .run(pwHash);

  if (result.changes === 0) {
    res.status(409).json({
      error: 'ALREADY_CLAIMED',
      message: 'Sandi admin sudah diklaim sebelumnya.'
    });
    return;
  }

  bumpStateVersion();
  const freshAdm = getUserRowById('adm_1')!;
  const token = createAuthSession(freshAdm.id, freshAdm.role);
  res.json({ token, user: rowToApiUser(freshAdm) });
});

app.post('/api/auth/login', (req, res) => {
  const identifier = String(req.body?.identifier || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!identifier || !password) {
    res.status(400).json({
      error: 'MISSING_CREDENTIALS',
      message: 'Masukkan NIS / Username dan kata sandi terlebih dahulu.'
    });
    return;
  }

  const rows = getAllUserRows();
  const candidates = rows.filter((u) => {
    const uname = String(u.username || '').toLowerCase();
    const nis = String(u.nis || '').toLowerCase();
    const nisn = String(u.nisn || '').toLowerCase();
    const isStu = hasUserRole(u, 'student');
    return (
      uname === identifier ||
      (isStu && nis && nis !== '-' && nis === identifier) ||
      (isStu && nisn && nisn !== '-' && nisn === identifier)
    );
  });

  if (candidates.length === 0) {
    res.status(401).json({
      error: 'INVALID_CREDENTIALS',
      message: 'Identitas atau kata sandi tidak valid. Periksa NIS/Username dan NISN/Sandi Anda.'
    });
    return;
  }

  const envAdminPasscode = getEnvAdminPasscode();
  let matchedUser: DbUserRow | null = null;
  let setupNeeded = false;
  let inactiveStudent = false;

  for (const u of candidates) {
    const hasStaff = isUserStaff(u);
    if (u.id === 'adm_1') {
      if (envAdminPasscode.length > 0) {
        if (timingSafeEqualText(password, envAdminPasscode)) {
          matchedUser = u;
          break;
        }
      } else if (!u.password_hash) {
        setupNeeded = true;
      } else if (verifyPassword(password, u.password_hash)) {
        matchedUser = u;
        break;
      }
    } else if (hasStaff) {
      const statusLower = String(u.status_siswa || 'Aktif').trim().toLowerCase();
      if (statusLower !== 'aktif') {
        inactiveStudent = true;
        continue;
      }
      if (u.password_hash && verifyPassword(password, u.password_hash)) {
        matchedUser = u;
        break;
      }
    } else {
      const statusLower = String(u.status_siswa || 'Aktif').trim().toLowerCase();
      if (statusLower !== 'aktif') {
        inactiveStudent = true;
        continue;
      }
      const matchesStoredHash = u.password_hash ? verifyPassword(password, u.password_hash) : false;
      const matchesNisnDefault = Boolean(u.password_is_nisn) && Boolean(u.nisn) && timingSafeEqualText(password, u.nisn);
      if (matchesStoredHash || matchesNisnDefault) {
        matchedUser = u;
        break;
      }
    }
  }

  if (setupNeeded && !matchedUser) {
    res.status(403).json({
      error: 'ADMIN_SETUP_REQUIRED',
      message: 'Sandi admin belum diatur. Silakan atur sandi admin pertama kali.'
    });
    return;
  }

  if (inactiveStudent && !matchedUser) {
    res.status(403).json({
      error: 'ACCOUNT_INACTIVE',
      message: 'Akun berstatus Nonaktif atau belum aktif. Hubungi admin CBT.'
    });
    return;
  }

  if (!matchedUser) {
    res.status(401).json({
      error: 'INVALID_CREDENTIALS',
      message: 'Identitas atau kata sandi tidak valid. Untuk siswa gunakan User: NIS dan Sandi: NISN.'
    });
    return;
  }

  const token = createAuthSession(matchedUser.id, matchedUser.role);
  res.json({ token, user: rowToApiUser(matchedUser) });
});

app.post('/api/auth/demo-student', (req, res) => {
  const studentId = String(req.body?.studentId || '').trim();
  if (!['stu_1', 'stu_2', 'stu_3'].includes(studentId)) {
    res.status(403).json({ error: 'FORBIDDEN', message: 'Akun demo siswa tidak valid.' });
    return;
  }
  const stu = getUserRowById(studentId);
  if (!stu || !hasUserRole(stu, 'student')) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'Akun demo siswa tidak ditemukan.' });
    return;
  }
  if ((stu.status_siswa || 'Aktif').toLowerCase() !== 'aktif') {
    res.status(403).json({ error: 'ACCOUNT_INACTIVE', message: 'Akun siswa sedang nonaktif.' });
    return;
  }
  const token = createAuthSession(stu.id, stu.role);
  res.json({ token, user: rowToApiUser(stu) });
});

app.post('/api/auth/logout', (req: AuthedRequest, res) => {
  const token = extractBearerToken(req);
  if (token) revokeAuthToken(token);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: rowToApiUser(req.authUser!) });
});

// ============================================================================
// STUDENT PORTAL & EXAM ROUTES
// ============================================================================
app.get('/api/student/portal', requireAuth, (req: AuthedRequest, res) => {
  const authRow = req.authUser!;
  if (!hasUserRole(authRow, 'student')) {
    res.status(403).json({ error: 'FORBIDDEN', message: 'Endpoint khusus peserta ujian.' });
    return;
  }
  const currentVersion = getStateVersion();
  const sinceVersion = String(req.query?.sinceVersion || '').trim();
  if (sinceVersion && sinceVersion === currentVersion && req.query?.force !== '1') {
    res.json({ unchanged: true, version: currentVersion });
    return;
  }
  const me = rowToApiUser(authRow);
  const settings = getSettings();
  const allPackages = getAllPackages();
  const allQuestions = getAllQuestions();
  const mySessions = getAllSessions().filter((s) => s.studentId === me.id);
  const myResults = getAllResults().filter((r) => r.studentId === me.id);
  const broadcasts = getAllBroadcasts().filter(
    (b) => b.targetId === 'ALL' || b.targetId === me.id
  );

  const targetedPackages = allPackages
    .filter((pkg) => pkg.launched !== false && isStudentTargetedByPackage(pkg, me))
    .map((pkg) => {
      const qs = allQuestions.filter(
        (q) => q.packageId === pkg.id && isQuestionVisibleToStudent(q, me)
      );
      return {
        id: pkg.id,
        title: pkg.title,
        subject: pkg.subject || pkg.category || 'Umum',
        category: pkg.category,
        duration: pkg.duration,
        description: pkg.description,
        tokenMode: pkg.tokenMode || 'global',
        startTime: pkg.startTime || '00:00',
        endTime: pkg.endTime || '23:59',
        launched: pkg.launched !== false,
        showKey: pkg.showKey,
        targetMode: pkg.targetMode || 'MANUAL',
        targetClasses: Array.isArray(pkg.targetClasses) ? pkg.targetClasses : [],
        targetStudentIds:
          Array.isArray(pkg.targetStudentIds) && pkg.targetStudentIds.includes(me.id) ? [me.id] : [],
        questionCount: qs.length
      };
    });

  // Only include review questions with keys/explanations for already-submitted results where key visibility is enabled
  const reviewQuestionsByPackage: Record<string, any[]> = {};
  myResults.forEach((r) => {
    const pkg = allPackages.find((p) => p.id === r.packageId);
    if (pkg && isPackageKeyVisible(pkg, settings)) {
      reviewQuestionsByPackage[r.packageId] = allQuestions.filter(
        (q) => q.packageId === r.packageId && isQuestionVisibleToStudent(q, me)
      );
    }
  });

  res.json({
    version: currentVersion,
    me,
    settings: {
      schoolName: settings.schoolName,
      academicYear: settings.academicYear,
      schoolAddress: settings.schoolAddress,
      principalName: settings.principalName,
      principalNip: settings.principalNip,
      coordinatorName: settings.coordinatorName,
      kkm: settings.kkm,
      maxViolations: settings.maxViolations,
      showScoreToStudent: settings.showScoreToStudent,
      showKeyToStudent: settings.showKeyToStudent,
      siteTitle: settings.siteTitle,
      siteIcon: settings.siteIcon,
      faviconUrl: settings.faviconUrl,
      subjects: settings.subjects || []
    },
    packages: targetedPackages,
    sessions: mySessions,
    results: myResults,
    broadcasts,
    reviewQuestionsByPackage
  });
});

app.post('/api/student/exam/start', requireAuth, (req: AuthedRequest, res) => {
  const authRow = req.authUser!;
  if (!hasUserRole(authRow, 'student')) {
    res.status(403).json({ error: 'FORBIDDEN', message: 'Hanya siswa yang dapat memulai ujian.' });
    return;
  }
  const me = rowToApiUser(authRow);
  if ((me.statusSiswa || 'Aktif').toLowerCase() !== 'aktif') {
    res.status(403).json({ error: 'ACCOUNT_INACTIVE', message: 'Akun siswa tidak aktif.' });
    return;
  }

  const packageId = String(req.body?.packageId || '').trim();
  const inputToken = String(req.body?.token || '').trim().toUpperCase();
  const pkg = getAllPackages().find((p) => p.id === packageId);
  if (!pkg || pkg.launched === false || !isStudentTargetedByPackage(pkg, me)) {
    res.status(404).json({ error: 'PACKAGE_NOT_FOUND', message: 'Paket ujian tidak tersedia untuk akun Anda.' });
    return;
  }

  if (!isScheduleOpen(pkg)) {
    res.status(400).json({
      error: 'SCHEDULE_CLOSED',
      message: `Jadwal paket ini hanya aktif pada pukul ${pkg.startTime || '00:00'} – ${pkg.endTime || '23:59'}.`
    });
    return;
  }

  const settings = getSettings();
  const expectedToken = String(
    pkg.tokenMode === 'custom' ? pkg.customToken : settings.globalToken
  )
    .trim()
    .toUpperCase();
  if (inputToken !== expectedToken) {
    res.status(400).json({
      error: 'INVALID_TOKEN',
      message: 'Token ujian tidak cocok. Periksa kembali token dari pengawas.'
    });
    return;
  }

  const existingResult = getAllResults().find(
    (r) => r.studentId === me.id && r.packageId === pkg.id
  );
  if (existingResult) {
    res.status(409).json({
      error: 'ALREADY_SUBMITTED',
      message: 'Anda sudah mengumpulkan paket ujian ini.'
    });
    return;
  }

  const rawQuestions = getAllQuestions().filter(
    (q) => q.packageId === pkg.id && isQuestionVisibleToStudent(q, me)
  );
  if (rawQuestions.length === 0) {
    res.status(400).json({
      error: 'EMPTY_PACKAGE',
      message: 'Paket ujian belum memiliki butir soal yang aktif.'
    });
    return;
  }

  const sanitizedQuestions = rawQuestions.map(sanitizeQuestionForExam);
  const effectiveMinutes = Math.round(Number(pkg.duration || 40) * (1 + (Number(me.extraTimePct) || 0) / 100));

  const existingSess = getAllSessions().find(
    (s) => s.studentId === me.id && s.packageId === pkg.id
  );
  const sessId = existingSess ? existingSess.id : `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const nowIso = new Date().toISOString();
  const qIdList = sanitizedQuestions.map((q) => q.id);
  const existingAnswers = existingSess && existingSess.answers && typeof existingSess.answers === 'object' ? existingSess.answers : {};
  const existingDoubtful = existingSess && existingSess.doubtful && typeof existingSess.doubtful === 'object' ? existingSess.doubtful : {};
  const existingIdx = existingSess && typeof existingSess.currentIndex === 'number'
    ? Math.max(0, Math.min(sanitizedQuestions.length - 1, Math.floor(existingSess.currentIndex)))
    : 0;
  const sessionPayload = {
    id: sessId,
    studentId: me.id,
    packageId: pkg.id,
    status: existingSess && existingSess.status === 'Terkunci' ? 'Terkunci' : 'Sedang Ujian',
    answeredCount: existingSess ? existingSess.answeredCount || 0 : 0,
    totalQuestions: sanitizedQuestions.length,
    remainingSeconds:
      existingSess && typeof existingSess.remainingSeconds === 'number' && existingSess.remainingSeconds > 0
        ? existingSess.remainingSeconds
        : effectiveMinutes * 60,
    violations: existingSess ? Number(existingSess.violations) || 0 : 0,
    violationEpoch: existingSess ? Number(existingSess.violationEpoch) || 0 : 0,
    violationLogs: existingSess && Array.isArray(existingSess.violationLogs) ? existingSess.violationLogs : [],
    currentIndex: existingIdx,
    questionIds: Array.isArray(existingSess?.questionIds) && existingSess.questionIds.length > 0 ? existingSess.questionIds : qIdList,
    answers: existingAnswers,
    doubtful: existingDoubtful,
    lastSavedAt: existingSess?.lastSavedAt || nowIso,
    updatedAt: nowIso
  };

  db.prepare(
    `INSERT INTO sessions (id, student_id, package_id, data_json, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at`
  ).run(sessId, me.id, pkg.id, JSON.stringify(sessionPayload), sessionPayload.updatedAt);
  bumpStateVersion();

  res.json({
    session: sessionPayload,
    questions: sanitizedQuestions,
    effectiveMinutes
  });
});

app.get('/api/student/exam/resume/:packageId', requireAuth, (req: AuthedRequest, res) => {
  const authRow = req.authUser!;
  if (!hasUserRole(authRow, 'student')) {
    res.status(403).json({ error: 'FORBIDDEN', message: 'Hanya peserta ujian yang dapat melanjutkan sesi.' });
    return;
  }
  const me = rowToApiUser(authRow);
  const packageId = String(req.params.packageId || '').trim();
  const pkg = getAllPackages().find((p) => p.id === packageId);
  if (!pkg || pkg.launched === false || !isStudentTargetedByPackage(pkg, me)) {
    res.status(404).json({ error: 'PACKAGE_NOT_FOUND', message: 'Paket ujian tidak tersedia.' });
    return;
  }
  const existingResult = getAllResults().find(
    (r) => r.studentId === me.id && r.packageId === pkg.id
  );
  if (existingResult) {
    res.status(409).json({ error: 'ALREADY_SUBMITTED', message: 'Anda sudah mengumpulkan paket ujian ini.' });
    return;
  }
  const existingSess = getAllSessions().find(
    (s) => s.studentId === me.id && s.packageId === pkg.id
  );
  if (!existingSess || (existingSess.status !== 'Sedang Ujian' && existingSess.status !== 'Terkunci')) {
    res.status(404).json({ error: 'SESSION_NOT_ACTIVE', message: 'Tidak ada sesi ujian aktif untuk dilanjutkan.' });
    return;
  }
  const rawQuestions = getAllQuestions().filter(
    (q) => q.packageId === pkg.id && isQuestionVisibleToStudent(q, me)
  );
  if (rawQuestions.length === 0) {
    res.status(400).json({ error: 'EMPTY_PACKAGE', message: 'Paket ujian belum memiliki butir soal yang aktif.' });
    return;
  }
  const sanitizedQuestions = rawQuestions.map(sanitizeQuestionForExam);
  const effectiveMinutes = Math.round(Number(pkg.duration || 40) * (1 + (Number(me.extraTimePct) || 0) / 100));
  res.json({
    session: existingSess,
    questions: sanitizedQuestions,
    effectiveMinutes
  });
});

app.post('/api/student/exam/sync', requireAuth, (req: AuthedRequest, res) => {
  const authRow = req.authUser!;
  if (!hasUserRole(authRow, 'student')) {
    res.status(403).json({ error: 'FORBIDDEN', message: 'Akses ditolak.' });
    return;
  }
  const packageId = String(req.body?.packageId || '').trim();
  const existingSess = getAllSessions().find(
    (s) => s.studentId === authRow.id && s.packageId === packageId
  );
  const broadcasts = getAllBroadcasts().filter(
    (b) => b.targetId === 'ALL' || b.targetId === authRow.id
  );

  if (!existingSess) {
    res.json({ resetByAdmin: true, broadcasts });
    return;
  }

  const settings = getSettings();
  const maxV = Number(settings.maxViolations) || 3;

  if (existingSess.status === 'Selesai') {
    res.json({ session: existingSess, broadcasts });
    return;
  }

  const serverEpoch = Number(existingSess.violationEpoch) || 0;
  const clientEpoch = Number(req.body?.violationEpoch) || 0;
  const clientStaleEpoch = clientEpoch < serverEpoch;

  const incomingViolations = clientStaleEpoch
    ? Number(existingSess.violations) || 0
    : Math.max(Number(existingSess.violations) || 0, Number(req.body?.violations) || 0);

  const serverLogs = Array.isArray(existingSess.violationLogs) ? existingSess.violationLogs : [];
  const reqLogs = Array.isArray(req.body?.violationLogs) ? req.body.violationLogs : [];
  const nextViolationLogs = clientStaleEpoch
    ? serverLogs
    : (reqLogs.length >= serverLogs.length ? reqLogs : serverLogs);

  const shouldLock =
    existingSess.status === 'Terkunci' ||
    (!clientStaleEpoch && (Boolean(req.body?.lockRequested) || incomingViolations >= maxV));

  const nextStatus = shouldLock ? 'Terkunci' : 'Sedang Ujian';
  const nowIso = new Date().toISOString();
  const nextTotal =
    typeof req.body?.totalQuestions === 'number'
      ? Math.max(0, Math.floor(req.body.totalQuestions))
      : Number(existingSess.totalQuestions) || 0;
  const nextIdxRaw =
    typeof req.body?.currentIndex === 'number' && Number.isFinite(req.body.currentIndex)
      ? Math.floor(req.body.currentIndex)
      : Number(existingSess.currentIndex) || 0;
  const nextIdx = nextTotal > 0 ? Math.max(0, Math.min(nextTotal - 1, nextIdxRaw)) : Math.max(0, nextIdxRaw);

  const nextAnswers =
    req.body?.answers && typeof req.body.answers === 'object' && !Array.isArray(req.body.answers)
      ? req.body.answers
      : existingSess.answers || {};
  const nextDoubtful =
    req.body?.doubtful && typeof req.body.doubtful === 'object' && !Array.isArray(req.body.doubtful)
      ? req.body.doubtful
      : existingSess.doubtful || {};
  const nextQuestionIds = Array.isArray(req.body?.questionIds)
    ? req.body.questionIds.map((id: unknown) => String(id))
    : existingSess.questionIds || [];

  const updated = {
    ...existingSess,
    status: nextStatus,
    answeredCount:
      typeof req.body?.answeredCount === 'number'
        ? req.body.answeredCount
        : existingSess.answeredCount,
    totalQuestions: nextTotal,
    remainingSeconds:
      existingSess.status === 'Terkunci'
        ? existingSess.remainingSeconds
        : (typeof req.body?.remainingSeconds === 'number'
            ? Math.max(0, req.body.remainingSeconds)
            : existingSess.remainingSeconds),
    violations: incomingViolations,
    violationEpoch: serverEpoch,
    violationLogs: nextViolationLogs,
    currentIndex: nextIdx,
    questionIds: nextQuestionIds,
    answers: nextAnswers,
    doubtful: nextDoubtful,
    lastSavedAt: nowIso,
    updatedAt: nowIso
  };

  db.prepare('UPDATE sessions SET data_json = ?, updated_at = ? WHERE id = ?').run(
    JSON.stringify(updated),
    updated.updatedAt,
    existingSess.id
  );
  bumpStateVersion();

  res.json({ session: updated, broadcasts });
});

app.post('/api/student/exam/submit', requireAuth, (req: AuthedRequest, res) => {
  const authRow = req.authUser!;
  if (!hasUserRole(authRow, 'student')) {
    res.status(403).json({ error: 'FORBIDDEN', message: 'Akses ditolak.' });
    return;
  }
  const me = rowToApiUser(authRow);
  const packageId = String(req.body?.packageId || '').trim();
  const answers = req.body?.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
  const pkg = getAllPackages().find((p) => p.id === packageId);
  if (!pkg) {
    res.status(404).json({ error: 'PACKAGE_NOT_FOUND', message: 'Paket ujian tidak ditemukan.' });
    return;
  }

  const existingSess = getAllSessions().find(
    (s) => s.studentId === me.id && s.packageId === pkg.id
  );
  const autoSubmitted = Boolean(req.body?.autoSubmitted);
  const autoReason = String(req.body?.autoReason || '');

  if (existingSess && existingSess.status === 'Terkunci' && !autoSubmitted) {
    res.status(403).json({
      error: 'SESSION_LOCKED',
      message: 'Sesi ujian Anda sedang dikunci oleh Pengawas Ruang. Hubungi pengawas untuk membuka sesi.'
    });
    return;
  }

  const settings = getSettings();
  const qs = getAllQuestions().filter(
    (q) => q.packageId === pkg.id && isQuestionVisibleToStudent(q, me)
  );
  const { score, breakdown } = computeExamResult(qs, answers);

  const serverEpoch = Number(existingSess?.violationEpoch) || 0;
  const clientEpoch = Number(req.body?.violationEpoch) || 0;
  const sameEpoch = clientEpoch >= serverEpoch;
  const violations = sameEpoch
    ? Math.max(Number(existingSess?.violations) || 0, Number(req.body?.violations) || 0)
    : Number(existingSess?.violations) || 0;
  const serverLogs = Array.isArray(existingSess?.violationLogs) ? existingSess!.violationLogs : [];
  const reqLogs = Array.isArray(req.body?.violationLogs) ? req.body.violationLogs : [];
  const violationLogs = sameEpoch && reqLogs.length >= serverLogs.length ? reqLogs : serverLogs;
  const submittedAt = new Date().toISOString();

  const existingResult = getAllResults().find(
    (r) => r.studentId === me.id && r.packageId === pkg.id
  );
  const resId = existingResult
    ? existingResult.id
    : `res_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  const resultRecord = {
    id: resId,
    studentId: me.id,
    packageId: pkg.id,
    packageTitle: pkg.title,
    packageSubject: pkg.subject || pkg.category || '',
    answers,
    score,
    breakdown,
    violations,
    violationLogs,
    autoSubmitted,
    autoReason,
    submittedAt
  };

  db.prepare(
    `INSERT INTO results (id, student_id, package_id, data_json, submitted_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json, submitted_at = excluded.submitted_at`
  ).run(resId, me.id, pkg.id, JSON.stringify(resultRecord), submittedAt);

  const sessId = existingSess
    ? existingSess.id
    : `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const sessPayload = {
    id: sessId,
    studentId: me.id,
    packageId: pkg.id,
    status: 'Selesai',
    answeredCount: breakdown.filter((b: any) => b.answered).length,
    totalQuestions: qs.length,
    remainingSeconds: Math.max(0, Number(req.body?.remainingSeconds) || 0),
    violations,
    violationEpoch: serverEpoch,
    violationLogs,
    currentIndex: existingSess ? Number(existingSess.currentIndex) || 0 : 0,
    questionIds: qs.map((q) => q.id),
    answers,
    doubtful:
      req.body?.doubtful && typeof req.body.doubtful === 'object'
        ? req.body.doubtful
        : existingSess?.doubtful || {},
    lastSavedAt: submittedAt,
    updatedAt: submittedAt
  };

  db.prepare(
    `INSERT INTO sessions (id, student_id, package_id, data_json, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at`
  ).run(sessId, me.id, pkg.id, JSON.stringify(sessPayload), submittedAt);
  bumpStateVersion();

  const showKey = isPackageKeyVisible(pkg, settings);
  res.json({
    result: resultRecord,
    session: sessPayload,
    showKey,
    showScore: Boolean(settings.showScoreToStudent),
    reviewQuestions: showKey ? qs : []
  });
});

// ============================================================================
// STAFF / ADMIN PROTECTED ROUTES
// ============================================================================
app.get('/api/admin/state', requireStaff, (req, res) => {
  const currentVersion = getStateVersion();
  const sinceVersion = String(req.query?.sinceVersion || '').trim();
  if (sinceVersion && sinceVersion === currentVersion && req.query?.force !== '1') {
    res.json({ unchanged: true, version: currentVersion });
    return;
  }
  res.json(getFullAdminState());
});

app.put('/api/admin/state', requireStaff, (req: AuthedRequest, res) => {
  try {
    syncAdminFullState(req.body || {}, {
      id: req.authUser!.id,
      roles: getUserRoles(req.authUser!)
    });
    checkpointDatabase('PASSIVE');
    res.json({ ok: true, state: getFullAdminState() });
  } catch (err: any) {
    console.error('Admin sync error:', err);
    res.status(500).json({ error: 'SYNC_FAILED', message: err?.message || 'Gagal menyimpan data ke server.' });
  }
});

app.post('/api/admin/sessions/toggle-lock', requireStaff, (req, res) => {
  const studentId = String(req.body?.studentId || '').trim();
  const packageId = String(req.body?.packageId || '').trim();
  if (!studentId || !packageId) {
    res.status(400).json({ error: 'INVALID_PARAMS', message: 'Parameter peserta dan paket wajib diisi.' });
    return;
  }
  const existingSess = getAllSessions().find(
    (s) => s.studentId === studentId && s.packageId === packageId
  );
  const nowIso = new Date().toISOString();
  const nowTime = new Date().toLocaleTimeString('id-ID');

  if (!existingSess) {
    const stuRow = getUserRowById(studentId);
    const pkg = getAllPackages().find((p) => p.id === packageId);
    const stu = stuRow ? rowToApiUser(stuRow) : null;
    const qs = stu
      ? getAllQuestions().filter((q) => q.packageId === packageId && isQuestionVisibleToStudent(q, stu))
      : getAllQuestions().filter((q) => q.packageId === packageId);
    const effMin = Math.round(Number(pkg?.duration || 40) * (1 + (Number(stu?.extraTimePct) || 0) / 100));
    const sessId = `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const payload = {
      id: sessId,
      studentId,
      packageId,
      status: 'Terkunci',
      answeredCount: 0,
      totalQuestions: qs.length,
      remainingSeconds: effMin * 60,
      violations: 0,
      violationEpoch: 0,
      violationLogs: [{ time: nowTime, reason: 'Sesi dikunci langsung oleh Pengawas Ruang' }],
      currentIndex: 0,
      questionIds: qs.map((q) => q.id),
      answers: {},
      doubtful: {},
      lastSavedAt: nowIso,
      updatedAt: nowIso
    };
    db.prepare(
      'INSERT INTO sessions (id, student_id, package_id, data_json, updated_at) VALUES (?, ?, ?, ?, ?)'
    ).run(sessId, studentId, packageId, JSON.stringify(payload), nowIso);
    bumpStateVersion();
    res.json({ ok: true, session: payload });
    return;
  }

  if (existingSess.status === 'Selesai') {
    res.status(409).json({ error: 'ALREADY_FINISHED', message: 'Peserta sudah menyelesaikan ujian.' });
    return;
  }

  const unlocking = existingSess.status === 'Terkunci';
  const prevLogs = Array.isArray(existingSess.violationLogs) ? existingSess.violationLogs : [];
  const nextEpoch = unlocking
    ? (Number(existingSess.violationEpoch) || 0) + 1
    : Number(existingSess.violationEpoch) || 0;

  const updated = {
    ...existingSess,
    status: unlocking ? 'Sedang Ujian' : 'Terkunci',
    violations: unlocking ? 0 : Number(existingSess.violations) || 0,
    violationEpoch: nextEpoch,
    violationLogs: [
      ...prevLogs,
      {
        time: nowTime,
        reason: unlocking
          ? 'Kunci sesi dibuka oleh Pengawas Ruang (penghitung pelanggaran direset)'
          : 'Sesi dikunci oleh Pengawas Ruang'
      }
    ],
    updatedAt: nowIso
  };

  db.prepare('UPDATE sessions SET data_json = ?, updated_at = ? WHERE id = ?').run(
    JSON.stringify(updated),
    nowIso,
    existingSess.id
  );
  bumpStateVersion();
  res.json({ ok: true, session: updated });
});

app.post('/api/admin/sessions/reset', requireStaff, (req, res) => {
  const studentId = String(req.body?.studentId || '').trim();
  const packageId = String(req.body?.packageId || '').trim();
  if (!studentId || !packageId) {
    res.status(400).json({ error: 'INVALID_PARAMS', message: 'Parameter peserta dan paket wajib diisi.' });
    return;
  }
  db.prepare('DELETE FROM sessions WHERE student_id = ? AND package_id = ?').run(studentId, packageId);
  db.prepare('DELETE FROM results WHERE student_id = ? AND package_id = ?').run(studentId, packageId);
  bumpStateVersion();
  res.json({ ok: true });
});

app.post('/api/admin/broadcasts', requireStaff, (req, res) => {
  const message = String(req.body?.message || '').trim();
  const targetId = String(req.body?.targetId || 'ALL').trim() || 'ALL';
  if (!message) {
    res.status(400).json({ error: 'INVALID_BROADCAST', message: 'Isi pesan broadcast tidak boleh kosong.' });
    return;
  }
  const broadcast = createBroadcastRecord({
    id: req.body?.id ? String(req.body.id) : undefined,
    targetId,
    message,
    createdAt: req.body?.createdAt ? String(req.body.createdAt) : undefined
  });
  res.json({ ok: true, broadcast, broadcasts: getAllBroadcasts(), version: getStateVersion() });
});

app.post('/api/admin/token', requireStaff, (req, res) => {
  const globalToken = String(req.body?.globalToken || '').trim().toUpperCase();
  const syncAllPackages = Boolean(req.body?.syncAllPackages);
  if (!globalToken && !syncAllPackages) {
    res.status(400).json({ error: 'INVALID_TOKEN', message: 'Token tidak boleh kosong.' });
    return;
  }
  const updated = updateGlobalTokenConfig({ globalToken, syncAllPackages });
  res.json({ ok: true, ...updated, version: getStateVersion() });
});

app.post('/api/admin/users/:id/password', requireAdmin, (req: AuthedRequest, res) => {
  const userId = String(req.params.id || '').trim();
  const newPw = String(req.body?.password || '').trim();
  if (!newPw) {
    res.status(400).json({ error: 'INVALID_PASSWORD', message: 'Kata sandi baru tidak boleh kosong.' });
    return;
  }
  const user = getUserRowById(userId);
  if (!user) {
    res.status(404).json({ error: 'USER_NOT_FOUND', message: 'Akun tidak ditemukan.' });
    return;
  }
  const isPureStudent = hasUserRole(user, 'student') && !isUserStaff(user);
  const pwHash = hashPassword(newPw);
  const isNisn = isPureStudent && user.nisn && newPw === user.nisn ? 1 : 0;
  const pinDisp = isPureStudent ? newPw : '';
  db.prepare(
    'UPDATE users SET password_hash = ?, password_is_nisn = ?, pin_display = ? WHERE id = ?'
  ).run(pwHash, isNisn, pinDisp, userId);

  if (req.authUser && userId !== req.authUser.id) {
    db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').run(userId);
  }
  bumpStateVersion();

  const updated = getUserRowById(userId)!;
  res.json({ ok: true, user: rowToApiUser(updated) });
});

app.post('/api/admin/students/activate-nis-nisn', requireTeacherOrAdmin, (req, res) => {
  const studentIds = Array.isArray(req.body?.studentIds)
    ? req.body.studentIds.map((x: unknown) => String(x))
    : undefined;
  const result = activateStudentsToNisNisn(studentIds);
  res.json({ ok: true, ...result });
});

app.post('/api/admin/import-local-backup', requireAdmin, (req, res) => {
  const local = req.body?.localState;
  if (!local || typeof local !== 'object') {
    res.status(400).json({ error: 'INVALID_BACKUP', message: 'Data cadangan lokal tidak valid.' });
    return;
  }

  let mergedStudents = 0;
  let mergedPackages = 0;
  let mergedQuestions = 0;

  db.exec('BEGIN IMMEDIATE;');
  try {
    if (local.settings && typeof local.settings === 'object') {
      const currentSettings = getSettings();
      db.prepare(
        'INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json'
      ).run('app', JSON.stringify({ ...local.settings, ...currentSettings }));
    }

    if (Array.isArray(local.users)) {
      const existingRows = getAllUserRows();
      const byId = new Map(existingRows.map((r) => [r.id, r]));
      const byNis = new Map(
        existingRows.filter((r) => hasUserRole(r, 'student') && r.nis).map((r) => [r.nis, r])
      );
      const insUser = db.prepare(`
        INSERT INTO users (
          id, role, roles_json, username, password_hash, password_is_nisn, pin_display,
          name, nis, nisn, class_name, no_absen, tempat_lahir, tanggal_lahir,
          email, foto, alamat, no_hp, jenis_kelamin, status_siswa, wali_kelas,
          guru_bk, tahun_ajaran, category, extra_time_pct, assigned_packages_json, sort_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO NOTHING
      `);

      local.users.forEach((u: any, idx: number) => {
        if (!u || !hasUserRole(u, 'student')) return;
        const nis = String(u.nis || '').trim();
        const nisn = String(u.nisn || '').trim() || nis;
        if (!nis && !u.name) return;
        const match = byId.get(String(u.id)) || (nis ? byNis.get(nis) : undefined);
        if (match) return;
        const targetId = String(u.id || `stu_${Date.now().toString(36)}_${idx}`);
        const username = resolveUniqueUsername(nis || targetId, targetId);
        const pwPlain = nisn || nis || '123456';
        const roles = normalizeUserRoles(u.roles !== undefined ? u.roles : u.role, 'student');
        insUser.run(
          targetId,
          roles[0],
          JSON.stringify(roles),
          username,
          hashPassword(pwPlain),
          1,
          pwPlain,
          String(u.name || ''),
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
          String(u.statusSiswa || 'Aktif'),
          String(u.waliKelas || ''),
          String(u.guruBk || ''),
          String(u.tahunAjaran || '2026/2027'),
          String(u.category || 'Saintek'),
          Number(u.extraTimePct) || 0,
          JSON.stringify(Array.isArray(u.assignedPackages) ? u.assignedPackages : ['pkg_akm']),
          100 + idx
        );
        mergedStudents += 1;
      });
    }

    if (Array.isArray(local.packages)) {
      const insPkg = db.prepare(
        'INSERT INTO packages (id, data_json, sort_order) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING'
      );
      local.packages.forEach((p: any, idx: number) => {
        if (!p || !p.id) return;
        const info = insPkg.run(String(p.id), JSON.stringify(p), idx);
        if (info.changes > 0) mergedPackages += 1;
      });
    }

    if (Array.isArray(local.questions)) {
      const insQ = db.prepare(
        'INSERT INTO questions (id, package_id, data_json, sort_order) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING'
      );
      local.questions.forEach((q: any, idx: number) => {
        if (!q || !q.id) return;
        const info = insQ.run(String(q.id), String(q.packageId || ''), JSON.stringify(q), idx);
        if (info.changes > 0) mergedQuestions += 1;
      });
    }

    if (Array.isArray(local.results)) {
      const insR = db.prepare(
        'INSERT INTO results (id, student_id, package_id, data_json, submitted_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING'
      );
      local.results.forEach((r: any) => {
        if (!r || !r.id) return;
        insR.run(
          String(r.id),
          String(r.studentId || ''),
          String(r.packageId || ''),
          JSON.stringify(r),
          String(r.submittedAt || new Date().toISOString())
        );
      });
    }

    if (Array.isArray(local.broadcasts)) {
      const insB = db.prepare(
        'INSERT INTO broadcasts (id, data_json, created_at) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING'
      );
      local.broadcasts.forEach((b: any) => {
        if (!b || !b.id) return;
        insB.run(
          String(b.id),
          JSON.stringify(b),
          String(b.createdAt || new Date().toISOString())
        );
      });
    }

    db.exec('COMMIT;');
    bumpStateVersion();
    checkpointDatabase('TRUNCATE');
  } catch (err: any) {
    db.exec('ROLLBACK;');
    console.error('Migration error:', err);
    res.status(500).json({ error: 'MIGRATION_FAILED', message: err?.message || 'Gagal migrasi data lokal ke server.' });
    return;
  }

  res.json({
    ok: true,
    mergedStudents,
    mergedPackages,
    mergedQuestions,
    state: getFullAdminState()
  });
});

app.post('/api/admin/reset-demo', requireAdmin, (_req, res) => {
  resetDatabaseToSeedPreservingAdmin();
  res.json({ ok: true, state: getFullAdminState() });
});

// ============================================================================
// SERVER-SIDE GEMINI AI ROUTES (Docs Analysis, Decisions API, Semantic Match)
// ============================================================================
app.post('/api/ai/analyze-doc', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const result = await analyzeUploadedDocument({
      fileName: String(req.body?.fileName || 'dokumen'),
      mimeType: String(req.body?.mimeType || ''),
      dataBase64: String(req.body?.dataBase64 || ''),
      question: req.body?.question ? String(req.body.question) : undefined,
      extractQuestionCount:
        isUserStaff(req.authUser) ? Number(req.body?.extractQuestionCount || 0) : 0
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    const norm = normalizeUpstreamError(err);
    if (norm.status >= 500) console.error('AI analyze-doc error:', err);
    res.status(norm.status).json({ error: norm.error, message: norm.message });
  }
});

app.post('/api/ai/decide', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const mode = req.body?.mode || 'question_audit';
    if (mode === 'custom' && !isUserStaff(req.authUser)) {
      res.status(403).json({ error: 'FORBIDDEN', message: 'Mode evaluasi kustom khusus untuk Guru/Admin.' });
      return;
    }
    const result = await evaluateWithDecisionsApi({
      mode,
      stimulus: req.body?.stimulus,
      prompt: req.body?.prompt,
      questionType: req.body?.questionType,
      explanation: req.body?.explanation,
      studentAnswer: req.body?.studentAnswer,
      rubricLevels: req.body?.rubricLevels,
      inputText: req.body?.inputText,
      imageBase64: req.body?.imageBase64,
      imageMimeType: req.body?.imageMimeType,
      customQuestions: req.body?.customQuestions
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    const norm = normalizeUpstreamError(err);
    if (norm.status >= 500) console.error('AI decide error:', err);
    res.status(norm.status).json({ error: norm.error, message: norm.message });
  }
});

app.post('/api/ai/semantic-match', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const result = await semanticSearchAndMatch({
      queryText: req.body?.queryText,
      queryMedia: req.body?.queryMedia,
      candidates: Array.isArray(req.body?.candidates) ? req.body.candidates : [],
      topK: req.body?.topK
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    const norm = normalizeUpstreamError(err);
    if (norm.status >= 500) console.error('AI semantic-match error:', err);
    res.status(norm.status).json({ error: norm.error, message: norm.message });
  }
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'NOT_FOUND', message: 'Endpoint API tidak ditemukan.' });
});

// ============================================================================
// VITE DEV MIDDLEWARE / PRODUCTION STATIC SERVING
// ============================================================================
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtmlPath = path.resolve(distDir, 'index.html');
      if (fs.existsSync(indexHtmlPath)) {
        res.sendFile(indexHtmlPath);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`CBT Adaptif Fullstack Server running at http://0.0.0.0:${PORT}`);
  });

  const walInterval = setInterval(() => {
    checkpointDatabase('PASSIVE');
  }, 60_000);
  walInterval.unref();

  let shuttingDown = false;
  const gracefulShutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(walInterval);
    console.log(`Received ${signal}, flushing SQLite WAL & closing server...`);
    server.close(() => {
      closeDatabaseGracefully();
      process.exit(0);
    });
    setTimeout(() => {
      closeDatabaseGracefully();
      process.exit(0);
    }, 3000).unref();
  };

  process.once('SIGINT', () => gracefulShutdown('SIGINT'));
  process.once('SIGTERM', () => gracefulShutdown('SIGTERM'));
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  closeDatabaseGracefully();
  process.exit(1);
});
