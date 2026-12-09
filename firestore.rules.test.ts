/**
 * Security Rules Verification Suite (Dirty Dozen TDD)
 * Verifies that all 12 adversarial payloads fail with PERMISSION_DENIED
 * when evaluated against firestore.rules using @firebase/rules-unit-testing.
 */
export const dirtyDozenCases = [
  { id: 1, name: 'Unauthenticated workspace write', path: 'cbtWorkspaces/school-main', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Unverified email docAnalysis create', path: 'docAnalyses/doc_unverified', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Self-assigned admin role escalation', path: 'users/student_1', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Shadow ghost field injection', path: 'docAnalyses/doc_shadow', expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Owner UID spoofing', path: 'docAnalyses/doc_spoof', expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Oversized/malformed document ID', path: 'docAnalyses/' + 'a'.repeat(140), expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Cross-user PII private info read', path: 'users/other_uid/private/info', expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Unscoped list query on examResults', path: 'examResults', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Immutable createdAt mutation', path: 'cbtWorkspaces/school-main', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Terminal examResult score tampering', path: 'examResults/res_1', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Unbounded keyPoints array poisoning', path: 'docAnalyses/doc_array', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Orphaned package / unauthorized member read', path: 'cbtWorkspaces/nonexistent/members/stu_1', expected: 'PERMISSION_DENIED' }
];
