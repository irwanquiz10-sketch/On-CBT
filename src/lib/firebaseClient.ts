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
  getDoc,
  getDocFromServer,
  getFirestore,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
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

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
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

export interface CloudSnapshotState {
  authReady: boolean;
  user: {
    uid: string;
    email: string;
    displayName: string;
    photoURL: string;
    isAdmin: boolean;
  } | null;
  workspace: Record<string, unknown> | null;
  packages: Array<Record<string, unknown>>;
  questions: Array<Record<string, unknown>>;
  docAnalyses: CloudDocAnalysisRecord[];
  examResults: CloudExamResultRecord[];
  lastError: string | null;
}

type ListenerFn = (snapshot: CloudSnapshotState) => void;

class CbtFirebaseCloudService {
  private authReady = false;
  private currentUser: User | null = null;
  private isAdmin = false;
  private workspace: Record<string, unknown> | null = null;
  private packages: Array<Record<string, unknown>> = [];
  private questions: Array<Record<string, unknown>> = [];
  private docAnalyses: CloudDocAnalysisRecord[] = [];
  private examResults: CloudExamResultRecord[] = [];
  private lastError: string | null = null;
  private unsubscribers: Unsubscribe[] = [];
  private listeners = new Set<ListenerFn>();
  private initialized = false;

