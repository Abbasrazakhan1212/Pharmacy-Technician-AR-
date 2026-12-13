// Security Rules Verification Suite (Dirty Dozen Adversarial Payloads)
// Targets DRAFT_firestore.rules / firestore.rules invariants.

export const dirtyDozenPayloads = [
  {
    name: 'Shadow Field Injection on Material Create',
    collection: 'materials',
    payload: {
      category: 'book',
      title: 'Pharmacology Vol 2',
      subjectId: 'subj_pharmacology',
      subjectName: 'Pharmacology',
      storageProvider: 'server',
      status: 'published',
      isFeatured: true, // Shadow field - rejected by keys().hasOnly()
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Unverified Admin Email Spoof',
    auth: { uid: 'spoof1', token: { email: 'zmehak226@gmail.com', email_verified: false } },
    collection: 'subjects',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Non-Admin Listing Unpublished Drafts',
    auth: null,
    collection: 'materials',
    queryFilter: 'status == pending_review',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Path ID Poisoning',
    path: 'subjects/bad$id/extra',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Orphan Chapter Write',
    collection: 'chapters',
    payload: { subjectId: 'non_existent_subject', chapterNumber: 1, title: 'Intro' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Privilege Escalation via Admins Collection',
    auth: { uid: 'student1', token: { email: 'student@example.com', email_verified: true } },
    path: 'admins/student1',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'MCQ Options Array Poisoning',
    collection: 'mcqs',
    payload: { options: ['Only A', 'Only B'], correctIndex: 0 },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'AI Review Tampering by Student',
    auth: { uid: 'student1', token: { email: 'student@example.com', email_verified: true } },
    path: 'aiReviews/rev1',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Attempt Ownership Spoofing',
    auth: { uid: 'userA', token: { email: 'a@example.com', email_verified: true } },
    path: 'users/userB/attempts/att1',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Client Timestamp Forgery',
    collection: 'materials',
    payload: { createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Immutable Owner Mutation',
    collection: 'materials',
    operation: 'update',
    payload: { createdBy: 'different_uid' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: 'Resource Exhaustion Oversized Title',
    collection: 'materials',
    payload: { title: 'A'.repeat(5000) },
    expected: 'PERMISSION_DENIED',
  },
];
