# Security Specification — Pharmacy Technician 2nd Year (AR)

## 1. Data Invariants
1. **Default-Deny Baseline**: Every path not explicitly matched is denied for all reads and writes.
2. **Admin-Only Content Management**: Only verified admins (`zmehak226@gmail.com` with `email_verified == true` or UIDs listed in `/admins/{uid}`) may create, update, or delete `subjects`, `chapters`, `materials`, `mcqs`, `tests`, `aiReviews`, and `admins`.
3. **Unpublished Isolation**: Materials, MCQs, and Tests with `status != 'published'` are readable ONLY by admins. Public `list` and `get` queries enforce `resource.data.status == 'published'` directly in rules.
4. **Relational Integrity**: Chapters require an existing parent subject (`exists(/databases/$(database)/documents/subjects/$(incoming().subjectId))`).
5. **Immutable Audit Fields & Server Time**: `createdBy` and `createdAt` cannot be modified on update; `createdAt` and `updatedAt` must match `request.time`.
6. **Attempt Ownership & Immutability**: Student quiz/test attempts under `/users/{userId}/attempts/{attemptId}` are readable and creatable only by the owning verified user (`request.auth.uid == userId`), cannot be updated, and require `userId == request.auth.uid`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Shadow Field Injection on Material Create**: Admin/user sends `isFeatured: true` or `extra: "hack"` in `/materials/{id}` -> rejected by `keys().hasOnly(...)`.
2. **Unverified Admin Email Spoof**: User with `email: "zmehak226@gmail.com"` and `email_verified: false` attempts to write to `/subjects/{id}` -> rejected by `email_verified == true`.
3. **Non-Admin Listing Drafts**: Student queries `/materials` where `status == 'pending_review'` -> rejected by `resource.data.status == 'published' || isAdmin()`.
4. **Path ID Poisoning**: Request writes to `/subjects/bad$id!with/symbols` or 500-char ID -> rejected by `isValidId()`.
5. **Orphan Chapter Write**: Admin attempts to create chapter with non-existent `subjectId` -> rejected by `exists(/databases/$(database)/documents/subjects/$(incoming().subjectId))`.
6. **Privilege Escalation via Admins Collection**: Non-admin user attempts `setDoc(/admins/myUid, ...)` -> rejected by `isAdmin()`.
7. **MCQ Options Array Poisoning**: Create MCQ with `options` of length 2 or non-string element -> rejected by `options.size() == 4 && options[0] is string ...`.
8. **AI Review Tampering by Student**: Non-admin tries to read or approve `/aiReviews/{id}` -> rejected by `isAdmin()`.
9. **Attempt Ownership Spoofing**: User A creates `/users/userB/attempts/att1` or sets `userId: "userB"` -> rejected by `isOwner(userId) && incoming().userId == request.auth.uid`.
10. **Client Timestamp Forgery**: Create material with arbitrary past `createdAt` instead of `serverTimestamp()` -> rejected by `incoming().createdAt == request.time`.
11. **Immutable Owner Mutation**: Update material changing `createdBy` -> rejected by `incoming().createdBy == existing().createdBy`.
12. **Resource Exhaustion String**: Create material with 5,000-character title -> rejected by `title.size() <= 200`.
