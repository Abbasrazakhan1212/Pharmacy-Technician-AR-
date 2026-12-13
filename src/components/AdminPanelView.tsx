import React, { useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  CheckCircle2,
  Edit3,
  FolderPlus,
  LogIn,
  Megaphone,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { useAdSense } from '../context/AdSenseContext';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { apiFetchJson } from '../lib/apiClient';
import {
  findDuplicateMaterial,
  findDuplicateMcq,
  findDuplicateTest,
} from '../lib/duplicateCheck';
import { BOOTSTRAPPED_ADMIN_EMAIL, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  BLUEPRINT_LIMITS,
  type AIReviewItem,
  type AdminUser,
  type Chapter,
  type Material,
  type MCQItem,
  type NavSection,
  type Subject,
  type TestPaper,
} from '../types';

interface AdminPanelViewProps {
  subjects: Subject[];
  chapters: Chapter[];
  materials: Material[];
  mcqs: MCQItem[];
  tests: TestPaper[];
  aiReviews: AIReviewItem[];
  admins: AdminUser[];
  onNavigate: (section: NavSection) => void;
}

const STANDARD_SUBJECTS = [
  { name: 'Pharmacology', code: 'PHAR-201', description: 'Drug classifications, mechanisms, pharmacokinetics, and clinical uses' },
  { name: 'Pharmaceutics II', code: 'PHAR-202', description: 'Dispensing, dosage forms, compounding, and incompatibilities' },
  { name: 'Pharmacognosy', code: 'PHAR-203', description: 'Crude drugs, alkaloids, glycosides, volatile oils, and phytochemistry' },
  { name: 'Hospital & Clinical Pharmacy', code: 'PHAR-204', description: 'Hospital formulary, drug distribution, and clinical monitoring' },
  { name: 'Forensic Pharmacy', code: 'PHAR-205', description: 'Pharmacy Act, Drug Act, licensing, and ethical regulations' },
  { name: 'Microbiology & Public Health', code: 'PHAR-206', description: 'Sterilization, immunology, vaccines, and communicable diseases' },
];

export function AdminPanelView({
  subjects,
  chapters,
  materials,
  mcqs,
  tests,
  aiReviews,
  admins,
  onNavigate,
}: AdminPanelViewProps) {
  const { user, isAdmin, signInWithGoogle, getIdToken } = useAuth();
  const { showToast } = useToast();
  const { settings: adSettings, isAdSenseActive, saveAdSenseSettings } = useAdSense();
  const [activeTab, setActiveTab] = useState<'reviews' | 'curriculum' | 'content' | 'admins' | 'adsense'>('reviews');

  // Curriculum forms
  const [subjName, setSubjName] = useState('');
  const [subjCode, setSubjCode] = useState('');
  const [subjDesc, setSubjDesc] = useState('');
  const [chapSubjId, setChapSubjId] = useState(subjects[0]?.id || '');
  const [chapNum, setChapNum] = useState(1);
  const [chapTitle, setChapTitle] = useState('');

  // Content edit & search state
  const [contentSearch, setContentSearch] = useState('');
  const [editingMaterial, setEditingMaterial] = useState<Material | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editStatus, setEditStatus] = useState<'published' | 'pending_review' | 'rejected'>('published');

  // Admin grant form
  const [newAdminUid, setNewAdminUid] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminName, setNewAdminName] = useState('');

  // AdSense form state
  const [pubId, setPubId] = useState(adSettings.publisherId || '');
  const [adApproved, setAdApproved] = useState(Boolean(adSettings.isApproved));
  const [dashSlot, setDashSlot] = useState(adSettings.dashboardSlotId || '');
  const [libSlot, setLibSlot] = useState(adSettings.librarySlotId || '');
  const [archSlot, setArchSlot] = useState(adSettings.archiveSlotId || '');

  const [busy, setBusy] = useState(false);

  React.useEffect(() => {
    setPubId(adSettings.publisherId || '');
    setAdApproved(Boolean(adSettings.isApproved));
    setDashSlot(adSettings.dashboardSlotId || '');
    setLibSlot(adSettings.librarySlotId || '');
    setArchSlot(adSettings.archiveSlotId || '');
  }, [adSettings]);

  if (!user) {
    return (
      <div className="glass-card rounded-2xl p-8 max-w-lg mx-auto text-center space-y-4">
        <ShieldCheck className="w-12 h-12 mx-auto text-violet-400" />
        <h1 className="font-display text-2xl font-bold">Admin Console</h1>
        <p className="text-sm text-slate-600 dark:text-violet-200/80">
          Sign in with an authorized Admin Google account ({BOOTSTRAPPED_ADMIN_EMAIL}) to upload files, review Zarha AI suggestions, and manage subjects, chapters, MCQs, tests, and past papers.
        </p>
        <button
          type="button"
          onClick={() => signInWithGoogle()}
          className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold"
        >
          <LogIn className="w-4 h-4" />
          <span>Sign In with Google</span>
        </button>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="glass-card rounded-2xl p-8 max-w-lg mx-auto text-center space-y-3">
        <XCircle className="w-12 h-12 mx-auto text-rose-400" />
        <h1 className="text-xl font-bold">Restricted Admin Area</h1>
        <p className="text-sm text-slate-600 dark:text-violet-200/80">
          Signed in as <span className="font-semibold">{user.email}</span>. Only authorized Admins can manage portal content.
        </p>
        <p className="text-xs font-mono text-slate-500 dark:text-violet-300/75">
          Your UID: {user.uid}
        </p>
      </div>
    );
  }

  const handleInitStandardSubjects = async () => {
    setBusy(true);
    try {
      const existingNames = new Set(subjects.map((s) => s.name.toLowerCase()));
      let added = 0;
      for (let i = 0; i < STANDARD_SUBJECTS.length; i++) {
        const s = STANDARD_SUBJECTS[i];
        if (!existingNames.has(s.name.toLowerCase())) {
          await addDoc(collection(db, 'subjects'), {
            name: s.name,
            code: s.code,
            description: s.description,
            order: subjects.length + added + 1,
            createdBy: user.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          added += 1;
        }
      }
      showToast(
        added > 0 ? `Added ${added} 2nd Year subjects` : 'All standard subjects already exist',
        'success',
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'subjects');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subjName.trim() || !subjCode.trim()) return;
    setBusy(true);
    try {
      await addDoc(collection(db, 'subjects'), {
        name: subjName.trim().slice(0, BLUEPRINT_LIMITS.subjectName),
        code: subjCode.trim().slice(0, BLUEPRINT_LIMITS.subjectCode),
        description: subjDesc.trim().slice(0, BLUEPRINT_LIMITS.description),
        order: subjects.length + 1,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setSubjName('');
      setSubjCode('');
      setSubjDesc('');
      showToast('Subject created', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'subjects');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateChapter = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetSubj = chapSubjId || subjects[0]?.id;
    if (!targetSubj || !chapTitle.trim()) return;
    setBusy(true);
    try {
      await addDoc(collection(db, 'chapters'), {
        subjectId: targetSubj,
        chapterNumber: Number(chapNum) || 1,
        title: chapTitle.trim().slice(0, BLUEPRINT_LIMITS.chapterTitle),
        description: '',
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setChapTitle('');
      setChapNum((n) => n + 1);
      showToast('Chapter added', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'chapters');
    } finally {
      setBusy(false);
    }
  };

  const handleApproveReview = async (rev: AIReviewItem) => {
    if (rev.detectedCategory === 'uncertain') {
      showToast(
        'Category Uncertain',
        'error',
        'Re-upload via Zarha AI to select Book, Note, MCQs, Test, or Past Paper before publishing.',
      );
      return;
    }

    const subjNeedle = (rev.detectedSubject || '').trim().toLowerCase();
    const subj =
      (subjNeedle
        ? subjects.find(
            (s) =>
              s.name.toLowerCase() === subjNeedle ||
              s.name.toLowerCase().includes(subjNeedle) ||
              subjNeedle.includes(s.name.toLowerCase()),
          )
        : undefined) || subjects[0];

    if (!subj) {
      showToast('Create at least one Subject first', 'error');
      return;
    }

    const chapNeedle = (rev.detectedChapter || '').trim().toLowerCase();
    const matchedChap = chapNeedle
      ? chapters.find(
          (c) =>
            c.subjectId === subj.id &&
            (c.title.toLowerCase() === chapNeedle ||
              c.title.toLowerCase().includes(chapNeedle) ||
              chapNeedle.includes(c.title.toLowerCase())),
        )
      : undefined;
    const chapterLabel = matchedChap
      ? `Ch ${matchedChap.chapterNumber}: ${matchedChap.title}`.slice(0, BLUEPRINT_LIMITS.chapterTitle)
      : (rev.detectedChapter || '').slice(0, BLUEPRINT_LIMITS.chapterTitle);
    const cleanTitle = (rev.fileName.replace(/\.[^.]+$/, '') || rev.fileName).slice(
      0,
      BLUEPRINT_LIMITS.materialTitle,
    );

    setBusy(true);
    try {
      if (
        rev.detectedCategory === 'book' ||
        rev.detectedCategory === 'note' ||
        rev.detectedCategory === 'past_paper'
      ) {
        const dup = findDuplicateMaterial(materials, {
          category: rev.detectedCategory,
          subjectId: subj.id,
          title: cleanTitle,
          fileName: rev.fileName,
          fileSize: rev.fileSize,
        });
        if (dup) {
          showToast('Duplicate Blocked', 'error', `"${dup.title}" is already published.`);
          return;
        }

        await addDoc(collection(db, 'materials'), {
          category: rev.detectedCategory,
          title: cleanTitle,
          subjectId: subj.id,
          subjectName: subj.name.slice(0, BLUEPRINT_LIMITS.subjectName),
          chapterId: matchedChap?.id || '',
          chapterName: chapterLabel,
          description: (rev.summary || '').slice(0, BLUEPRINT_LIMITS.materialDescription),
          fileUrl: rev.fileUrl || '',
          fileName: rev.fileName.slice(0, BLUEPRINT_LIMITS.fileName),
          fileType: rev.fileType,
          fileSize: rev.fileSize || 0,
          examYear: (rev.detectedYear || '').slice(0, BLUEPRINT_LIMITS.examYear),
          storageProvider: rev.storageProvider,
          status: 'published',
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else if (rev.detectedCategory === 'mcq') {
        if (rev.extractedMcqs.length === 0) {
          showToast('No MCQs to Publish', 'error', 'This queued item has 0 extracted MCQs.');
          return;
        }
        for (const m of rev.extractedMcqs.slice(0, 100)) {
          if (findDuplicateMcq(mcqs, subj.id, m.question)) continue;
          await addDoc(collection(db, 'mcqs'), {
            subjectId: subj.id,
            subjectName: subj.name.slice(0, BLUEPRINT_LIMITS.subjectName),
            chapterId: matchedChap?.id || '',
            chapterName: (m.suggestedChapter || chapterLabel).slice(
              0,
              BLUEPRINT_LIMITS.chapterTitle,
            ),
            question: m.question.slice(0, BLUEPRINT_LIMITS.mcqQuestion),
            options: [
              (m.options[0] || 'A').slice(0, BLUEPRINT_LIMITS.mcqOption),
              (m.options[1] || 'B').slice(0, BLUEPRINT_LIMITS.mcqOption),
              (m.options[2] || 'C').slice(0, BLUEPRINT_LIMITS.mcqOption),
              (m.options[3] || 'D').slice(0, BLUEPRINT_LIMITS.mcqOption),
            ],
            correctIndex: m.correctIndex,
            answerStatus: m.correctIndex >= 0 ? 'verified' : 'needs_review',
            explanation: (m.explanation || '').slice(0, BLUEPRINT_LIMITS.mcqExplanation),
            sourceFileUrl: rev.fileUrl || '',
            sourceFileName: rev.fileName.slice(0, BLUEPRINT_LIMITS.fileName),
            status: 'published',
            createdBy: user.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } else if (rev.detectedCategory === 'test') {
        const dupTest = findDuplicateTest(tests, {
          subjectId: subj.id,
          title: cleanTitle,
          sourceFileName: rev.fileName,
        });
        if (dupTest) {
          showToast('Duplicate Blocked', 'error', `Test "${dupTest.title}" already exists.`);
          return;
        }
        const testMcqs = rev.extractedMcqs.slice(0, 100).map((m) => ({
          question: m.question,
          options: m.options,
          correctIndex: m.correctIndex,
          explanation: m.explanation,
          marks: 1,
          needsReview: m.correctIndex === -1,
        }));
        const totalMarks = Math.max(
          1,
          testMcqs.length +
            rev.extractedShortQuestions.reduce((s, q) => s + (q.marks || 2), 0) +
            rev.extractedLongQuestions.reduce((s, q) => s + (q.marks || 5), 0),
        );
        await addDoc(collection(db, 'tests'), {
          title: cleanTitle,
          subjectId: subj.id,
          subjectName: subj.name.slice(0, BLUEPRINT_LIMITS.subjectName),
          chapterId: matchedChap?.id || '',
          chapterName: chapterLabel,
          durationMinutes: 30,
          totalMarks,
          mcqs: testMcqs,
          shortQuestions: rev.extractedShortQuestions.slice(0, 100),
          longQuestions: rev.extractedLongQuestions.slice(0, 50),
          sourceFileUrl: rev.fileUrl || '',
          sourceFileName: rev.fileName.slice(0, BLUEPRINT_LIMITS.fileName),
          status: 'published',
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      await updateDoc(doc(db, 'aiReviews', rev.id), {
        reviewStatus: 'approved',
        updatedAt: serverTimestamp(),
      });
      showToast('Approved & Published', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `aiReviews/${rev.id}`);
    } finally {
      setBusy(false);
    }
  };

  const handleRejectReview = async (rev: AIReviewItem) => {
    try {
      await updateDoc(doc(db, 'aiReviews', rev.id), {
        reviewStatus: 'rejected',
        updatedAt: serverTimestamp(),
      });
      showToast('AI suggestion rejected', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `aiReviews/${rev.id}`);
    }
  };

  const handleDeleteMaterial = async (m: Material) => {
    try {
      await deleteDoc(doc(db, 'materials', m.id));
      if (m.storageProvider === 'server' && m.fileUrl?.startsWith('/api/files/')) {
        const fname = m.fileUrl.split('?')[0].split('/').pop();
        const token = await getIdToken();
        if (fname && token) {
          await apiFetchJson(`/api/files/${encodeURIComponent(fname)}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          });
        }
      }
      showToast('Material deleted', 'info');
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `materials/${m.id}`);
    }
  };

  const handleSaveMaterialEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMaterial) return;
    try {
      await updateDoc(doc(db, 'materials', editingMaterial.id), {
        title: editTitle.trim().slice(0, BLUEPRINT_LIMITS.materialTitle),
        status: editStatus,
        updatedAt: serverTimestamp(),
      });
      setEditingMaterial(null);
      showToast('Material updated', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `materials/${editingMaterial.id}`);
    }
  };

  const handleAddAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAdminUid.trim() || !newAdminEmail.trim()) return;
    try {
      await setDoc(doc(db, 'admins', newAdminUid.trim()), {
        uid: newAdminUid.trim(),
        email: newAdminEmail.trim(),
        displayName: (newAdminName.trim() || newAdminEmail.trim()).slice(0, 120),
        addedBy: user.uid,
        createdAt: serverTimestamp(),
      });
      setNewAdminUid('');
      setNewAdminEmail('');
      setNewAdminName('');
      showToast('Admin added', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `admins/${newAdminUid}`);
    }
  };

  const pendingReviews = aiReviews.filter((r) => r.reviewStatus === 'pending');
  const flaggedMcqs = mcqs.filter((m) => m.answerStatus === 'needs_review');

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
            Admin Console
          </h1>
          <p className="text-sm text-slate-500 dark:text-violet-300/75">
            Manage curriculum subjects, chapters, AI review queue, and all published resources
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('zarha_ai')}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold shrink-0"
        >
          <Sparkles className="w-4 h-4" />
          <span>Upload with Zarha AI</span>
        </button>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 p-1 rounded-xl bg-slate-200/70 dark:bg-[#150F29] w-fit">
        {[
          { id: 'reviews', label: `AI Reviews (${pendingReviews.length})` },
          { id: 'curriculum', label: `Subjects & Chapters (${subjects.length})` },
          { id: 'content', label: `All Content (${materials.length + mcqs.length + tests.length})` },
          { id: 'admins', label: 'Admins' },
          { id: 'adsense', label: 'Google AdSense' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id as typeof activeTab)}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === t.id
                ? 'bg-violet-600 text-white'
                : 'text-slate-600 dark:text-violet-300'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab 1: AI Reviews & Flagged MCQs */}
      {activeTab === 'reviews' && (
        <div className="space-y-4">
          {pendingReviews.length === 0 && flaggedMcqs.length === 0 ? (
            <div className="glass-card rounded-2xl p-8 text-center space-y-2">
              <CheckCircle2 className="w-9 h-9 mx-auto text-emerald-400" />
              <p className="text-sm font-semibold">All AI suggestions reviewed</p>
              <p className="text-xs text-slate-500 dark:text-violet-300/75">
                Files saved to the review queue from Zarha AI or MCQs needing answer verification will appear here.
              </p>
            </div>
          ) : (
            <>
              {pendingReviews.map((rev) => (
                <div key={rev.id} className="glass-card rounded-2xl p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-xs text-violet-500 font-semibold uppercase">
                        {rev.detectedCategory} · {rev.confidence} confidence
                      </p>
                      <h3 className="text-base font-bold">{rev.fileName}</h3>
                      <p className="text-xs text-slate-500 dark:text-violet-300/75">
                        Subject: {rev.detectedSubject || 'Unassigned'} · Chapter:{' '}
                        {rev.detectedChapter || 'General'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleRejectReview(rev)}
                        className="px-3.5 py-2 rounded-xl text-xs font-semibold text-rose-500 hover:bg-rose-500/10"
                      >
                        Reject
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleApproveReview(rev)}
                        className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold"
                      >
                        Approve &amp; Publish
                      </button>
                    </div>
                  </div>
                  {rev.summary && (
                    <p className="text-xs text-slate-600 dark:text-violet-200/80">{rev.summary}</p>
                  )}
                </div>
              ))}

              {flaggedMcqs.length > 0 && (
                <div className="glass-card rounded-2xl p-5 space-y-3">
                  <h3 className="text-sm font-bold text-amber-500">
                    MCQs Flagged for Answer Verification ({flaggedMcqs.length})
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-violet-300/75">
                    Open the MCQs section to verify the answer keys directly on each flagged question.
                  </p>
                  <button
                    type="button"
                    onClick={() => onNavigate('mcqs')}
                    className="btn-outline-animated px-4 py-2 rounded-xl text-xs font-semibold"
                  >
                    Go to MCQs Section
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Tab 2: Curriculum (Subjects & Chapters) */}
      {activeTab === 'curriculum' && (
        <div className="space-y-6">
          <div className="glass-card rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-bold">Quick Curriculum Setup</h2>
              <p className="text-xs text-slate-500 dark:text-violet-300/75">
                Populate standard Pharmacy Technician 2nd Year subjects (Pharmacology, Pharmaceutics II, Pharmacognosy, etc.)
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={handleInitStandardSubjects}
              className="btn-outline-animated inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold shrink-0"
            >
              <FolderPlus className="w-4 h-4" />
              <span>Initialize Standard Subjects</span>
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Add Subject */}
            <form onSubmit={handleCreateSubject} className="glass-card rounded-2xl p-5 space-y-3">
              <h3 className="text-base font-bold">Add Subject</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  required
                  value={subjName}
                  onChange={(e) => setSubjName(e.target.value)}
                  placeholder="Subject Name"
                  className="sm:col-span-2 px-3 py-2 rounded-xl bg-white/80 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                />
                <input
                  required
                  value={subjCode}
                  onChange={(e) => setSubjCode(e.target.value)}
                  placeholder="Code (PHAR-201)"
                  className="px-3 py-2 rounded-xl bg-white/80 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm font-mono"
                />
              </div>
              <input
                value={subjDesc}
                onChange={(e) => setSubjDesc(e.target.value)}
                placeholder="Short syllabus description..."
                className="w-full px-3 py-2 rounded-xl bg-white/80 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
              />
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 text-white text-xs font-semibold"
              >
                <Plus className="w-4 h-4" />
                <span>Add Subject</span>
              </button>
            </form>

            {/* Add Chapter */}
            <form onSubmit={handleCreateChapter} className="glass-card rounded-2xl p-5 space-y-3">
              <h3 className="text-base font-bold">Add Chapter</h3>
              <select
                required
                value={chapSubjId || subjects[0]?.id || ''}
                onChange={(e) => setChapSubjId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white/80 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={chapNum}
                  onChange={(e) => setChapNum(Number(e.target.value))}
                  placeholder="Ch #"
                  className="px-3 py-2 rounded-xl bg-white/80 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm font-mono"
                />
                <input
                  required
                  value={chapTitle}
                  onChange={(e) => setChapTitle(e.target.value)}
                  placeholder="Chapter Title"
                  className="sm:col-span-2 px-3 py-2 rounded-xl bg-white/80 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                />
              </div>
              <button
                type="submit"
                disabled={busy || subjects.length === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 disabled:opacity-50 text-white text-xs font-semibold"
              >
                <Plus className="w-4 h-4" />
                <span>Add Chapter</span>
              </button>
            </form>
          </div>

          {/* Subjects & Chapters List */}
          <div className="glass-card rounded-2xl p-5 space-y-3">
            <h3 className="text-base font-bold">Existing Subjects &amp; Chapters</h3>
            {subjects.map((s) => {
              const sChaps = chapters.filter((c) => c.subjectId === s.id);
              return (
                <div
                  key={s.id}
                  className="p-3.5 rounded-xl bg-white/60 dark:bg-[#0D0A1A]/60 border border-slate-200 dark:border-violet-500/15 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="font-mono text-xs text-violet-500 mr-2">{s.code}</span>
                      <span className="font-bold text-sm">{s.name}</span>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteDoc(doc(db, 'subjects', s.id));
                        showToast('Subject deleted', 'info');
                      }}
                      className="p-1.5 text-slate-400 hover:text-rose-500"
                      title="Delete subject"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  {sChaps.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {sChaps.map((c) => (
                        <span
                          key={c.id}
                          className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-lg bg-violet-500/10"
                        >
                          <span>
                            Ch {c.chapterNumber}: {c.title}
                          </span>
                          <button
                            type="button"
                            onClick={async () => {
                              await deleteDoc(doc(db, 'chapters', c.id));
                              showToast('Chapter deleted', 'info');
                            }}
                            className="text-rose-400 hover:text-rose-300"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Tab 3: Manage All Uploaded Content */}
      {activeTab === 'content' && (() => {
        const q = contentSearch.trim().toLowerCase();
        const filteredMaterials = materials.filter(
          (m) =>
            !q ||
            m.title.toLowerCase().includes(q) ||
            m.subjectName.toLowerCase().includes(q) ||
            (m.fileName || '').toLowerCase().includes(q) ||
            m.category.toLowerCase().includes(q),
        );
        const filteredTests = tests.filter(
          (t) =>
            !q ||
            t.title.toLowerCase().includes(q) ||
            t.subjectName.toLowerCase().includes(q) ||
            (t.sourceFileName || '').toLowerCase().includes(q),
        );
        const filteredMcqs = mcqs.filter(
          (item) =>
            !q ||
            item.question.toLowerCase().includes(q) ||
            item.subjectName.toLowerCase().includes(q) ||
            (item.sourceFileName || '').toLowerCase().includes(q),
        );

        return (
          <div className="space-y-4">
            <div className="glass-card rounded-2xl p-3">
              <input
                type="search"
                value={contentSearch}
                onChange={(e) => setContentSearch(e.target.value)}
                placeholder="Search uploaded books, notes, past papers, tests, or MCQs..."
                className="w-full px-3.5 py-2 rounded-xl bg-white/80 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
              />
            </div>

            {editingMaterial && (
              <form
                onSubmit={handleSaveMaterialEdit}
                className="glass-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-end gap-3 border-violet-500/40"
              >
                <div className="flex-1">
                  <label className="block text-xs font-semibold mb-1">Edit Title</label>
                  <input
                    required
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Visibility</label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as typeof editStatus)}
                    className="px-3 py-2 rounded-xl bg-white dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                  >
                    <option value="published">Published</option>
                    <option value="pending_review">Pending Review</option>
                    <option value="rejected">Hidden / Rejected</option>
                  </select>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingMaterial(null)}
                    className="px-3 py-2 rounded-xl text-xs font-semibold text-slate-500"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-violet-600 text-white text-xs font-semibold"
                  >
                    Save
                  </button>
                </div>
              </form>
            )}

            <div className="glass-card rounded-2xl p-5 space-y-3">
              <h3 className="text-base font-bold">
                Books, Notes &amp; Past Papers ({filteredMaterials.length})
              </h3>
              <div className="divide-y divide-slate-200/70 dark:divide-violet-500/15">
                {filteredMaterials.map((m) => (
                  <div key={m.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">{m.title}</p>
                      <p className="text-xs text-slate-500 dark:text-violet-300/75 truncate">
                        {m.category} · {m.subjectName}
                        {m.chapterName ? ` · ${m.chapterName}` : ''}
                        {m.fileName ? ` · ${m.fileName}` : ''} · {m.status}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingMaterial(m);
                          setEditTitle(m.title);
                          setEditStatus(m.status);
                        }}
                        className="p-2 rounded-lg text-violet-400 hover:bg-violet-500/10"
                        title="Edit material"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteMaterial(m)}
                        className="p-2 rounded-lg text-rose-400 hover:bg-rose-500/10"
                        title="Delete material"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="glass-card rounded-2xl p-5 space-y-3">
              <h3 className="text-base font-bold">
                Tests ({filteredTests.length}) &amp; MCQs ({filteredMcqs.length})
              </h3>
              <div className="divide-y divide-slate-200/70 dark:divide-violet-500/15">
                {filteredTests.map((t) => (
                  <div key={t.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">{t.title}</p>
                      <p className="text-xs text-slate-500 dark:text-violet-300/75 truncate">
                        Test · {t.subjectName} · {t.totalMarks} marks
                        {t.sourceFileName ? ` · ${t.sourceFileName}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await deleteDoc(doc(db, 'tests', t.id));
                          if (t.sourceFileUrl?.startsWith('/api/files/')) {
                            const fname = t.sourceFileUrl.split('?')[0].split('/').pop();
                            const token = await getIdToken();
                            if (fname && token) {
                              await apiFetchJson(`/api/files/${encodeURIComponent(fname)}`, {
                                method: 'DELETE',
                                headers: { Authorization: `Bearer ${token}` },
                              });
                            }
                          }
                          showToast('Test deleted', 'info');
                        } catch (err) {
                          handleFirestoreError(err, OperationType.DELETE, `tests/${t.id}`);
                        }
                      }}
                      className="p-2 rounded-lg text-rose-400 hover:bg-rose-500/10"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
                {filteredMcqs.slice(0, 50).map((qItem) => (
                  <div key={qItem.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-medium truncate">{qItem.question}</p>
                      <p className="text-[11px] text-slate-500 dark:text-violet-300/75 truncate">
                        MCQ · {qItem.subjectName} · {qItem.answerStatus}
                        {qItem.sourceFileName ? ` · ${qItem.sourceFileName}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await deleteDoc(doc(db, 'mcqs', qItem.id));
                          showToast('MCQ deleted', 'info');
                        } catch (err) {
                          handleFirestoreError(err, OperationType.DELETE, `mcqs/${qItem.id}`);
                        }
                      }}
                      className="p-2 rounded-lg text-rose-400 hover:bg-rose-500/10"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Tab 4: Admins Management */}
      {activeTab === 'admins' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form onSubmit={handleAddAdmin} className="glass-card rounded-2xl p-5 space-y-3">
            <h3 className="text-base font-bold">Authorize Additional Admin</h3>
            <input
              required
              value={newAdminUid}
              onChange={(e) => setNewAdminUid(e.target.value)}
              placeholder="Firebase User UID"
              className="w-full px-3 py-2 rounded-xl bg-white/80 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm font-mono"
            />
            <input
              required
              type="email"
              value={newAdminEmail}
              onChange={(e) => setNewAdminEmail(e.target.value)}
              placeholder="Admin Google Email"
              className="w-full px-3 py-2 rounded-xl bg-white/80 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
            />
            <input
              value={newAdminName}
              onChange={(e) => setNewAdminName(e.target.value)}
              placeholder="Display Name"
              className="w-full px-3 py-2 rounded-xl bg-white/80 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-violet-600 text-white text-xs font-semibold"
            >
              <UserPlus className="w-4 h-4" />
              <span>Grant Admin Role</span>
            </button>
          </form>

          <div className="glass-card rounded-2xl p-5 space-y-3">
            <h3 className="text-base font-bold">Authorized Admins</h3>
            <div className="p-3 rounded-xl bg-violet-500/10 text-xs space-y-0.5">
              <p className="font-semibold">Primary Owner Admin</p>
              <p className="font-mono">{BOOTSTRAPPED_ADMIN_EMAIL}</p>
            </div>
            {admins.map((a) => (
              <div
                key={a.id}
                className="flex items-center justify-between p-3 rounded-xl bg-white/60 dark:bg-[#0D0A1A]/60 text-xs"
              >
                <div>
                  <p className="font-semibold">{a.displayName}</p>
                  <p className="font-mono text-slate-500">{a.email}</p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await deleteDoc(doc(db, 'admins', a.id));
                    showToast('Admin access revoked', 'info');
                  }}
                  className="text-rose-400 hover:underline"
                >
                  Revoke
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tab 5: Google AdSense Configuration */}
      {activeTab === 'adsense' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              try {
                await saveAdSenseSettings({
                  publisherId: pubId,
                  isApproved: adApproved,
                  dashboardSlotId: dashSlot,
                  librarySlotId: libSlot,
                  archiveSlotId: archSlot,
                });
                showToast(
                  'AdSense Settings Saved',
                  'success',
                  adApproved
                    ? 'Official AdSense script and approved ad slots are active.'
                    : 'Settings saved. Ad scripts remain disabled until marked approved.',
                );
              } catch (err) {
                const msg = err instanceof Error ? err.message : 'Failed to save AdSense settings';
                showToast('AdSense Validation Error', 'error', msg);
              } finally {
                setBusy(false);
              }
            }}
            className="glass-card rounded-2xl p-5 space-y-4"
          >
            <div className="flex items-center gap-2.5">
              <Megaphone className="w-5 h-5 text-violet-500" />
              <div>
                <h3 className="text-base font-bold">Google AdSense Publisher Settings</h3>
                <p className="text-xs text-slate-500 dark:text-violet-300/75">
                  Configure your Publisher ID and responsive ad unit slot IDs
                </p>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">
                Publisher ID (ca-pub-XXXXXXXXXXXXXXXX)
              </label>
              <input
                type="text"
                value={pubId}
                onChange={(e) => setPubId(e.target.value)}
                placeholder="ca-pub-1234567890123456"
                className="w-full px-3.5 py-2.5 rounded-xl bg-white/80 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm font-mono"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Dashboard Slot ID</label>
                <input
                  type="text"
                  value={dashSlot}
                  onChange={(e) => setDashSlot(e.target.value)}
                  placeholder="1234567890"
                  className="w-full px-3 py-2 rounded-xl bg-white/80 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Books/Notes Slot ID</label>
                <input
                  type="text"
                  value={libSlot}
                  onChange={(e) => setLibSlot(e.target.value)}
                  placeholder="2345678901"
                  className="w-full px-3 py-2 rounded-xl bg-white/80 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Past Papers Slot ID</label>
                <input
                  type="text"
                  value={archSlot}
                  onChange={(e) => setArchSlot(e.target.value)}
                  placeholder="3456789012"
                  className="w-full px-3 py-2 rounded-xl bg-white/80 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-xs font-mono"
                />
              </div>
            </div>

            <label className="flex items-start gap-3 p-3.5 rounded-xl bg-violet-500/10 border border-violet-500/25 cursor-pointer">
              <input
                type="checkbox"
                checked={adApproved}
                onChange={(e) => setAdApproved(e.target.checked)}
                className="mt-0.5 rounded border-violet-400 text-violet-600 focus:ring-violet-500"
              />
              <span className="text-xs leading-relaxed">
                <strong className="block text-slate-900 dark:text-white">
                  My site has been manually approved by Google AdSense
                </strong>
                Only enable this after Google AdSense reviews and approves your domain. When unchecked, no AdSense script or ad container is injected into the page.
              </span>
            </label>

            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-semibold"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{busy ? 'Saving...' : 'Save AdSense Settings'}</span>
            </button>
          </form>

          <div className="glass-card rounded-2xl p-5 space-y-3 text-xs sm:text-sm text-slate-600 dark:text-violet-200/80">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              AdSense Readiness &amp; Compliance
            </h3>
            <div className="p-3 rounded-xl bg-slate-100 dark:bg-[#0D0A1A] font-mono text-xs space-y-1">
              <p>
                Delivery Status:{' '}
                <span className={isAdSenseActive ? 'text-emerald-500 font-semibold' : 'text-amber-500 font-semibold'}>
                  {isAdSenseActive ? 'Active (Approved & Valid ID)' : 'Inactive (Pending Approval / ID)'}
                </span>
              </p>
              <p>ads.txt Endpoint: /ads.txt</p>
            </div>
            <ul className="space-y-2 list-disc list-inside text-xs">
              <li>
                No fake ads or simulated ad banners are ever rendered. Slots stay hidden until both Publisher ID and approval are verified.
              </li>
              <li>
                Ad slots are placed exclusively in spaced footer zones on Dashboard, Books, Notes, and Past Papers—never inside active MCQs, timed tests, or navigation controls.
              </li>
              <li>
                To serve <code className="font-mono">/ads.txt</code> automatically, also set{' '}
                <code className="font-mono">ADSENSE_PUBLISHER_ID</code> in your server environment secrets to match your <code className="font-mono">ca-pub-...</code> ID.
              </li>
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