  init(): void {
    if (this.initialized) return;
    this.initialized = true;

    onAuthStateChanged(auth, async (user) => {
      this.clearDataSubscriptions();
      this.currentUser = user;
      this.isAdmin = false;
      this.lastError = null;

      if (user && user.emailVerified) {
        try {
          await this.ensureUserDocs(user);
          this.isAdmin = await this.checkAdminPrivilege(user);
          this.attachDataSubscriptions(user, this.isAdmin);
        } catch (err) {
          this.lastError = err instanceof Error ? err.message : String(err);
        }
      } else {
        this.workspace = null;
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
  }

  private async ensureUserDocs(user: User): Promise<void> {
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
        await updateDoc(profileRef, {
          displayName,
          updatedAt: serverTimestamp(),
        });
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
      ? collection(db, docAnalysesPath)
      : query(collection(db, docAnalysesPath), where('ownerUid', '==', user.uid));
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
      ? collection(db, resultsPath)
      : query(collection(db, resultsPath), where('studentUid', '==', user.uid));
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

    // 3. Packages (admin reads all owned/bootstrapped; student reads launched packages)
    const packagesPath = `cbtWorkspaces/${DEFAULT_WORKSPACE_ID}/packages`;
    const packagesQ = isBootstrap
      ? collection(db, packagesPath)
      : isAdmin
        ? query(collection(db, packagesPath), where('ownerUid', '==', user.uid))
        : query(collection(db, packagesPath), where('launched', '==', true));
    this.unsubscribers.push(
      onSnapshot(
        packagesQ,
        (snapshot) => {
          this.packages = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
          this.notify();
        },
        (error) => {
          this.lastError = error.message;
          handleFirestoreError(error, OperationType.LIST, packagesPath);
        }
      )
    );

    // 4. Workspace & Questions for workspace owner / bootstrapped admin
    if (isBootstrap || isAdmin) {
      const wsPath = `cbtWorkspaces/${DEFAULT_WORKSPACE_ID}`;
      const wsQ = isBootstrap
        ? collection(db, 'cbtWorkspaces')
        : query(collection(db, 'cbtWorkspaces'), where('ownerUid', '==', user.uid));
      this.unsubscribers.push(
        onSnapshot(
          wsQ,
          (snapshot) => {
            const target = snapshot.docs.find((d) => d.id === DEFAULT_WORKSPACE_ID) || snapshot.docs[0];
            this.workspace = target ? { id: target.id, ...target.data() } : null;
            this.notify();
          },
          (error) => {
            this.lastError = error.message;
            handleFirestoreError(error, OperationType.LIST, wsPath);
          }
        )
      );

      const questionsPath = `cbtWorkspaces/${DEFAULT_WORKSPACE_ID}/questions`;
      const questionsQ = isBootstrap
        ? collection(db, questionsPath)
        : query(collection(db, questionsPath), where('ownerUid', '==', user.uid));
      this.unsubscribers.push(
        onSnapshot(
          questionsQ,
          (snapshot) => {
            this.questions = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
            this.notify();
          },
          (error) => {
            this.lastError = error.message;
            handleFirestoreError(error, OperationType.LIST, questionsPath);
          }
        )
      );
    }
  }

  async signInWithGoogle(): Promise<CloudSnapshotState['user']> {
    const cred = await signInWithPopup(auth, googleAuthProvider);
    if (cred.user && cred.user.emailVerified) {
      await this.ensureUserDocs(cred.user);
      this.isAdmin = await this.checkAdminPrivilege(cred.user);
    }
    this.notify();
    return this.getSnapshot().user;
  }

  async signOutGoogle(): Promise<void> {
    this.clearDataSubscriptions();
    await signOut(auth);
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

  async syncWorkspaceSnapshot(payload: {
    settings: Record<string, any>;
    packages: Array<Record<string, any>>;
    questions?: Array<Record<string, any>>;
  }): Promise<{ syncedPackages: number; syncedQuestions: number }> {
    const user = auth.currentUser;
    if (!user || !user.emailVerified) {
      throw new Error('Masuk dengan Google terlebih dahulu untuk sinkronisasi Cloud.');
    }
    const ownerUid = sanitizeId(user.uid, user.uid);
    const wsPath = `cbtWorkspaces/${DEFAULT_WORKSPACE_ID}`;
    const wsRef = doc(db, 'cbtWorkspaces', DEFAULT_WORKSPACE_ID);
    const s = payload.settings || {};

    try {
      const existingWs = await getDoc(wsRef);
      const wsMutable = {
        schoolName: clampNonEmptyStr(s.schoolName, 'SMA Negeri 1 Nusantara', 200),
        academicYear: clampNonEmptyStr(s.academicYear, '2026/2027', 40),
        kkm: clampNum(s.kkm, 0, 100, 75),
        maxViolations: clampNum(s.maxViolations, 1, 20, 3),
        showScoreToStudent: Boolean(s.showScoreToStudent),
        showKeyToStudent: Boolean(s.showKeyToStudent),
        updatedAt: serverTimestamp(),
      };
      if (!existingWs.exists()) {
        await setDoc(wsRef, {
          workspaceId: DEFAULT_WORKSPACE_ID,
          ownerUid,
          ...wsMutable,
          createdAt: serverTimestamp(),
        });
      } else {
        await updateDoc(wsRef, wsMutable);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, wsPath);
    }

    let syncedPackages = 0;
    const pkgs = Array.isArray(payload.packages) ? payload.packages.slice(0, 30) : [];
    for (const pkg of pkgs) {
      const pkgId = sanitizeId(String(pkg.id || ''), `pkg_${syncedPackages}`);
      const pkgPath = `${wsPath}/packages/${pkgId}`;
      const pkgRef = doc(db, 'cbtWorkspaces', DEFAULT_WORKSPACE_ID, 'packages', pkgId);
      const mutable = {
        title: clampNonEmptyStr(pkg.title, 'Paket Ujian', 300),
        category: clampNonEmptyStr(pkg.category, 'AKM', 80),
        duration: clampNum(pkg.duration, 1, 600, 40),
        description: clampStr(pkg.description || '', 2000),
        launched: pkg.launched !== false,
        startTime: clampStr(pkg.startTime || '00:00', 16),
        endTime: clampStr(pkg.endTime || '23:59', 16),
        updatedAt: serverTimestamp(),
      };
      try {
        const existingPkg = await getDoc(pkgRef);
        if (!existingPkg.exists()) {
          await setDoc(pkgRef, {
            id: pkgId,
            workspaceId: DEFAULT_WORKSPACE_ID,
            ownerUid,
            ...mutable,
            createdAt: serverTimestamp(),
          });
        } else {
          await updateDoc(pkgRef, mutable);
        }
        syncedPackages += 1;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, pkgPath);
      }
    }

    let syncedQuestions = 0;
    const allowedTypes = new Set(['PG_SINGLE', 'PG_COMPLEX', 'TRUE_FALSE', 'MATCHING', 'ANALYTICAL']);
    const qs = Array.isArray(payload.questions) ? payload.questions.slice(0, 60) : [];
    for (const q of qs) {
      const qId = sanitizeId(String(q.id || ''), `q_${syncedQuestions}`);
      const qPath = `${wsPath}/questions/${qId}`;
      const qRef = doc(db, 'cbtWorkspaces', DEFAULT_WORKSPACE_ID, 'questions', qId);
      const qType = allowedTypes.has(String(q.type)) ? String(q.type) : 'PG_SINGLE';
      const mutable = {
        packageId: sanitizeId(String(q.packageId || ''), 'pkg_akm'),
        type: qType,
        stimulus: clampStr(q.stimulus || '', 8000),
        prompt: clampNonEmptyStr(q.prompt, 'Pertanyaan ujian', 4000),
        explanation: clampStr(q.explanation || '', 4000),
        updatedAt: serverTimestamp(),
      };
      try {
        const existingQ = await getDoc(qRef);
        if (!existingQ.exists()) {
          await setDoc(qRef, {
            id: qId,
            workspaceId: DEFAULT_WORKSPACE_ID,
            ownerUid,
            ...mutable,
            createdAt: serverTimestamp(),
          });
        } else {
          await updateDoc(qRef, mutable);
        }
        syncedQuestions += 1;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, qPath);
      }
    }

    return { syncedPackages, syncedQuestions };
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
