# Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
- All writes require an authenticated Firebase user with `request.auth.token.email_verified == true`.
- User PII (`email`, `nisn`, `phone`) is isolated under `/users/{userId}/private/{docId}` and readable/writable only by the owner or a verified admin.
- Users cannot self-assign `role: 'admin'` on `/users/{userId}` creation or update unless they are the bootstrapped admin email (`irwanquiz10@gmail.com`) or hold an `/admins/{uid}` marker.
- Subcollections `/cbtWorkspaces/{workspaceId}/packages/{packageId}`, `/cbtWorkspaces/{workspaceId}/questions/{questionId}`, and `/cbtWorkspaces/{workspaceId}/members/{memberId}` validate existence of the parent `/cbtWorkspaces/{workspaceId}` document (`get()` / `exists()`) for single-document reads and writes, and restrict read/write access (including `members` PII and `packages` custom tokens / `questions` answer keys) strictly to verified workspace owners/admins.
- Every `allow list` query evaluates `resource.data` directly without `get()` or `exists()` lookups.
- Completed `/examResults/{resultId}` records have terminal `status: 'completed'` and cannot be altered by non-admin users once created.
- Timestamps (`createdAt`, `updatedAt`, `submittedAt`) must equal `request.time` on creation and preserve `createdAt` while updating `updatedAt == request.time`.

## 2. Dirty Dozen Payloads (Must Return PERMISSION_DENIED)
1. Unauthenticated write to `/cbtWorkspaces/school-main` -> DENIED (`request.auth == null`).
2. Unverified email user creating `/docAnalyses/doc1` -> DENIED (`email_verified != true`).
3. Student self-assigning `role: 'admin'` in `/users/{uid}` -> DENIED (non-admin role escalation blocked).
4. Ghost/shadow field (`isSuperAdmin: true`) injected on `/docAnalyses/doc1` create -> DENIED (`hasOnly` check).
5. Spoofed `ownerUid` (`ownerUid: 'other_user'`) on `/docAnalyses/doc1` create -> DENIED (`ownerUid == request.auth.uid`).
6. Oversized document ID (`> 128` chars or invalid chars `../hack`) on `/docAnalyses/{id}` -> DENIED (`isValidId`).
7. Non-owner reading `/users/other_uid/private/info` -> DENIED (PII isolation).
8. Blanket `list` on `/examResults` without matching `studentUid` (as non-admin) -> DENIED (`allow list` enforces `resource.data.studentUid == request.auth.uid`).
9. Modifying `createdAt` or `ownerUid` on `/cbtWorkspaces/school-main` update -> DENIED (`immortal field` invariant).
10. Updating a completed `/examResults/{resultId}` score as a student -> DENIED (terminal state lock).
11. Injecting oversized `keyPoints` array (`> 30` items) in `/docAnalyses/{id}` -> DENIED (`size() <= 30`).
12. Creating `/cbtWorkspaces/missing_ws/packages/pkg1` or reading `/cbtWorkspaces/default_school/members/stu_1` as non-admin -> DENIED (`exists` / parent `get()` gate and admin-only member isolation).
