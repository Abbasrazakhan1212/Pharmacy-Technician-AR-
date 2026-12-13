import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import {
  Bot,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  Eye,
  History,
  Loader2,
  Play,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { saveLocalAttempt } from '../hooks/usePortalData';
import { findDuplicateTest } from '../lib/duplicateCheck';
import { downloadFileByUrl } from '../lib/fileDownload';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  BLUEPRINT_LIMITS,
  type Chapter,
  type Material,
  type NavSection,
  type Subject,
  type TestPaper,
  type UserAttempt,
} from '../types';

interface TestsViewProps {
  tests: TestPaper[];
  subjects: Subject[];
  chapters: Chapter[];
  attempts: UserAttempt[];
  initialSubjectId?: string;
  initialChapterId?: string;
  onRefreshLocalAttempts: () => void;
  onNavigate: (section: NavSection) => void;
  onOpenMaterial?: (material: Material) => void;
}

const LETTERS = ['A', 'B', 'C', 'D'];

export function TestsView({
  tests,
  subjects,
  chapters,
  attempts,
  initialSubjectId,
  initialChapterId,
  onRefreshLocalAttempts,
  onNavigate,
  onOpenMaterial,
}: TestsViewProps) {
  const { user, isAdmin } = useAuth();
  const { showToast } = useToast();

  const [search, setSearch] = useState('');
  const [subjectFilter, setSubjectFilter] = useState(initialSubjectId || 'all');
  const [chapterFilter, setChapterFilter] = useState(initialChapterId || 'all');
  const [activeTest, setActiveTest] = useState<TestPaper | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [mcqAnswers, setMcqAnswers] = useState<Record<number, number>>({});
  const [shortAnswers, setShortAnswers] = useState<Record<number, string>>({});
  const [longAnswers, setLongAnswers] = useState<Record<number, string>>({});
  const [submitted, setSubmitted] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [downloadingTestId, setDownloadingTestId] = useState<string | null>(null);

  // Admin manual test creator
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [title, setTitle] = useState('');
  const [subjectId, setSubjectId] = useState(subjects[0]?.id || '');
  const [chapterId, setChapterId] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [shortText, setShortText] = useState('');
  const [longText, setLongText] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setSubjectFilter(initialSubjectId || 'all');
    setChapterFilter(initialChapterId || 'all');
  }, [initialSubjectId, initialChapterId]);

  useEffect(() => {
    if (!subjectId && subjects[0]) {
      setSubjectId(subjects[0].id);
    }
  }, [subjects, subjectId]);

  const visibleTests = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tests
      .filter((t) => t.status === 'published' || isAdmin)
      .filter((t) => subjectFilter === 'all' || t.subjectId === subjectFilter)
      .filter((t) => chapterFilter === 'all' || t.chapterId === chapterFilter)
      .filter(
        (t) =>
          !q ||
          t.title.toLowerCase().includes(q) ||
          t.subjectName.toLowerCase().includes(q) ||
          (t.chapterName || '').toLowerCase().includes(q) ||
          (t.sourceFileName || '').toLowerCase().includes(q),
      );
  }, [tests, isAdmin, subjectFilter, chapterFilter, search]);

  const totalAccessibleTests = useMemo(
    () => tests.filter((t) => t.status === 'published' || isAdmin).length,
    [tests, isAdmin],
  );

  const filterChapters = useMemo(
    () => chapters.filter((c) => subjectFilter === 'all' || c.subjectId === subjectFilter),
    [chapters, subjectFilter],
  );

  const testHistory = useMemo(
    () => attempts.filter((a) => a.attemptType === 'online_test'),
    [attempts],
  );

  const formChapters = useMemo(
    () => chapters.filter((c) => c.subjectId === (subjectId || subjects[0]?.id)),
    [chapters, subjectId, subjects],
  );

  const handleSubmitTest = useCallback(async () => {
    if (!activeTest || submitted) return;
    setSubmitted(true);

    let mcqScore = 0;
    let mcqTotalMarks = 0;
    let correctCount = 0;
    let wrongCount = 0;
    let unansweredCount = 0;

    activeTest.mcqs.forEach((m, idx) => {
      const marks = m.marks || 1;
      if (m.correctIndex >= 0) {
        mcqTotalMarks += marks;
        const picked = mcqAnswers[idx];
        if (picked === undefined) {
          unansweredCount += 1;
        } else if (picked === m.correctIndex) {
          correctCount += 1;
          mcqScore += marks;
        } else {
          wrongCount += 1;
        }
      }
    });

    const totalBaseline = mcqTotalMarks > 0 ? mcqTotalMarks : activeTest.totalMarks || 1;
    const percentage = Math.min(100, Math.round((mcqScore / totalBaseline) * 100));
    const elapsedSeconds = Math.max(1, activeTest.durationMinutes * 60 - secondsLeft);

    const attemptPayload: Omit<UserAttempt, 'id'> = {
      userId: user?.uid || 'guest',
      attemptType: 'online_test',
      testId: activeTest.id,
      title: activeTest.title.slice(0, BLUEPRINT_LIMITS.materialTitle),
      subjectName: activeTest.subjectName.slice(0, BLUEPRINT_LIMITS.subjectName),
      chapterName: (activeTest.chapterName || '').slice(0, BLUEPRINT_LIMITS.chapterTitle),
      score: mcqScore,
      total: totalBaseline,
      percentage,
      durationSeconds: elapsedSeconds,
      correctCount,
      wrongCount,
      unansweredCount,
    };

    if (user && user.emailVerified) {
      const attPath = `users/${user.uid}/attempts`;
      try {
        await addDoc(collection(db, attPath), {
          ...attemptPayload,
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, attPath);
      }
    } else {
      saveLocalAttempt({
        ...attemptPayload,
        id: `local-test-${Date.now()}`,
        createdAt: new Date().toISOString(),
      });
      onRefreshLocalAttempts();
    }

    showToast(
      'Test submitted',
      'success',
      mcqTotalMarks > 0
        ? `Auto-graded MCQs: ${mcqScore}/${mcqTotalMarks} (${percentage}%)`
        : 'Review sample answers for short and long questions below.',
    );
  }, [activeTest, submitted, mcqAnswers, secondsLeft, user, onRefreshLocalAttempts, showToast]);

  // Countdown timer
  useEffect(() => {
    if (!activeTest || submitted) return;
    if (secondsLeft <= 0) {
      handleSubmitTest();
      return;
    }
    const timer = setInterval(() => {
      setSecondsLeft((prev) => prev - 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [activeTest, submitted, secondsLeft, handleSubmitTest]);

  const startTest = (test: TestPaper) => {
    setActiveTest(test);
    setSecondsLeft(Math.max(60, (test.durationMinutes || 30) * 60));
    setMcqAnswers({});
    setShortAnswers({});
    setLongAnswers({});
    setSubmitted(false);
  };

  const openTestSourcePdf = (t: TestPaper) => {
    if (!t.sourceFileUrl || !onOpenMaterial) return;
    onOpenMaterial({
      id: `test-source-${t.id}`,
      category: 'note',
      title: t.title,
      subjectId: t.subjectId,
      subjectName: t.subjectName,
      chapterId: t.chapterId || '',
      chapterName: t.chapterName || '',
      fileUrl: t.sourceFileUrl,
      fileName: t.sourceFileName || `${t.title}.pdf`,
      fileType: (t.sourceFileName || '').toLowerCase().endsWith('.pdf') ? 'application/pdf' : undefined,
      storageProvider: t.sourceFileUrl.startsWith('/api/files/') ? 'server' : 'firebase',
      status: t.status,
      createdBy: t.createdBy,
    });
  };

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const handleCreateManualTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isAdmin) return;
    const selectedSubject = subjects.find((s) => s.id === (subjectId || subjects[0]?.id));
    if (!selectedSubject) {
      showToast('Create a subject first', 'error');
      return;
    }

    const cleanTitle = title.trim().slice(0, BLUEPRINT_LIMITS.materialTitle);
    const duplicate = findDuplicateTest(tests, {
      subjectId: selectedSubject.id,
      title: cleanTitle,
    });
    if (duplicate) {
      showToast('Duplicate Test Blocked', 'error', `A test named "${duplicate.title}" already exists.`);
      return;
    }

    const shortQuestions = shortText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((question) => ({ question, marks: 2, sampleAnswer: '' }));

    const longQuestions = longText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((question) => ({ question, marks: 5, sampleAnswer: '' }));

    const totalMarks =
      shortQuestions.reduce((sum, q) => sum + q.marks, 0) +
      longQuestions.reduce((sum, q) => sum + q.marks, 0);

    if (totalMarks === 0) {
      showToast('Add at least one short or long question', 'error');
      return;
    }

    setSaving(true);
    try {
      const selectedChapter = chapters.find((c) => c.id === chapterId);
      await addDoc(collection(db, 'tests'), {
        title: cleanTitle,
        subjectId: selectedSubject.id,
        subjectName: selectedSubject.name.slice(0, BLUEPRINT_LIMITS.subjectName),
        chapterId: selectedChapter?.id || '',
        chapterName: selectedChapter
          ? `Ch ${selectedChapter.chapterNumber}: ${selectedChapter.title}`.slice(0, BLUEPRINT_LIMITS.chapterTitle)
          : '',
        durationMinutes: Math.max(1, durationMinutes),
        totalMarks,
        mcqs: [],
        shortQuestions,
        longQuestions,
        status: 'published',
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast('Test paper published', 'success');
      setTitle('');
      setShortText('');
      setLongText('');
      setChapterId('');
      setShowCreateModal(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'tests');
    } finally {
      setSaving(false);
    }
  };

  // Active Timed Test Runner
  if (activeTest) {
    return (
      <div className="space-y-6">
        <div className="sticky top-14 lg:top-4 z-20 glass-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4 shadow-lg">
          <div className="min-w-0">
            <p className="text-xs text-violet-600 dark:text-violet-300 font-medium truncate">
              {activeTest.subjectName}
              {activeTest.chapterName ? ` · ${activeTest.chapterName}` : ''}
            </p>
            <h1 className="text-lg font-bold text-slate-900 dark:text-white truncate">
              {activeTest.title}
            </h1>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl font-mono text-sm font-bold tabular-nums ${
                secondsLeft <= 60 && !submitted
                  ? 'bg-rose-500/20 text-rose-500'
                  : 'bg-violet-500/15 text-violet-700 dark:text-violet-200'
              }`}
            >
              <Clock className="w-4 h-4" />
              <span>{submitted ? 'Submitted' : formatTimer(secondsLeft)}</span>
            </div>
            <button
              type="button"
              onClick={() => setActiveTest(null)}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-violet-200 hover:bg-violet-500/10"
            >
              Exit Test
            </button>
          </div>
        </div>

        {/* MCQs Section */}
        {activeTest.mcqs.length > 0 && (
          <section className="space-y-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Section A: Multiple Choice Questions ({activeTest.mcqs.length})
            </h2>
            {activeTest.mcqs.map((m, idx) => {
              const picked = mcqAnswers[idx];
              return (
                <div key={idx} className="glass-card rounded-2xl p-5 space-y-3">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    {idx + 1}. {m.question}{' '}
                    <span className="font-mono text-xs text-violet-400">({m.marks || 1} mark)</span>
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {m.options.map((opt, optIdx) => {
                      const isSelected = picked === optIdx;
                      const isCorrect = m.correctIndex === optIdx;
                      let cls =
                        'border-slate-200 dark:border-violet-500/20 bg-white/60 dark:bg-[#0D0A1A]/50';
                      if (submitted && m.correctIndex >= 0) {
                        if (isCorrect) cls = 'border-emerald-500 bg-emerald-500/15';
                        else if (isSelected) cls = 'border-rose-500 bg-rose-500/15';
                      } else if (isSelected) {
                        cls = 'border-violet-500 bg-violet-500/20';
                      }

                      return (
                        <button
                          key={optIdx}
                          type="button"
                          disabled={submitted}
                          onClick={() => setMcqAnswers((prev) => ({ ...prev, [idx]: optIdx }))}
                          className={`flex items-center gap-3 px-4 py-2.5 rounded-xl border text-left text-sm min-h-[44px] ${cls}`}
                        >
                          <span className="font-mono text-xs font-bold">{LETTERS[optIdx]}.</span>
                          <span>{opt}</span>
                        </button>
                      );
                    })}
                  </div>
                  {submitted && m.explanation && (
                    <p className="text-xs text-slate-600 dark:text-violet-200/80">
                      <span className="font-semibold">Answer Note:</span> {m.explanation}
                    </p>
                  )}
                </div>
              );
            })}
          </section>
        )}

        {/* Short Questions Section */}
        {activeTest.shortQuestions.length > 0 && (
          <section className="space-y-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Section B: Short Questions ({activeTest.shortQuestions.length})
            </h2>
            {activeTest.shortQuestions.map((sq, idx) => (
              <div key={idx} className="glass-card rounded-2xl p-5 space-y-3">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  {idx + 1}. {sq.question}{' '}
                  <span className="font-mono text-xs text-violet-400">({sq.marks} marks)</span>
                </p>
                <textarea
                  rows={3}
                  disabled={submitted}
                  value={shortAnswers[idx] || ''}
                  onChange={(e) => setShortAnswers((prev) => ({ ...prev, [idx]: e.target.value }))}
                  placeholder="Write your concise answer here..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white/80 dark:bg-[#0D0A1A]/70 border border-slate-200 dark:border-violet-500/20 text-sm"
                />
                {submitted && sq.sampleAnswer && (
                  <div className="p-3 rounded-xl bg-emerald-500/10 text-xs text-emerald-900 dark:text-emerald-100">
                    <span className="font-semibold">Sample Key: </span>
                    {sq.sampleAnswer}
                  </div>
                )}
              </div>
            ))}
          </section>
        )}

        {/* Long Questions Section */}
        {activeTest.longQuestions.length > 0 && (
          <section className="space-y-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Section C: Long Questions ({activeTest.longQuestions.length})
            </h2>
            {activeTest.longQuestions.map((lq, idx) => (
              <div key={idx} className="glass-card rounded-2xl p-5 space-y-3">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  {idx + 1}. {lq.question}{' '}
                  <span className="font-mono text-xs text-violet-400">({lq.marks} marks)</span>
                </p>
                <textarea
                  rows={5}
                  disabled={submitted}
                  value={longAnswers[idx] || ''}
                  onChange={(e) => setLongAnswers((prev) => ({ ...prev, [idx]: e.target.value }))}
                  placeholder="Write your detailed answer here..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white/80 dark:bg-[#0D0A1A]/70 border border-slate-200 dark:border-violet-500/20 text-sm"
                />
                {submitted && lq.sampleAnswer && (
                  <div className="p-3 rounded-xl bg-emerald-500/10 text-xs text-emerald-900 dark:text-emerald-100">
                    <span className="font-semibold">Key Points: </span>
                    {lq.sampleAnswer}
                  </div>
                )}
              </div>
            ))}
          </section>
        )}

        {!submitted ? (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleSubmitTest}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold shadow-lg shadow-violet-600/25"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Submit Test</span>
            </button>
          </div>
        ) : (
          <div className="glass-card rounded-2xl p-5 flex items-center justify-between gap-4 border-emerald-500/40">
            <div>
              <h3 className="text-base font-bold text-emerald-500">Test Attempt Recorded</h3>
              <p className="text-xs text-slate-600 dark:text-violet-200/80">
                Your MCQ score and completion time have been saved to Test History.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveTest(null)}
              className="btn-outline-animated px-4 py-2 rounded-xl text-xs font-semibold"
            >
              Back to Tests
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
              Online Tests &amp; Assessments
            </h1>
            <span className="px-2.5 py-1 rounded-lg bg-violet-500/15 text-violet-700 dark:text-violet-200 font-mono text-xs font-semibold tabular-nums">
              {visibleTests.length}
              {visibleTests.length !== totalAccessibleTests ? ` / ${totalAccessibleTests}` : ''} Tests
            </span>
          </div>
          <p className="text-sm text-slate-500 dark:text-violet-300/75 mt-1">
            Timed exams combining MCQs, short questions, and long questions with test history
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="btn-outline-animated inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold"
          >
            <History className="w-4 h-4" />
            <span>{showHistory ? 'Show Tests' : `History (${testHistory.length})`}</span>
          </button>
          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => onNavigate('zarha_ai')}
                className="btn-outline-animated inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold"
              >
                <Bot className="w-4 h-4" />
                <span>Extract Test PDF</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!subjectId && subjects[0]) setSubjectId(subjects[0].id);
                  setShowCreateModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold"
              >
                <Plus className="w-4 h-4" />
                <span>Create Test</span>
              </button>
            </>
          )}
        </div>
      </div>

      {showHistory ? (
        <div className="glass-card rounded-2xl p-5 space-y-3">
          <h2 className="text-base font-bold">Test Attempt History</h2>
          {testHistory.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-violet-300/75 py-4 text-center">
              No completed tests yet.
            </p>
          ) : (
            <div className="divide-y divide-slate-200/70 dark:divide-violet-500/15">
              {testHistory.map((item) => (
                <div
                  key={item.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <p className="text-sm font-semibold">{item.title}</p>
                    <p className="text-xs text-slate-500 dark:text-violet-300/75">
                      {item.subjectName}
                    </p>
                  </div>
                  <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
                    <span>
                      {item.score}/{item.total}
                    </span>
                    <span className="font-bold text-violet-500">{item.percentage}%</span>
                    <span className="text-slate-400">{item.durationSeconds}s</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="glass-card rounded-2xl p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search tests by title, subject, or file..."
                className="w-full pl-10 pr-3 py-2.5 rounded-xl bg-white/80 dark:bg-[#0D0A1A]/70 border border-slate-200 dark:border-violet-500/20 text-sm"
              />
            </div>
            <select
              value={subjectFilter}
              onChange={(e) => {
                setSubjectFilter(e.target.value);
                setChapterFilter('all');
              }}
              aria-label="Filter tests by subject"
              className="px-3.5 py-2.5 rounded-xl bg-white/80 dark:bg-[#0D0A1A]/70 border border-slate-200 dark:border-violet-500/20 text-sm"
            >
              <option value="all">All Subjects</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <select
              value={chapterFilter}
              onChange={(e) => setChapterFilter(e.target.value)}
              aria-label="Filter tests by chapter"
              className="px-3.5 py-2.5 rounded-xl bg-white/80 dark:bg-[#0D0A1A]/70 border border-slate-200 dark:border-violet-500/20 text-sm"
            >
              <option value="all">All Chapters</option>
              {filterChapters.map((c) => (
                <option key={c.id} value={c.id}>
                  Ch {c.chapterNumber}: {c.title}
                </option>
              ))}
            </select>
          </div>

          {visibleTests.length === 0 ? (
            <div className="glass-card rounded-2xl p-10 text-center space-y-3">
              <ClipboardCheck className="w-10 h-10 mx-auto text-violet-400" />
              <h2 className="text-base font-semibold">No online tests published yet</h2>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-violet-300/75 max-w-md mx-auto">
                {isAdmin
                  ? 'Upload a test PDF to Zarha AI to separate MCQs, short questions, and long questions automatically.'
                  : 'Timed tests will appear here once published by the Admin.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {visibleTests.map((t) => (
                <article
                  key={t.id}
                  className="glass-card rounded-2xl p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs text-violet-600 dark:text-violet-300 font-medium truncate">
                        {t.subjectName}
                        {t.chapterName ? ` · ${t.chapterName}` : ''}
                      </p>
                      {t.status !== 'published' && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-700 dark:text-amber-300 text-[10px] font-bold uppercase shrink-0">
                          {t.status.replace('_', ' ')}
                        </span>
                      )}
                    </div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      {t.title}
                    </h3>
                    {t.sourceFileName && (
                      <p className="text-[11px] font-mono text-slate-500 dark:text-violet-300/80 truncate">
                        {t.sourceFileName}
                      </p>
                    )}
                    <p className="text-xs text-slate-500 dark:text-violet-200/75 font-mono tabular-nums">
                      {t.durationMinutes} min · {t.totalMarks} marks · {t.mcqs.length} MCQs ·{' '}
                      {t.shortQuestions.length} Short · {t.longQuestions.length} Long
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => startTest(t)}
                      className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold transition-colors"
                    >
                      <Play className="w-4 h-4" />
                      <span>Start Timed Test</span>
                    </button>
                    {t.sourceFileUrl && onOpenMaterial && (
                      <button
                        type="button"
                        onClick={() => openTestSourcePdf(t)}
                        aria-label={`Read source PDF for ${t.title}`}
                        title="Open Test PDF"
                        className="btn-outline-animated inline-flex items-center justify-center p-2.5 rounded-xl text-violet-700 dark:text-violet-200"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                    )}
                    {t.sourceFileUrl && (
                      <button
                        type="button"
                        disabled={downloadingTestId === t.id}
                        onClick={async () => {
                          if (!t.sourceFileUrl) return;
                          setDownloadingTestId(t.id);
                          try {
                            const saved = await downloadFileByUrl(
                              t.sourceFileUrl,
                              t.sourceFileName || t.title,
                              'application/pdf',
                              t.title,
                            );
                            showToast('Download started', 'success', saved);
                          } catch (err) {
                            showToast(
                              'Download Failed',
                              'error',
                              err instanceof Error ? err.message : 'Unable to download test PDF.',
                            );
                          } finally {
                            setDownloadingTestId(null);
                          }
                        }}
                        aria-label={`Download PDF for ${t.title}`}
                        title="Download Test PDF"
                        className="btn-outline-animated inline-flex items-center justify-center p-2.5 rounded-xl text-violet-700 dark:text-violet-200 disabled:opacity-50"
                      >
                        {downloadingTestId === t.id ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Download className="w-4 h-4" />
                        )}
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      )}

      {/* Manual Test Creator Modal */}
      {showCreateModal && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="glass-card w-full max-w-lg rounded-2xl p-6 space-y-4 bg-white dark:bg-[#150F29] max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">Create Online Test</h2>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-2 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateManualTest} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold mb-1">Test Title</label>
                  <input
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g., Pharmacology Unit 2 Assessment"
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Minutes</label>
                  <input
                    type="number"
                    min={1}
                    max={300}
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Subject</label>
                  <select
                    required
                    value={subjectId}
                    onChange={(e) => {
                      setSubjectId(e.target.value);
                      setChapterId('');
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                  >
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Chapter</label>
                  <select
                    value={chapterId}
                    onChange={(e) => setChapterId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                  >
                    <option value="">General</option>
                    {formChapters.map((c) => (
                      <option key={c.id} value={c.id}>
                        Ch {c.chapterNumber}: {c.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">
                  Short Questions (One per line, 2 marks each)
                </label>
                <textarea
                  rows={4}
                  value={shortText}
                  onChange={(e) => setShortText(e.target.value)}
                  placeholder="Define bioavailability.&#10;Write two uses of Atropine."
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">
                  Long Questions (One per line, 5 marks each)
                </label>
                <textarea
                  rows={3}
                  value={longText}
                  onChange={(e) => setLongText(e.target.value)}
                  placeholder="Explain the mechanism, uses, and adverse effects of Beta-blockers."
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-500"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2.5 rounded-xl bg-violet-600 text-white text-xs font-semibold"
                >
                  {saving ? 'Publishing...' : 'Publish Test'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
