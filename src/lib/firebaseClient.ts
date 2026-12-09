import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type QueryConstraint,
  type QueryDocumentSnapshot,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

const BOOTSTRAPPED_ADMIN_EMAIL = 'irwanquiz10@gmail.com';
const DEFAULT_WORKSPACE_ID = 'default_school';
const ALLOWED_ROLES = new Set(['admin', 'guru', 'proktor', 'pengawas', 'student']);
const ALLOWED_Q_TYPES = new Set(['PG_SINGLE', 'PG_COMPLEX', 'TRUE_FALSE', 'MATCHING', 'ANALYTICAL']);

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    return true;
  }
}

void testConnection();

function sanitizeId(raw: string, fallback: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  return cleaned || fallback;
}

function clampStr(val: unknown, maxLen: number): string {
  return String(val ?? '').slice(0, maxLen);
}

function clampNonEmptyStr(val: unknown, fallback: string, maxLen: number): string {
  const s = String(val ?? '').trim().slice(0, maxLen);
  return s || fallback;
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function toMillis(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  const maybeTs = ts as Partial<Timestamp>;
  if (typeof maybeTs.toMillis === 'function') {
    return maybeTs.toMillis();
  }
  if (typeof (ts as { seconds?: number }).seconds === 'number') {
    return (ts as { seconds: number }).seconds * 1000;
  }
  return 0;
}

export interface CloudDocAnalysisRecord {
  id: string;
  ownerUid: string;
  fileName: string;
  mimeType: string;
  summary: string;
  keyPoints: string[];
  updatedAt?: string;
}

export interface CloudExamResultRecord {
  id: string;
  studentUid: string;
  studentName: string;
  packageId: string;
  packageTitle: string;
  score: number;
  violations: number;
  status: 'completed';
}

export interface CloudWorkspacePullResult {
  hasWorkspace: boolean;
  workspaceUpdatedAtMs: number;
  syncVersion: string;
  settings: Record<string, any> | null;
  packages: Array<Record<string, any>>;
  questions: Array<Record<string, any>>;
  users: Array<Record<string, any>>;
}

export interface CloudSnapshotState {
  authReady: boolean;
  databaseId: string;
  projectId: string;
  cloudReachable: boolean;
  syncing: boolean;
  lastSyncedAt: string;
  user: {
    uid: string;
    email: string;
    displayName: string;
    photoURL: string;
    isAdmin: boolean;
  } | null;
  workspace: Record<string, unknown> | null;
  workspaceUpdatedAtMs: number;
  syncVersion: string;
  lastPushedSyncVersion: string;
  memberCount: number;
  questionCount: number;
  packages: Array<Record<string, unknown>>;
  questions: Array<Record<string, unknown>>;
  docAnalyses: CloudDocAnalysisRecord[];
  examResults: CloudExamResultRecord[];
  lastError: string | null;
}

type ListenerFn = (snapshot: CloudSnapshotState) => void;

class CbtFirebaseCloudService {
  private authReady = false;
  private cloudReachable = true;
  private syncing = false;
  private lastSyncedAt = '';
  private currentUser: User | null = null;
  private isAdmin = false;
  private workspace: Record<string, unknown> | null = null;
  private workspaceUpdatedAtMs = 0;
  private syncVersion = '';
  private lastPushedSyncVersion = '';
  private memberCount = 0;
  private questionCount = 0;
  private packages: Array<Record<string, unknown>> = [];
  private questions: Array<Record<string, unknown>> = [];
  private docAnalyses: CloudDocAnalysisRecord[] = [];
  private examResults: CloudExamResultRecord[] = [];
  private lastError: string | null = null;
  private unsubscribers: Unsubscribe[] = [];
  private listeners = new Set<ListenerFn>();
  private initialized = false;
  private ensureUserPromiseByUid = new Map<string, Promise<void>>();
  private remoteIdsLoaded = false;
  private remoteWorkspaceExists = false;
  private existingPkgIds = new Set<string>();
  private existingQuestionIds = new Set<string>();
  private existingMemberIds = new Set<string>();
  private lastSyncedWsJson = '';
  private lastSyncedPkgJson = new Map<string, string>();
  private lastSyncedQuestionJson = new Map<string, string>();
  private lastSyncedMemberJson = new Map<string, string>();
  private cloudOpQueue: Promise<unknown> = Promise.resolve();

  private enqueueCloudOp<T>(task: () => Promise<T>): Promise<T> {
    const run = this.cloudOpQueue.then(task, task);
    this.cloudOpQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private async fetchPaginatedDocs(
    colPath: string,
    ownerUid: string,
    isBootstrap: boolean,
    pageSize = 500,
    maxPages = 20
  ): Promise<QueryDocumentSnapshot[]> {
    const colRef = collection(db, colPath);
    const allDocs: QueryDocumentSnapshot[] = [];
    let lastDoc: QueryDocumentSnapshot | null = null;

    for (let page = 0; page < maxPages; page += 1) {
      const constraints: QueryConstraint[] = isBootstrap
        ? [orderBy(documentId())]
        : [where('ownerUid', '==', ownerUid)];
      if (lastDoc) {
        constraints.push(startAfter(lastDoc));
      }
      constraints.push(limit(pageSize));
      const snap = await getDocs(query(colRef, ...constraints));
      if (snap.empty) break;
      allDocs.push(...snap.docs);
      if (snap.docs.length < pageSize) break;
      lastDoc = snap.docs[snap.docs.length - 1];
    }

    return allDocs;
  }

  init(): void {
    if (this.initialized) return;
    this.initialized = true;

    testConnection().then((ok) => {
      this.cloudReachable = ok;
      this.notify();
    });

    onAuthStateChanged(auth, async (user) => {
      this.clearDataSubscriptions();
      this.currentUser = user;
      this.isAdmin = false;
      this.lastError = null;

      if (user && user.emailVerified) {
        try {
          await this.ensureUserDocs(user);
          this.isAdmin = await this.checkAdminPrivilege(user);
          this.cloudReachable = true;
          this.attachDataSubscriptions(user, this.isAdmin);
        } catch (err) {
          this.lastError = err instanceof Error ? err.message : String(err);
        }
      } else {
        this.workspace = null;
        this.workspaceUpdatedAtMs = 0;
        this.syncVersion = '';
        this.lastPushedSyncVersion = '';
        this.memberCount = 0;
        this.questionCount = 0;
        this.packages = [];
        this.questions = [];
        this.docAnalyses = [];
        this.examResults = [];
      }

      this.authReady = true;
      this.notify();
    });
  }

  subscribe(fn: ListenerFn): () => void {
    this.listeners.add(fn);
    fn(this.getSnapshot());
    return () => {
      this.listeners.delete(fn);
    };
  }

  getSnapshot(): CloudSnapshotState {
    return {
      authReady: this.authReady,
      databaseId: firebaseConfig.firestoreDatabaseId,
      projectId: firebaseConfig.projectId,
      cloudReachable: this.cloudReachable,
      syncing: this.syncing,
      lastSyncedAt: this.lastSyncedAt,
      user: this.currentUser
        ? {
            uid: this.currentUser.uid,
            email: this.currentUser.email || '',
            displayName: this.currentUser.displayName || this.currentUser.email || 'Pengguna Google',
            photoURL: this.currentUser.photoURL || '',
            isAdmin: this.isAdmin,
          }
        : null,
      workspace: this.workspace,
      workspaceUpdatedAtMs: this.workspaceUpdatedAtMs,
      syncVersion: this.syncVersion,
      lastPushedSyncVersion: this.lastPushedSyncVersion,
      memberCount: this.memberCount,
      questionCount: this.questionCount || this.questions.length,
      packages: this.packages,
      questions: this.questions,
      docAnalyses: this.docAnalyses,
      examResults: this.examResults,
      lastError: this.lastError,
    };
  }

  private notify(): void {
    const snap = this.getSnapshot();
    this.listeners.forEach((fn) => {
      try {
        fn(snap);
      } catch (e) {
        console.error('Cloud listener error:', e);
      }
    });
    window.dispatchEvent(new CustomEvent('cbt-cloud-update', { detail: snap }));
  }

  private clearDataSubscriptions(): void {
    this.unsubscribers.forEach((u) => {
      try {
        u();
      } catch {
        // ignore unsubscribe cleanup
      }
    });
    this.unsubscribers = [];
    this.remoteIdsLoaded = false;
    this.remoteWorkspaceExists = false;
    this.existingPkgIds.clear();
    this.existingQuestionIds.clear();
    this.existingMemberIds.clear();
    this.lastSyncedWsJson = '';
    this.lastSyncedPkgJson.clear();
    this.lastSyncedQuestionJson.clear();
    this.lastSyncedMemberJson.clear();
    this.lastPushedSyncVersion = '';
  }

  private async ensureUserDocs(user: User): Promise<void> {
    const existingPromise = this.ensureUserPromiseByUid.get(user.uid);
    if (existingPromise) {
      return existingPromise;
    }
    const runPromise = this.performEnsureUserDocs(user).finally(() => {
      this.ensureUserPromiseByUid.delete(user.uid);
    });
    this.ensureUserPromiseByUid.set(user.uid, runPromise);
    return runPromise;
  }

  private async performEnsureUserDocs(user: User): Promise<void> {
    const uid = sanitizeId(user.uid, user.uid);
    const isBootstrap = (user.email || '').toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL;
    const profilePath = `users/${uid}`;
    const profileRef = doc(db, 'users', uid);

    try {
      const existing = await getDoc(profileRef);
      const displayName = clampNonEmptyStr(user.displayName || user.email, 'Pengguna CBT', 160);
      if (!existing.exists()) {
        await setDoc(profileRef, {
          uid,
          displayName,
          role: isBootstrap ? 'admin' : 'student',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const existingData = existing.data() || {};
        const nextRole = isBootstrap
          ? 'admin'
          : existingData.role === 'admin'
            ? 'admin'
            : 'student';
        const allowedKeys = new Set(['uid', 'displayName', 'role', 'className', 'nis', 'createdAt', 'updatedAt']);
        const hasUnexpectedKeys = Object.keys(existingData).some((k) => !allowedKeys.has(k));
        if (hasUnexpectedKeys || !existingData.createdAt || !existingData.uid) {
          const cleanPayload: Record<string, unknown> = {
            uid,
            displayName,
            role: nextRole,
            createdAt: existingData.createdAt || serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (typeof existingData.className === 'string') {
            cleanPayload.className = clampStr(existingData.className, 80);
          }
          if (typeof existingData.nis === 'string') {
            cleanPayload.nis = clampStr(existingData.nis, 40);
          }
          await setDoc(profileRef, cleanPayload);
        } else {
          const updatePayload: Record<string, unknown> = {
            displayName,
            updatedAt: serverTimestamp(),
          };
          if (isBootstrap && existingData.role !== 'admin') {
            updatePayload.role = 'admin';
          }
          await updateDoc(profileRef, updatePayload);
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, profilePath);
    }

    const privatePath = `users/${uid}/private/info`;
    const privateRef = doc(db, 'users', uid, 'private', 'info');
    try {
      const existingPriv = await getDoc(privateRef);
      const email = clampStr(user.email || '', 160);
      if (!existingPriv.exists()) {
        await setDoc(privateRef, {
          uid,
          email,
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(privateRef, {
          email,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, privatePath);
    }

    if (isBootstrap) {
      const adminPath = `admins/${uid}`;
      const adminRef = doc(db, 'admins', uid);
      try {
        const existingAdm = await getDoc(adminRef);
        if (!existingAdm.exists()) {
          await setDoc(adminRef, {
            uid,
            email: clampNonEmptyStr(user.email, BOOTSTRAPPED_ADMIN_EMAIL, 160),
            createdAt: serverTimestamp(),
          });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, adminPath);
      }
    }
  }

  private async checkAdminPrivilege(user: User): Promise<boolean> {
    if ((user.email || '').toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL && user.emailVerified) {
      return true;
    }
    const adminPath = `admins/${user.uid}`;
    try {
      const snap = await getDoc(doc(db, 'admins', user.uid));
      return snap.exists();
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, adminPath);
    }
  }

  private attachDataSubscriptions(user: User, isAdmin: boolean): void {
    const isBootstrap = (user.email || '').toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL;

    // 1. Doc analyses synced across devices
    const docAnalysesPath = 'docAnalyses';
    const docAnalysesQ = isBootstrap
      ? query(collection(db, docAnalysesPath), limit(100))
      : query(collection(db, docAnalysesPath), where('ownerUid', '==', user.uid), limit(100));
    this.unsubscribers.push(
      onSnapshot(
        docAnalysesQ,
        (snapshot) => {
          this.docAnalyses = snapshot.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              ownerUid: String(data.ownerUid || ''),
              fileName: String(data.fileName || ''),
              mimeType: String(data.mimeType || ''),
              summary: String(data.summary || ''),
              keyPoints: Array.isArray(data.keyPoints) ? data.keyPoints.map(String) : [],
            };
          });
          this.notify();
        },
        (error) => {
          this.lastError = error.message;
          handleFirestoreError(error, OperationType.LIST, docAnalysesPath);
        }
      )
    );

    // 2. Exam results synced across devices
    const resultsPath = 'examResults';
    const resultsQ = isBootstrap
      ? query(collection(db, resultsPath), limit(300))
      : query(collection(db, resultsPath), where('studentUid', '==', user.uid), limit(100));
    this.unsubscribers.push(
      onSnapshot(
        resultsQ,
        (snapshot) => {
          this.examResults = snapshot.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              studentUid: String(data.studentUid || ''),
              studentName: String(data.studentName || ''),
              packageId: String(data.packageId || ''),
              packageTitle: String(data.packageTitle || ''),
              score: Number(data.score) || 0,
              violations: Number(data.violations) || 0,
              status: 'completed',
            };
          });
          this.notify();
        },
        (error) => {
          this.lastError = error.message;
          handleFirestoreError(error, OperationType.LIST, resultsPath);
        }
      )
    );

    // 3. Lightweight Workspace & Packages listeners for Admin (questions & members are fetched via bounded getDocs in pullWorkspaceSnapshot to conserve quota)
    if (isBootstrap || isAdmin) {
      const wsPath = `cbtWorkspaces/${DEFAULT_WORKSPACE_ID}`;
      const wsQ = isBootstrap
        ? query(collection(db, 'cbtWorkspaces'), limit(5))
        : query(collection(db, 'cbtWorkspaces'), where('ownerUid', '==', user.uid), limit(5));
      this.unsubscribers.push(
        onSnapshot(
          wsQ,
          (snapshot) => {
            const target = snapshot.docs.find((d) => d.id === DEFAULT_WORKSPACE_ID) || snapshot.docs[0];
            if (target) {
              const data = target.data();
              this.remoteWorkspaceExists = true;
              this.workspace = { id: target.id, ...data };
              this.workspaceUpdatedAtMs = toMillis(data.updatedAt);
              this.syncVersion = String(data.syncVersion || '');
            } else {
              this.remoteWorkspaceExists = false;
              this.workspace = null;
              this.workspaceUpdatedAtMs = 0;
              this.syncVersion = '';
            }
            this.notify();
          },
          (error) => {
            this.lastError = error.message;
            handleFirestoreError(error, OperationType.LIST, wsPath);
          }
        )
      );

      const packagesPath = `cbtWorkspaces/${DEFAULT_WORKSPACE_ID}/packages`;
      const packagesQ = isBootstrap
        ? query(collection(db, packagesPath), limit(200))
        : query(collection(db, packagesPath), where('ownerUid', '==', user.uid), limit(200));
      this.unsubscribers.push(
        onSnapshot(
          packagesQ,
          (snapshot) => {
            this.packages = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
            snapshot.docs.forEach((d) => this.existingPkgIds.add(d.id));
            this.notify();
          },
          (error) => {
            this.lastError = error.message;
            handleFirestoreError(error, OperationType.LIST, packagesPath);
          }
        )
      );
    }
  }

  async signInWithGoogle(): Promise<CloudSnapshotState['user']> {
    const cred = await signInWithPopup(auth, googleAuthProvider);
    this.currentUser = cred.user;
    if (cred.user && cred.user.emailVerified) {
      await this.ensureUserDocs(cred.user);
      this.isAdmin = await this.checkAdminPrivilege(cred.user);
      this.cloudReachable = true;
    }
    this.authReady = true;
    this.notify();
    return this.getSnapshot().user;
  }

  async signOutGoogle(): Promise<void> {
    this.clearDataSubscriptions();
    await signOut(auth);
  }

  async checkDatabaseHealth(): Promise<{ reachable: boolean; authenticated: boolean; isAdmin: boolean }> {
    const ok = await testConnection();
    this.cloudReachable = ok;
    this.notify();
    return {
      reachable: ok,
      authenticated: Boolean(auth.currentUser && auth.currentUser.emailVerified),
      isAdmin: this.isAdmin,
    };
  }

  async saveDocAnalysis(input: {
    id?: string;
    fileName: string;
    mimeType: string;
    summary: string;
    keyPoints: string[];
  }): Promise<string> {
    const user = auth.currentUser;
    if (!user || !user.emailVerified) {
      throw new Error('Silakan masuk dengan akun Google terlebih dahulu untuk menyimpan ke Cloud Sync.');
    }
    const analysisId = sanitizeId(input.id || `doc_${Date.now().toString(36)}`, `doc_${Date.now().toString(36)}`);
    const docPath = `docAnalyses/${analysisId}`;
    const docRef = doc(db, 'docAnalyses', analysisId);
    const cleanKeyPoints = (Array.isArray(input.keyPoints) ? input.keyPoints : [])
      .map((s) => clampStr(s, 500))
      .filter((s) => s.length > 0)
      .slice(0, 30);

    try {
      const existing = await getDoc(docRef);
      if (!existing.exists()) {
        await setDoc(docRef, {
          id: analysisId,
          ownerUid: sanitizeId(user.uid, user.uid),
          fileName: clampNonEmptyStr(input.fileName, 'dokumen', 260),
          mimeType: clampNonEmptyStr(input.mimeType, 'application/pdf', 160),
          summary: clampNonEmptyStr(input.summary, 'Ringkasan tersedia.', 10000),
          keyPoints: cleanKeyPoints,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(docRef, {
          summary: clampNonEmptyStr(input.summary, 'Ringkasan tersedia.', 10000),
          keyPoints: cleanKeyPoints,
          updatedAt: serverTimestamp(),
        });
      }
      return analysisId;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, docPath);
    }
  }

  private normalizePackageForFirestore(pkg: Record<string, any>, idx: number, ownerUid: string) {
    const pkgId = sanitizeId(String(pkg.id || ''), `pkg_${idx}`);
    const tokenMode = pkg.tokenMode === 'custom' ? 'custom' : 'global';
    const targetMode = pkg.targetMode === 'ALL' || pkg.targetMode === 'CUSTOM' ? pkg.targetMode : 'MANUAL';
    const targetClasses = (Array.isArray(pkg.targetClasses) ? pkg.targetClasses : [])
      .map((c) => clampStr(String(c || '').trim(), 80))
      .filter(Boolean)
      .slice(0, 100);
    const targetStudentIds = (Array.isArray(pkg.targetStudentIds) ? pkg.targetStudentIds : [])
      .map((id) => sanitizeId(String(id || ''), ''))
      .filter(Boolean)
      .slice(0, 500);

    return {
      pkgId,
      mutable: {
        title: clampNonEmptyStr(pkg.title, 'Paket Ujian', 300),
        subject: clampStr(pkg.subject || pkg.category || 'Umum', 120),
        category: clampNonEmptyStr(pkg.category, 'AKM', 80),
        duration: clampNum(pkg.duration, 1, 600, 40),
        description: clampStr(pkg.description || '', 2000),
        launched: pkg.launched !== false,
        showKey: pkg.showKey !== false,
        tokenMode,
        customToken: clampStr(pkg.customToken || '', 40),
        targetMode,
        targetClasses,
        targetStudentIds,
        startTime: clampStr(pkg.startTime || '00:00', 16),
        endTime: clampStr(pkg.endTime || '23:59', 16),
      },
      ownerUid,
    };
  }

  private normalizeQuestionForFirestore(q: Record<string, any>, idx: number, ownerUid: string) {
    const qId = sanitizeId(String(q.id || ''), `q_${idx}`);
    const qType = ALLOWED_Q_TYPES.has(String(q.type)) ? String(q.type) : 'PG_SINGLE';
    const options = (Array.isArray(q.options) ? q.options : [])
      .map((o) => clampStr(o, 2000))
      .slice(0, 10);
    const targetClasses = (Array.isArray(q.targetClasses) ? q.targetClasses : [])
      .map((c) => clampStr(String(c || '').trim(), 80))
      .filter(Boolean)
      .slice(0, 100);
    const targetStudentIds = (Array.isArray(q.targetStudentIds) ? q.targetStudentIds : [])
      .map((id) => sanitizeId(String(id || ''), ''))
      .filter(Boolean)
      .slice(0, 500);
    const rawPromptImage = String(q.promptImage || '');
    const promptImage = rawPromptImage.length <= 145000 ? rawPromptImage : '';

    const mutable: Record<string, unknown> = {
      packageId: sanitizeId(String(q.packageId || ''), 'pkg_akm'),
      type: qType,
      stimulus: clampStr(q.stimulus || '', 8000),
      prompt: clampNonEmptyStr(q.prompt, 'Pertanyaan ujian', 4000),
      promptImage,
      options,
      targetClasses,
      targetStudentIds,
      explanation: clampStr(q.explanation || '', 4000),
    };

    if (qType === 'PG_SINGLE' || qType === 'ANALYTICAL') {
      mutable.answerIndex = clampNum(q.answer, 0, 20, 0);
    } else if (qType === 'PG_COMPLEX') {
      mutable.answerIndices = (Array.isArray(q.answer) ? q.answer : [])
        .map((n) => clampNum(n, 0, 20, 0))
        .slice(0, 10);
    } else if (qType === 'TRUE_FALSE') {
      mutable.statements = (Array.isArray(q.statements) ? q.statements : [])
        .slice(0, 15)
        .map((st: any) => ({
          text: clampStr(st?.text || '', 1000),
          answer: Boolean(st?.answer),
        }));
    } else if (qType === 'MATCHING') {
      mutable.pairs = (Array.isArray(q.pairs) ? q.pairs : [])
        .slice(0, 15)
        .map((p: any) => ({
          left: clampStr(p?.left || '', 1000),
          right: clampStr(p?.right || '', 1000),
        }));
    }

    return { qId, mutable, ownerUid };
  }

  private normalizeMemberForFirestore(u: Record<string, any>, idx: number, ownerUid: string) {
    const memberId = sanitizeId(String(u.id || ''), `usr_${idx}`);
    const rawRoles = Array.isArray(u.roles) ? u.roles : [u.role || 'student'];
    const roles = Array.from(
      new Set(
        rawRoles
          .map((r) => String(r || '').trim().toLowerCase())
          .filter((r) => ALLOWED_ROLES.has(r))
      )
    ).slice(0, 5);
    if (roles.length === 0) roles.push('student');
    const primaryRole = roles[0];
    const hasStaff = roles.some((r) => r !== 'student');
    const isPureStudent = roles.includes('student') && !hasStaff;

    const assignedPackages = (Array.isArray(u.assignedPackages) ? u.assignedPackages : [])
      .map((id) => sanitizeId(String(id || ''), ''))
      .filter(Boolean)
      .slice(0, 100);

    const mutable: Record<string, unknown> = {
      role: primaryRole,
      roles,
      username: clampNonEmptyStr(u.username || u.nis || memberId, memberId, 120),
      name: clampNonEmptyStr(u.name, 'Pengguna CBT', 160),
      nis: clampStr(u.nis || '', 40),
      nisn: clampStr(u.nisn || '', 40),
      pin: isPureStudent ? clampStr(u.pin || u.nisn || '', 40) : '',
      className: clampStr(u.className || '', 80),
      noAbsen: clampStr(u.noAbsen || '', 20),
      tempatLahir: clampStr(u.tempatLahir || '', 120),
      tanggalLahir: clampStr(u.tanggalLahir || '', 32),
      email: clampStr(u.email || '', 160),
      alamat: clampStr(u.alamat || '', 300),
      noHp: clampStr(u.noHp || '', 40),
      jenisKelamin: clampStr(u.jenisKelamin || '', 32),
      statusSiswa: clampNonEmptyStr(u.statusSiswa, 'Aktif', 40),
      waliKelas: clampStr(u.waliKelas || '', 160),
      guruBk: clampStr(u.guruBk || '', 160),
      tahunAjaran: clampStr(u.tahunAjaran || '', 40),
      category: clampStr(u.category || '', 80),
      extraTimePct: clampNum(u.extraTimePct, 0, 200, 0),
      assignedPackages,
      sortOrder: clampNum(idx, 0, 100000, idx),
    };

    return { memberId, mutable, ownerUid };
  }

  async pullWorkspaceSnapshot(): Promise<CloudWorkspacePullResult> {
    return this.enqueueCloudOp(() => this.performPullWorkspaceSnapshot());
  }

  private async performPullWorkspaceSnapshot(): Promise<CloudWorkspacePullResult> {
    const user = auth.currentUser;
    if (!user || !user.emailVerified) {
      throw new Error('Masuk dengan Google terlebih dahulu untuk mengakses Cloud Database.');
    }
    if (!this.isAdmin && (user.email || '').toLowerCase() !== BOOTSTRAPPED_ADMIN_EMAIL) {
      throw new Error('Hanya akun Admin / Koordinator yang dapat memuat seluruh workspace Cloud.');
    }

    const isBootstrap = (user.email || '').toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL;
    const wsPath = `cbtWorkspaces/${DEFAULT_WORKSPACE_ID}`;
    const wsRef = doc(db, 'cbtWorkspaces', DEFAULT_WORKSPACE_ID);

    let wsData: Record<string, any> | null = null;
    try {
      const wsSnap = await getDoc(wsRef);
      if (wsSnap.exists()) {
        wsData = wsSnap.data();
        this.remoteWorkspaceExists = true;
        this.workspace = { id: wsSnap.id, ...wsData };
        this.workspaceUpdatedAtMs = toMillis(wsData.updatedAt);
        this.syncVersion = String(wsData.syncVersion || '');
      } else {
        this.remoteWorkspaceExists = false;
        this.remoteIdsLoaded = true;
        return {
          hasWorkspace: false,
          workspaceUpdatedAtMs: 0,
          syncVersion: '',
          settings: null,
          packages: [],
          questions: [],
          users: [],
        };
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, wsPath);
    }

    const packagesPath = `${wsPath}/packages`;
    let packages: Array<Record<string, any>> = [];
    try {
      const pkgDocs = await this.fetchPaginatedDocs(packagesPath, user.uid, isBootstrap, 200, 5);
      this.existingPkgIds.clear();
      this.lastSyncedPkgJson.clear();
      packages = pkgDocs.map((d) => {
        const data = d.data();
        this.existingPkgIds.add(d.id);
        const mapped = {
          id: d.id,
          title: String(data.title || 'Paket Ujian'),
          subject: String(data.subject || data.category || 'Umum'),
          category: String(data.category || 'AKM'),
          duration: Number(data.duration) || 40,
          description: String(data.description || ''),
          launched: data.launched !== false,
          showKey: data.showKey !== false,
          tokenMode: data.tokenMode === 'custom' ? 'custom' : 'global',
          customToken: String(data.customToken || ''),
          targetMode: data.targetMode === 'ALL' || data.targetMode === 'CUSTOM' ? data.targetMode : 'MANUAL',
          targetClasses: Array.isArray(data.targetClasses) ? data.targetClasses.map(String) : [],
          targetStudentIds: Array.isArray(data.targetStudentIds) ? data.targetStudentIds.map(String) : [],
          startTime: String(data.startTime || '00:00'),
          endTime: String(data.endTime || '23:59'),
        };
        const norm = this.normalizePackageForFirestore(mapped, 0, String(data.ownerUid || user.uid));
        this.lastSyncedPkgJson.set(d.id, JSON.stringify(norm.mutable));
        return mapped;
      });
      this.packages = packages;
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, packagesPath);
    }

    const questionsPath = `${wsPath}/questions`;
    let questions: Array<Record<string, any>> = [];
    try {
      const qDocs = await this.fetchPaginatedDocs(questionsPath, user.uid, isBootstrap, 500, 10);
      this.existingQuestionIds.clear();
      this.lastSyncedQuestionJson.clear();
      questions = qDocs.map((d) => {
        const data = d.data();
        this.existingQuestionIds.add(d.id);
        const qType = String(data.type || 'PG_SINGLE');
        const mapped: Record<string, any> = {
          id: d.id,
          packageId: String(data.packageId || 'pkg_akm'),
          type: qType,
          stimulus: String(data.stimulus || ''),
          prompt: String(data.prompt || ''),
          promptImage: String(data.promptImage || ''),
          options: Array.isArray(data.options) ? data.options.map(String) : [],
          targetClasses: Array.isArray(data.targetClasses) ? data.targetClasses.map(String) : [],
          targetStudentIds: Array.isArray(data.targetStudentIds) ? data.targetStudentIds.map(String) : [],
          explanation: String(data.explanation || ''),
        };
        if (qType === 'PG_SINGLE' || qType === 'ANALYTICAL') {
          mapped.answer = Number(data.answerIndex) || 0;
        } else if (qType === 'PG_COMPLEX') {
          mapped.answer = Array.isArray(data.answerIndices) ? data.answerIndices.map(Number) : [];
        } else if (qType === 'TRUE_FALSE') {
          mapped.statements = Array.isArray(data.statements)
            ? data.statements.map((s: any) => ({ text: String(s?.text || ''), answer: Boolean(s?.answer) }))
            : [];
        } else if (qType === 'MATCHING') {
          mapped.pairs = Array.isArray(data.pairs)
            ? data.pairs.map((p: any) => ({ left: String(p?.left || ''), right: String(p?.right || '') }))
            : [];
        }
        const norm = this.normalizeQuestionForFirestore(mapped, 0, String(data.ownerUid || user.uid));
        this.lastSyncedQuestionJson.set(d.id, JSON.stringify(norm.mutable));
        return mapped;
      });
      this.questions = questions;
      this.questionCount = questions.length;
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, questionsPath);
    }

    const membersPath = `${wsPath}/members`;
    let users: Array<Record<string, any>> = [];
    try {
      const mDocs = await this.fetchPaginatedDocs(membersPath, user.uid, isBootstrap, 500, 20);
      this.existingMemberIds.clear();
      this.lastSyncedMemberJson.clear();
      const rawMembers = mDocs.map((d) => {
        const data = d.data();
        this.existingMemberIds.add(d.id);
        const mapped = {
          id: d.id,
          role: String(data.role || 'student'),
          roles: Array.isArray(data.roles) ? data.roles.map(String) : [String(data.role || 'student')],
          username: String(data.username || d.id),
          name: String(data.name || 'Pengguna CBT'),
          nis: String(data.nis || ''),
          nisn: String(data.nisn || ''),
          pin: String(data.pin || ''),
          className: String(data.className || ''),
          noAbsen: String(data.noAbsen || ''),
          tempatLahir: String(data.tempatLahir || ''),
          tanggalLahir: String(data.tanggalLahir || ''),
          email: String(data.email || ''),
          alamat: String(data.alamat || ''),
          noHp: String(data.noHp || ''),
          jenisKelamin: String(data.jenisKelamin || ''),
          statusSiswa: String(data.statusSiswa || 'Aktif'),
          waliKelas: String(data.waliKelas || ''),
          guruBk: String(data.guruBk || ''),
          tahunAjaran: String(data.tahunAjaran || ''),
          category: String(data.category || ''),
          extraTimePct: Number(data.extraTimePct) || 0,
          assignedPackages: Array.isArray(data.assignedPackages) ? data.assignedPackages.map(String) : [],
          sortOrder: Number(data.sortOrder) || 0,
        };
        const norm = this.normalizeMemberForFirestore(mapped, mapped.sortOrder, String(data.ownerUid || user.uid));
        this.lastSyncedMemberJson.set(d.id, JSON.stringify(norm.mutable));
        return mapped;
      });
      rawMembers.sort((a, b) => a.sortOrder - b.sortOrder);
      users = rawMembers;
      this.memberCount = users.length;
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, membersPath);
    }

    this.remoteIdsLoaded = true;
    const settings: Record<string, any> = {
      schoolName: String(wsData?.schoolName || 'SMA Negeri 1 Harapan Nusantara'),
      academicYear: String(wsData?.academicYear || '2026/2027'),
      schoolAddress: String(wsData?.schoolAddress || ''),
      principalName: String(wsData?.principalName || ''),
      principalNip: String(wsData?.principalNip || ''),
      coordinatorName: String(wsData?.coordinatorName || ''),
      globalToken: String(wsData?.globalToken || 'AKM26X'),
      subjects: Array.isArray(wsData?.subjects) && wsData.subjects.length > 0 ? wsData.subjects.map(String) : undefined,
      siteTitle: String(wsData?.siteTitle || ''),
      showDemoQuickAccess: wsData?.showDemoQuickAccess !== false,
      kkm: Number(wsData?.kkm) || 75,
      maxViolations: Number(wsData?.maxViolations) || 3,
      showScoreToStudent: Boolean(wsData?.showScoreToStudent),
      showKeyToStudent: Boolean(wsData?.showKeyToStudent),
    };

    this.notify();
    return {
      hasWorkspace: true,
      workspaceUpdatedAtMs: this.workspaceUpdatedAtMs,
      syncVersion: this.syncVersion,
      settings,
      packages,
      questions,
      users,
    };
  }

  private async ensureRemoteIdsLoaded(): Promise<void> {
    if (this.remoteIdsLoaded) return;
    await this.performPullWorkspaceSnapshot();
  }

  async syncWorkspaceSnapshot(payload: {
    settings: Record<string, any>;
    packages: Array<Record<string, any>>;
    questions?: Array<Record<string, any>>;
    users?: Array<Record<string, any>>;
  }): Promise<{ syncedPackages: number; syncedQuestions: number; syncedMembers: number }> {
    return this.enqueueCloudOp(() => this.performSyncWorkspaceSnapshot(payload));
  }

  private async performSyncWorkspaceSnapshot(payload: {
    settings: Record<string, any>;
    packages: Array<Record<string, any>>;
    questions?: Array<Record<string, any>>;
    users?: Array<Record<string, any>>;
  }): Promise<{ syncedPackages: number; syncedQuestions: number; syncedMembers: number }> {
    const user = auth.currentUser;
    if (!user || !user.emailVerified) {
      throw new Error('Masuk dengan Google terlebih dahulu untuk sinkronisasi Cloud.');
    }

    this.syncing = true;
    this.notify();

    try {
      await this.ensureRemoteIdsLoaded();

      const isBootstrap = (user.email || '').toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL;
      const ownerUid = sanitizeId(user.uid, user.uid);
      const wsPath = `cbtWorkspaces/${DEFAULT_WORKSPACE_ID}`;
      const wsRef = doc(db, 'cbtWorkspaces', DEFAULT_WORKSPACE_ID);
      const s = payload.settings || {};

      const subjects = (Array.isArray(s.subjects) ? s.subjects : [])
        .map((sub) => clampStr(String(sub || '').trim(), 120))
        .filter(Boolean)
        .slice(0, 80);

      const wsMutableCompare = {
        schoolName: clampNonEmptyStr(s.schoolName, 'SMA Negeri 1 Harapan Nusantara', 200),
        academicYear: clampNonEmptyStr(s.academicYear, '2026/2027', 40),
        schoolAddress: clampStr(s.schoolAddress || '', 300),
        principalName: clampStr(s.principalName || '', 160),
        principalNip: clampStr(s.principalNip || '', 80),
        coordinatorName: clampStr(s.coordinatorName || '', 160),
        globalToken: clampStr(s.globalToken || 'AKM26X', 40),
        subjects,
        siteTitle: clampStr(s.siteTitle || '', 200),
        showDemoQuickAccess: s.showDemoQuickAccess !== false,
        kkm: clampNum(s.kkm, 0, 100, 75),
        maxViolations: clampNum(s.maxViolations, 1, 20, 3),
        showScoreToStudent: Boolean(s.showScoreToStudent),
        showKeyToStudent: Boolean(s.showKeyToStudent),
      };

      const nextSyncVersion = Date.now().toString(36);
      const wsHash = JSON.stringify(wsMutableCompare);

      interface SyncOp {
        collection: 'packages' | 'questions' | 'members';
        id: string;
        hash?: string;
        mutable?: Record<string, unknown>;
        type: 'create' | 'update' | 'delete';
        path: string;
        ref: ReturnType<typeof doc>;
      }

      const ops: SyncOp[] = [];

      // Collect package writes & deletes
      const pkgs = Array.isArray(payload.packages) ? payload.packages.slice(0, 500) : [];
      const currentPkgIds = new Set<string>();
      for (let i = 0; i < pkgs.length; i += 1) {
        const { pkgId, mutable } = this.normalizePackageForFirestore(pkgs[i], i, ownerUid);
        currentPkgIds.add(pkgId);
        const h = JSON.stringify(mutable);
        const exists = this.existingPkgIds.has(pkgId);
        if (!exists || h !== this.lastSyncedPkgJson.get(pkgId)) {
          const pkgRef = doc(db, 'cbtWorkspaces', DEFAULT_WORKSPACE_ID, 'packages', pkgId);
          ops.push({
            collection: 'packages',
            id: pkgId,
            hash: h,
            mutable,
            type: exists ? 'update' : 'create',
            path: `${wsPath}/packages/${pkgId}`,
            ref: pkgRef,
          });
        }
      }
      for (const oldPkgId of this.existingPkgIds) {
        if (!currentPkgIds.has(oldPkgId)) {
          ops.push({
            collection: 'packages',
            id: oldPkgId,
            type: 'delete',
            path: `${wsPath}/packages/${oldPkgId}`,
            ref: doc(db, 'cbtWorkspaces', DEFAULT_WORKSPACE_ID, 'packages', oldPkgId),
          });
        }
      }

      // Collect question writes & deletes
      const qs = Array.isArray(payload.questions) ? payload.questions.slice(0, 5000) : [];
      const currentQuestionIds = new Set<string>();
      for (let i = 0; i < qs.length; i += 1) {
        const { qId, mutable } = this.normalizeQuestionForFirestore(qs[i], i, ownerUid);
        currentQuestionIds.add(qId);
        const h = JSON.stringify(mutable);
        const exists = this.existingQuestionIds.has(qId);
        if (!exists || h !== this.lastSyncedQuestionJson.get(qId)) {
          const qRef = doc(db, 'cbtWorkspaces', DEFAULT_WORKSPACE_ID, 'questions', qId);
          ops.push({
            collection: 'questions',
            id: qId,
            hash: h,
            mutable,
            type: exists ? 'update' : 'create',
            path: `${wsPath}/questions/${qId}`,
            ref: qRef,
          });
        }
      }
      for (const oldQId of this.existingQuestionIds) {
        if (!currentQuestionIds.has(oldQId)) {
          ops.push({
            collection: 'questions',
            id: oldQId,
            type: 'delete',
            path: `${wsPath}/questions/${oldQId}`,
            ref: doc(db, 'cbtWorkspaces', DEFAULT_WORKSPACE_ID, 'questions', oldQId),
          });
        }
      }

      // Collect member writes & deletes (when users array is provided)
      const hasUsersPayload = Array.isArray(payload.users);
      const usersList = hasUsersPayload ? payload.users!.slice(0, 10000) : [];
      const currentMemberIds = new Set<string>();
      if (hasUsersPayload) {
        for (let i = 0; i < usersList.length; i += 1) {
          const { memberId, mutable } = this.normalizeMemberForFirestore(usersList[i], i, ownerUid);
          currentMemberIds.add(memberId);
          const h = JSON.stringify(mutable);
          const exists = this.existingMemberIds.has(memberId);
          if (!exists || h !== this.lastSyncedMemberJson.get(memberId)) {
            const mRef = doc(db, 'cbtWorkspaces', DEFAULT_WORKSPACE_ID, 'members', memberId);
            ops.push({
              collection: 'members',
              id: memberId,
              hash: h,
              mutable,
              type: exists ? 'update' : 'create',
              path: `${wsPath}/members/${memberId}`,
              ref: mRef,
            });
          }
        }
        for (const oldMemberId of this.existingMemberIds) {
          if (!currentMemberIds.has(oldMemberId)) {
            ops.push({
              collection: 'members',
              id: oldMemberId,
              type: 'delete',
              path: `${wsPath}/members/${oldMemberId}`,
              ref: doc(db, 'cbtWorkspaces', DEFAULT_WORKSPACE_ID, 'members', oldMemberId),
            });
          }
        }
      }

      // Ensure workspace parent doc is created or updated first when needed
      if (!this.remoteWorkspaceExists || wsHash !== this.lastSyncedWsJson || ops.length > 0) {
        try {
          const wsPayload = {
            ...wsMutableCompare,
            syncVersion: nextSyncVersion,
            updatedAt: serverTimestamp(),
          };
          if (!this.remoteWorkspaceExists) {
            const existingWs = await getDoc(wsRef);
            if (!existingWs.exists()) {
              await setDoc(wsRef, {
                workspaceId: DEFAULT_WORKSPACE_ID,
                ownerUid,
                ...wsPayload,
                createdAt: serverTimestamp(),
              });
            } else {
              await updateDoc(wsRef, wsPayload);
            }
            this.remoteWorkspaceExists = true;
          } else {
            await updateDoc(wsRef, wsPayload);
          }
          this.lastSyncedWsJson = wsHash;
          this.syncVersion = nextSyncVersion;
          this.lastPushedSyncVersion = nextSyncVersion;
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, wsPath);
        }
      }

      const buildOpData = (op: SyncOp): Record<string, unknown> => {
        if (op.type === 'update') {
          return { ...(op.mutable || {}), updatedAt: serverTimestamp() };
        }
        return {
          id: op.id,
          workspaceId: DEFAULT_WORKSPACE_ID,
          ownerUid,
          ...(op.mutable || {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
      };

      const applyCommittedChunkToCache = (chunk: SyncOp[]) => {
        for (const op of chunk) {
          const idSet =
            op.collection === 'packages'
              ? this.existingPkgIds
              : op.collection === 'questions'
                ? this.existingQuestionIds
                : this.existingMemberIds;
          const hashMap =
            op.collection === 'packages'
              ? this.lastSyncedPkgJson
              : op.collection === 'questions'
                ? this.lastSyncedQuestionJson
                : this.lastSyncedMemberJson;
          if (op.type === 'delete') {
            idSet.delete(op.id);
            hashMap.delete(op.id);
          } else {
            idSet.add(op.id);
            if (op.hash !== undefined) {
              hashMap.set(op.id, op.hash);
            }
          }
        }
      };

      const commitChunk = async (chunk: SyncOp[]) => {
        const batch = writeBatch(db);
        for (const op of chunk) {
          if (op.type === 'delete') {
            batch.delete(op.ref);
          } else if (op.type === 'update') {
            batch.update(op.ref, buildOpData(op));
          } else {
            batch.set(op.ref, buildOpData(op));
          }
        }
        await batch.commit();
      };

      // Keep each batch strictly within Firestore's 20 rule-lookup (exists/get) limit:
      // allow create calls exists(workspace) + optionally exists(admins/uid) / get(workspace)
      const maxCreatesPerBatch = isBootstrap ? 12 : 6;
      const maxOpsPerBatch = 15;
      let cursor = 0;

      while (cursor < ops.length) {
        const chunk: SyncOp[] = [];
        let createCount = 0;
        while (cursor < ops.length && chunk.length < maxOpsPerBatch) {
          const nextOp = ops[cursor];
          if (nextOp.type === 'create' && createCount >= maxCreatesPerBatch && chunk.length > 0) {
            break;
          }
          chunk.push(nextOp);
          if (nextOp.type === 'create') createCount += 1;
          cursor += 1;
        }

        try {
          await commitChunk(chunk);
          applyCommittedChunkToCache(chunk);
        } catch (error) {
          const errCode = typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : '';
          const errMsg = error instanceof Error ? error.message : String(error);
          const mayBeStaleExistence =
            errCode === 'permission-denied' ||
            errCode === 'not-found' ||
            errMsg.includes('Missing or insufficient permissions') ||
            errMsg.includes('No document to update');

          if (mayBeStaleExistence) {
            // If a stale local cache caused create-on-existing or update-on-missing, reconcile this small chunk once
            let reconciled = false;
            try {
              const fixedChunk: SyncOp[] = [];
              for (const op of chunk) {
                const snap = await getDoc(op.ref);
                if (snap.exists() && op.type === 'create') {
                  reconciled = true;
                  fixedChunk.push({ ...op, type: 'update' });
                } else if (!snap.exists() && op.type === 'update') {
                  reconciled = true;
                  fixedChunk.push({ ...op, type: 'create' });
                } else if (!snap.exists() && op.type === 'delete') {
                  reconciled = true;
                  const idSet =
                    op.collection === 'packages'
                      ? this.existingPkgIds
                      : op.collection === 'questions'
                        ? this.existingQuestionIds
                        : this.existingMemberIds;
                  const hashMap =
                    op.collection === 'packages'
                      ? this.lastSyncedPkgJson
                      : op.collection === 'questions'
                        ? this.lastSyncedQuestionJson
                        : this.lastSyncedMemberJson;
                  idSet.delete(op.id);
                  hashMap.delete(op.id);
                } else {
                  fixedChunk.push(op);
                }
              }
              if (reconciled) {
                if (fixedChunk.length > 0) {
                  await commitChunk(fixedChunk);
                  applyCommittedChunkToCache(fixedChunk);
                }
                continue;
              }
            } catch (retryError) {
              handleFirestoreError(retryError, OperationType.WRITE, chunk[0]?.path || wsPath);
            }
          }
          handleFirestoreError(error, OperationType.WRITE, chunk[0]?.path || wsPath);
        }
      }

      this.questionCount = this.existingQuestionIds.size;
      if (hasUsersPayload) {
        this.memberCount = this.existingMemberIds.size;
      }
      this.lastSyncedAt = new Date().toISOString();
      this.cloudReachable = true;

      return {
        syncedPackages: currentPkgIds.size,
        syncedQuestions: currentQuestionIds.size,
        syncedMembers: hasUsersPayload ? currentMemberIds.size : this.memberCount,
      };
    } finally {
      this.syncing = false;
      this.notify();
    }
  }

  async syncExamResult(result: {
    id: string;
    studentName: string;
    packageId: string;
    packageTitle: string;
    score: number;
    violations: number;
  }): Promise<void> {
    const user = auth.currentUser;
    if (!user || !user.emailVerified) return;
    const resultId = sanitizeId(result.id, `res_${Date.now().toString(36)}`);
    const resultPath = `examResults/${resultId}`;
    const resultRef = doc(db, 'examResults', resultId);
    try {
      const existing = await getDoc(resultRef);
      if (!existing.exists()) {
        await setDoc(resultRef, {
          id: resultId,
          studentUid: sanitizeId(user.uid, user.uid),
          studentName: clampNonEmptyStr(result.studentName || user.displayName, 'Peserta Ujian', 160),
          packageId: sanitizeId(result.packageId, 'pkg_akm'),
          packageTitle: clampNonEmptyStr(result.packageTitle, 'Paket Ujian', 300),
          score: clampNum(result.score, 0, 100, 0),
          violations: clampNum(result.violations, 0, 100, 0),
          status: 'completed',
          submittedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, resultPath);
    }
  }
}

export const cbtCloudService = new CbtFirebaseCloudService();
