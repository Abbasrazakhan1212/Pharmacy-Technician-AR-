import React, { useEffect, useMemo, useState } from 'react';
import { addDoc, collection, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  CheckSquare,
  Download,
  Eye,
  FileText,
  History,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  Shuffle,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { saveLocalAttempt } from '../hooks/usePortalData';
import { findDuplicateMcq } from '../lib/duplicateCheck';
import { downloadFileByUrl } from '../lib/fileDownload';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  BLUEPRINT_LIMITS,
  type Chapter,
  type Material,
  type MCQItem,
  type NavSection,
  type Subject,
  type UserAttempt,
} from '../types';

interface McqsViewProps {
  mcqs: MCQItem[];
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

export function McqsView({
  mcqs,
  subjects,
  chapters,
  attempts,
  initialSubjectId,
  initialChapterId,
  onRefreshLocalAttempts,
  onNavigate,
  onOpenMaterial,
}: McqsViewProps) {
  const { user, isAdmin } = useAuth();
  const { showToast } = useToast();

  const [search, setSearch] = useState('');
  const [subjectFilter, setSubjectFilter] = useState(initialSubjectId || 'all');
  const [chapterFilter, setChapterFilter] = useState(initialChapterId || 'all');
  const [mode, setMode] = useState<'practice' | 'quiz' | 'history'>('practice');
  const [quizCount, setQuizCount] = useState<number>(10);
  const [quizItems, setQuizItems] = useState<MCQItem[]>([]);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, number>>({});
  const [quizSubmitted, setQuizSubmitted] = useState(false);
  const [quizStartedAt, setQuizStartedAt] = useState<number>(Date.now());
  const [downloadingSourceUrl, setDownloadingSourceUrl] = useState<string | null>(null);

  // Admin add MCQ modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [newSubjectId, setNewSubjectId] = useState(subjects[0]?.id || '');
  const [newChapterId, setNewChapterId] = useState('');
  const [newQuestion, setNewQuestion] = useState('');
  const [optA, setOptA] = useState('');
  const [optB, setOptB] = useState('');
  const [optC, setOptC] = useState('');
  const [optD, setOptD] = useState('');
  const [correctIndex, setCorrectIndex] = useState<number>(0);
  const [explanation, setExplanation] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setSubjectFilter(initialSubjectId || 'all');
    setChapterFilter(initialChapterId || 'all');
  }, [initialSubjectId, initialChapterId]);

  useEffect(() => {
    if (!newSubjectId && subjects[0]) {
      setNewSubjectId(subjects[0].id);
    }
  }, [subjects, newSubjectId]);

  const visibleMcqs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return mcqs
      .filter((m) => m.status === 'published' || isAdmin)
      .filter((m) => subjectFilter === 'all' || m.subjectId === subjectFilter)
      .filter((m) => chapterFilter === 'all' || m.chapterId === chapterFilter)
      .filter(
        (m) =>
          !q ||
          m.question.toLowerCase().includes(q) ||
          m.subjectName.toLowerCase().includes(q) ||
          (m.chapterName || '').toLowerCase().includes(q) ||
          (m.sourceFileName || '').toLowerCase().includes(q) ||
          (m.explanation || '').toLowerCase().includes(q) ||
          m.options.some((opt) => opt.toLowerCase().includes(q)),
      );
  }, [mcqs, isAdmin, subjectFilter, chapterFilter, search]);

  const totalAccessibleMcqs = useMemo(
    () => mcqs.filter((m) => m.status === 'published' || isAdmin).length,
    [mcqs, isAdmin],
  );

  // Unique source MCQ PDFs linked to the currently visible MCQs
  const sourceDocuments = useMemo(() => {
    const map = new Map<
      string,
      {
        fileUrl: string;
        fileName: string;
        subjectId: string;
        subjectName: string;
        chapterId: string;
        chapterName: string;
        count: number;
      }
    >();
    visibleMcqs.forEach((m) => {
      if (!m.sourceFileUrl) return;
      const existing = map.get(m.sourceFileUrl);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(m.sourceFileUrl, {
          fileUrl: m.sourceFileUrl,
          fileName: m.sourceFileName || 'MCQ_Bank.pdf',
          subjectId: m.subjectId,
          subjectName: m.subjectName,
          chapterId: m.chapterId || '',
          chapterName: m.chapterName || '',
          count: 1,
        });
      }
    });
    return Array.from(map.values());
  }, [visibleMcqs]);

  const openSourcePdf = (docInfo: {
    fileUrl: string;
    fileName: string;
    subjectId: string;
    subjectName: string;
    chapterId: string;
    chapterName: string;
  }) => {
    if (!onOpenMaterial) return;
    onOpenMaterial({
      id: `mcq-source-${docInfo.fileName}`,
      category: 'note',
      title: docInfo.fileName.replace(/\.[^.]+$/, '') || 'MCQ Source PDF',
      subjectId: docInfo.subjectId,
      subjectName: docInfo.subjectName,
      chapterId: docInfo.chapterId,
      chapterName: docInfo.chapterName,
      fileUrl: docInfo.fileUrl,
      fileName: docInfo.fileName,
      fileType: docInfo.fileName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : undefined,
      storageProvider: docInfo.fileUrl.startsWith('/api/files/') ? 'server' : 'firebase',
      status: 'published',
      createdBy: '',
    });
  };

  const handleDownloadSourcePdf = async (fileUrl: string, fileName: string) => {
    setDownloadingSourceUrl(fileUrl);
    try {
      const saved = await downloadFileByUrl(fileUrl, fileName, 'application/pdf', fileName);
      showToast('Download started', 'success', saved);
    } catch (err) {
      showToast(
        'Download Failed',
        'error',
        err instanceof Error ? err.message : 'Unable to download MCQ PDF.',
      );
    } finally {
      setDownloadingSourceUrl(null);
    }
  };

  const filterChapters = useMemo(
    () => chapters.filter((c) => subjectFilter === 'all' || c.subjectId === subjectFilter),
    [chapters, subjectFilter],
  );

  const formChapters = useMemo(
    () => chapters.filter((c) => c.subjectId === (newSubjectId || subjects[0]?.id)),
    [chapters, newSubjectId, subjects],
  );

  const quizHistory = useMemo(
    () => attempts.filter((a) => a.attemptType === 'mcq_quiz'),
    [attempts],
  );

  const handleSelectPractice = (mcqId: string, optionIdx: number) => {
    setSelectedAnswers((prev) => ({ ...prev, [mcqId]: optionIdx }));
  };

  const startRandomQuiz = () => {
    const pool = visibleMcqs.filter((m) => m.status === 'published' && m.correctIndex >= 0);
    if (pool.length === 0) {
      showToast('No verified MCQs available for quiz', 'error', 'Publish verified MCQs first.');
      return;
    }
    const shuffled = [...pool].sort(() => Math.random() - 0.5);
    const chosen = shuffled.slice(0, Math.min(quizCount, shuffled.length));
    setQuizItems(chosen);
    setSelectedAnswers({});
    setQuizSubmitted(false);
    setQuizStartedAt(Date.now());
    setMode('quiz');
  };

  const submitQuiz = async () => {
    if (quizItems.length === 0) return;
    let correctCount = 0;
    let wrongCount = 0;
    let unansweredCount = 0;

    quizItems.forEach((item) => {
      const picked = selectedAnswers[item.id];
      if (picked === undefined) {
        unansweredCount += 1;
      } else if (picked === item.correctIndex) {
        correctCount += 1;
      } else {
        wrongCount += 1;
      }
    });

    const total = quizItems.length;
    const percentage = Math.round((correctCount / total) * 100);
    const durationSeconds = Math.max(1, Math.round((Date.now() - quizStartedAt) / 1000));
    setQuizSubmitted(true);

    const subjLabel =
      subjectFilter === 'all'
        ? 'Mixed Subjects'
        : subjects.find((s) => s.id === subjectFilter)?.name || 'Pharmacy';
    const chapLabel =
      chapterFilter === 'all'
        ? ''
        : chapters.find((c) => c.id === chapterFilter)?.title || '';

    const attemptPayload: Omit<UserAttempt, 'id'> = {
      userId: user?.uid || 'guest',
      attemptType: 'mcq_quiz',
      title: `MCQ Quiz (${total} Questions)`,
      subjectName: subjLabel.slice(0, BLUEPRINT_LIMITS.subjectName),
      chapterName: chapLabel.slice(0, BLUEPRINT_LIMITS.chapterTitle),
      score: correctCount,
      total,
      percentage,
      durationSeconds,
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
        id: `local-${Date.now()}`,
        createdAt: new Date().toISOString(),
      });
      onRefreshLocalAttempts();
    }

    showToast(`Quiz Score: ${correctCount}/${total} (${percentage}%)`, 'success');
  };

  const handleVerifyMcq = async (mcq: MCQItem, newIdx: number) => {
    if (!isAdmin) return;
    try {
      await updateDoc(doc(db, 'mcqs', mcq.id), {
        correctIndex: newIdx,
        answerStatus: 'verified',
        updatedAt: serverTimestamp(),
      });
      showToast('MCQ answer verified', 'success', `Set Option ${LETTERS[newIdx]} as correct`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `mcqs/${mcq.id}`);
    }
  };

  const handleAddMcq = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isAdmin) return;
    const selectedSubject = subjects.find((s) => s.id === (newSubjectId || subjects[0]?.id));
    if (!selectedSubject) {
      showToast('Create a subject first', 'error');
      return;
    }

    const cleanQuestion = newQuestion.trim().slice(0, BLUEPRINT_LIMITS.mcqQuestion);
    if (!cleanQuestion) return;

    const dup = findDuplicateMcq(mcqs, selectedSubject.id, cleanQuestion);
    if (dup) {
      showToast('Duplicate MCQ Blocked', 'error', 'An identical MCQ already exists in this subject.');
      return;
    }

    setSaving(true);
    try {
      const selectedChapter = chapters.find((c) => c.id === newChapterId);
      await addDoc(collection(db, 'mcqs'), {
        subjectId: selectedSubject.id,
        subjectName: selectedSubject.name.slice(0, BLUEPRINT_LIMITS.subjectName),
        chapterId: selectedChapter?.id || '',
        chapterName: selectedChapter
          ? `Ch ${selectedChapter.chapterNumber}: ${selectedChapter.title}`.slice(0, BLUEPRINT_LIMITS.chapterTitle)
          : '',
        question: cleanQuestion,
        options: [
          optA.trim().slice(0, BLUEPRINT_LIMITS.mcqOption),
          optB.trim().slice(0, BLUEPRINT_LIMITS.mcqOption),
          optC.trim().slice(0, BLUEPRINT_LIMITS.mcqOption),
          optD.trim().slice(0, BLUEPRINT_LIMITS.mcqOption),
        ],
        correctIndex,
        answerStatus: correctIndex === -1 ? 'needs_review' : 'verified',
        explanation: explanation.trim().slice(0, BLUEPRINT_LIMITS.mcqExplanation),
        status: 'published',
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast('MCQ added', 'success');
      setNewQuestion('');
      setOptA('');
      setOptB('');
      setOptC('');
      setOptD('');
      setExplanation('');
      setShowAddModal(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'mcqs');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
              MCQs Practice &amp; Quizzes
            </h1>
            <span className="px-2.5 py-1 rounded-lg bg-violet-500/15 text-violet-700 dark:text-violet-200 font-mono text-xs font-semibold tabular-nums">
              {visibleMcqs.length}
              {visibleMcqs.length !== totalAccessibleMcqs ? ` / ${totalAccessibleMcqs}` : ''} MCQs
            </span>
          </div>
          <p className="text-sm text-slate-500 dark:text-violet-300/75 mt-1">
            Chapter-wise MCQ drills, random quizzes, verified explanations, and score tracking
          </p>
        </div>

        {isAdmin && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('zarha_ai')}
              className="btn-outline-animated inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold text-violet-700 dark:text-violet-100"
            >
              <Bot className="w-4 h-4" />
              <span>Extract MCQ PDF</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (!newSubjectId && subjects[0]) setNewSubjectId(subjects[0].id);
                setShowAddModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold"
            >
              <Plus className="w-4 h-4" />
              <span>Add MCQ</span>
            </button>
          </div>
        )}
      </div>

      {/* Mode Switcher & Filters */}
      <div className="glass-card rounded-2xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-[#0D0A1A] self-start">
            <button
              type="button"
              onClick={() => setMode('practice')}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                mode === 'practice'
                  ? 'bg-violet-600 text-white'
                  : 'text-slate-600 dark:text-violet-300'
              }`}
            >
              Chapter Practice
            </button>
            <button
              type="button"
              onClick={() => setMode('quiz')}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                mode === 'quiz'
                  ? 'bg-violet-600 text-white'
                  : 'text-slate-600 dark:text-violet-300'
              }`}
            >
              Random Quiz
            </button>
            <button
              type="button"
              onClick={() => setMode('history')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                mode === 'history'
                  ? 'bg-violet-600 text-white'
                  : 'text-slate-600 dark:text-violet-300'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>Scores ({quizHistory.length})</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-2">
              <select
                value={quizCount}
                onChange={(e) => setQuizCount(Number(e.target.value))}
                aria-label="Random quiz length"
                className="px-2.5 py-2 rounded-xl bg-white/80 dark:bg-[#0D0A1A]/70 border border-slate-200 dark:border-violet-500/20 text-xs font-mono"
              >
                <option value={10}>10 Qs</option>
                <option value={20}>20 Qs</option>
                <option value={30}>30 Qs</option>
                <option value={50}>50 Qs</option>
              </select>
              <button
                type="button"
                onClick={startRandomQuiz}
                className="btn-outline-animated inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-violet-700 dark:text-violet-100 whitespace-nowrap"
              >
                <Shuffle className="w-3.5 h-3.5" />
                <span>Start Quiz</span>
              </button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search MCQs by question, option, or PDF..."
              className="w-full pl-10 pr-3 py-2 rounded-xl bg-white/80 dark:bg-[#0D0A1A]/70 border border-slate-200 dark:border-violet-500/20 text-xs sm:text-sm"
            />
          </div>
          <select
            value={subjectFilter}
            onChange={(e) => {
              setSubjectFilter(e.target.value);
              setChapterFilter('all');
            }}
            aria-label="Filter MCQs by subject"
            className="px-3 py-2 rounded-xl bg-white/80 dark:bg-[#0D0A1A]/70 border border-slate-200 dark:border-violet-500/20 text-xs sm:text-sm"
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
            aria-label="Filter MCQs by chapter"
            className="px-3 py-2 rounded-xl bg-white/80 dark:bg-[#0D0A1A]/70 border border-slate-200 dark:border-violet-500/20 text-xs sm:text-sm"
          >
            <option value="all">All Chapters</option>
            {filterChapters.map((c) => (
              <option key={c.id} value={c.id}>
                Ch {c.chapterNumber}: {c.title}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Uploaded Source MCQ PDFs */}
      {mode === 'practice' && sourceDocuments.length > 0 && (
        <div className="glass-card rounded-2xl p-4 space-y-2.5">
          <p className="text-xs font-bold uppercase tracking-wider text-violet-500">
            Uploaded MCQ Source PDFs ({sourceDocuments.length})
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {sourceDocuments.map((docInfo) => (
              <div
                key={docInfo.fileUrl}
                className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white/60 dark:bg-[#0D0A1A]/60 border border-slate-200/80 dark:border-violet-500/20"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <FileText className="w-4 h-4 text-violet-500 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {docInfo.fileName}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-violet-300/75 truncate">
                      {docInfo.subjectName} · {docInfo.count} extracted MCQ(s)
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {onOpenMaterial && (
                    <button
                      type="button"
                      onClick={() => openSourcePdf(docInfo)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[11px] font-semibold"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Open</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={downloadingSourceUrl === docInfo.fileUrl}
                    onClick={() => handleDownloadSourcePdf(docInfo.fileUrl, docInfo.fileName)}
                    className="btn-outline-animated inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-violet-700 dark:text-violet-200 disabled:opacity-50"
                    aria-label={`Download ${docInfo.fileName}`}
                  >
                    {downloadingSourceUrl === docInfo.fileUrl ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>PDF</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Mode 1: Chapter Practice */}
      {mode === 'practice' && (
        <>
          {visibleMcqs.length === 0 ? (
            <div className="glass-card rounded-2xl p-10 text-center space-y-3">
              <CheckSquare className="w-10 h-10 mx-auto text-violet-400" />
              <h2 className="text-base font-semibold text-slate-800 dark:text-violet-100">
                No MCQs found
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-violet-300/75 max-w-md mx-auto">
                {isAdmin
                  ? 'Upload an MCQ PDF in Zarha AI to extract questions automatically, or add MCQs manually.'
                  : 'No MCQs are published for this subject/chapter yet.'}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {visibleMcqs.map((mcq, qIdx) => {
                const picked = selectedAnswers[mcq.id];
                const isAnswered = picked !== undefined;
                const needsReview = mcq.answerStatus === 'needs_review' || mcq.correctIndex === -1;

                return (
                  <article key={mcq.id} className="glass-card rounded-2xl p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-violet-600 dark:text-violet-300 font-medium">
                        Q{qIdx + 1} · {mcq.subjectName}
                        {mcq.chapterName ? ` · ${mcq.chapterName}` : ''}
                        {mcq.sourceFileName ? ` · ${mcq.sourceFileName}` : ''}
                      </span>
                      {needsReview && (
                        <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-300 font-semibold">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          <span>Uncertain Answer — Admin Review Needed</span>
                        </span>
                      )}
                    </div>

                    <h3 className="text-base font-semibold text-slate-900 dark:text-white leading-snug">
                      {mcq.question}
                    </h3>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {mcq.options.map((option, optIdx) => {
                        const isSelected = picked === optIdx;
                        const isCorrect = !needsReview && mcq.correctIndex === optIdx;
                        let styleClass =
                          'border-slate-200 dark:border-violet-500/20 bg-white/60 dark:bg-[#0D0A1A]/50 hover:border-violet-400';

                        if (isAnswered && !needsReview) {
                          if (isCorrect) {
                            styleClass =
                              'border-emerald-500 bg-emerald-500/15 text-emerald-900 dark:text-emerald-100';
                          } else if (isSelected) {
                            styleClass =
                              'border-rose-500 bg-rose-500/15 text-rose-900 dark:text-rose-100';
                          }
                        } else if (isSelected) {
                          styleClass = 'border-violet-500 bg-violet-500/15';
                        }

                        return (
                          <button
                            key={optIdx}
                            type="button"
                            onClick={() => handleSelectPractice(mcq.id, optIdx)}
                            className={`flex items-center gap-3 px-4 py-3 rounded-xl border text-left text-sm transition-all min-h-[44px] ${styleClass}`}
                          >
                            <span className="font-mono text-xs font-bold w-6 h-6 rounded-lg bg-violet-500/15 text-violet-700 dark:text-violet-200 flex items-center justify-center shrink-0">
                              {LETTERS[optIdx]}
                            </span>
                            <span className="flex-1">{option}</span>
                            {isAnswered && !needsReview && isCorrect && (
                              <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                            )}
                            {isAnswered && !needsReview && isSelected && !isCorrect && (
                              <XCircle className="w-4 h-4 text-rose-500 shrink-0" />
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {isAnswered && !needsReview && mcq.explanation && (
                      <div className="p-3.5 rounded-xl bg-violet-500/10 text-xs sm:text-sm text-slate-700 dark:text-violet-100/90">
                        <span className="font-semibold">Explanation: </span>
                        {mcq.explanation}
                      </div>
                    )}

                    {needsReview && isAdmin && (
                      <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-amber-700 dark:text-amber-200 font-medium">
                          Admin Quick Verify — Select the verified answer key:
                        </span>
                        <div className="flex items-center gap-1.5">
                          {LETTERS.map((ltr, idx) => (
                            <button
                              key={ltr}
                              type="button"
                              onClick={() => handleVerifyMcq(mcq, idx)}
                              className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/40 text-amber-800 dark:text-amber-100 font-mono font-bold"
                            >
                              {ltr}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Mode 2: Random Quiz */}
      {mode === 'quiz' && (
        <div className="space-y-4">
          {quizItems.length === 0 ? (
            <div className="glass-card rounded-2xl p-8 text-center space-y-3">
              <Shuffle className="w-9 h-9 mx-auto text-violet-400" />
              <p className="text-sm font-medium">
                Select your subject, chapter, and question count above, then click Start Quiz.
              </p>
              <button
                type="button"
                onClick={startRandomQuiz}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-violet-600 text-white text-xs font-semibold"
              >
                <Shuffle className="w-4 h-4" />
                <span>Generate Random Quiz</span>
              </button>
            </div>
          ) : (
            <>
              {quizSubmitted && (
                <div className="glass-card rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-emerald-500/40">
                  <div>
                    <p className="text-xs font-semibold text-emerald-500 uppercase">
                      Quiz Result
                    </p>
                    <h2 className="text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                      Score:{' '}
                      {quizItems.filter((q) => selectedAnswers[q.id] === q.correctIndex).length} /{' '}
                      {quizItems.length} (
                      {Math.round(
                        (quizItems.filter((q) => selectedAnswers[q.id] === q.correctIndex).length /
                          quizItems.length) *
                          100,
                      )}
                      %)
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={startRandomQuiz}
                    className="btn-outline-animated inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>New Random Quiz</span>
                  </button>
                </div>
              )}

              {quizItems.map((mcq, idx) => {
                const picked = selectedAnswers[mcq.id];
                return (
                  <article key={mcq.id} className="glass-card rounded-2xl p-5 space-y-3">
                    <p className="text-xs text-violet-500 dark:text-violet-300 font-medium">
                      Question {idx + 1} of {quizItems.length} · {mcq.subjectName}
                    </p>
                    <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                      {mcq.question}
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {mcq.options.map((opt, optIdx) => {
                        const isSelected = picked === optIdx;
                        const isCorrect = mcq.correctIndex === optIdx;
                        let cls =
                          'border-slate-200 dark:border-violet-500/20 bg-white/60 dark:bg-[#0D0A1A]/50';
                        if (quizSubmitted) {
                          if (isCorrect) cls = 'border-emerald-500 bg-emerald-500/15';
                          else if (isSelected) cls = 'border-rose-500 bg-rose-500/15';
                        } else if (isSelected) {
                          cls = 'border-violet-500 bg-violet-500/20';
                        }

                        return (
                          <button
                            key={optIdx}
                            type="button"
                            disabled={quizSubmitted}
                            onClick={() => handleSelectPractice(mcq.id, optIdx)}
                            className={`flex items-center gap-3 px-4 py-3 rounded-xl border text-left text-sm transition-all min-h-[44px] ${cls}`}
                          >
                            <span className="font-mono text-xs font-bold w-6 h-6 rounded-lg bg-violet-500/15 flex items-center justify-center shrink-0">
                              {LETTERS[optIdx]}
                            </span>
                            <span className="flex-1">{opt}</span>
                          </button>
                        );
                      })}
                    </div>
                    {quizSubmitted && mcq.explanation && (
                      <p className="text-xs text-slate-600 dark:text-violet-200/80 pt-1">
                        <span className="font-semibold">Explanation:</span> {mcq.explanation}
                      </p>
                    )}
                  </article>
                );
              })}

              {!quizSubmitted && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={submitQuiz}
                    className="px-6 py-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold shadow-lg shadow-violet-600/25"
                  >
                    Submit Quiz &amp; Save Score
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Mode 3: Quiz History */}
      {mode === 'history' && (
        <div className="glass-card rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Quiz Score History
            </h2>
            {!user && (
              <p className="text-xs text-slate-500 dark:text-violet-300/75">
                Saved locally on this device. Sign in with Google to sync across devices.
              </p>
            )}
          </div>
          {quizHistory.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-violet-300/75 py-4 text-center">
              Complete a random MCQ quiz to see your score history here.
            </p>
          ) : (
            <div className="divide-y divide-slate-200/70 dark:divide-violet-500/15">
              {quizHistory.map((item) => (
                <div
                  key={item.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {item.title}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-violet-300/75">
                      {item.subjectName}
                      {item.chapterName ? ` · ${item.chapterName}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
                    <span>
                      {item.score}/{item.total}
                    </span>
                    <span className="font-bold text-violet-600 dark:text-violet-300">
                      {item.percentage}%
                    </span>
                    <span className="text-slate-400">{item.durationSeconds}s</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Add MCQ Modal */}
      {showAddModal && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="glass-card w-full max-w-lg rounded-2xl p-6 space-y-4 bg-white dark:bg-[#150F29] max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">Add MCQ Question</h2>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-2 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddMcq} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Subject</label>
                  <select
                    required
                    value={newSubjectId}
                    onChange={(e) => {
                      setNewSubjectId(e.target.value);
                      setNewChapterId('');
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
                    value={newChapterId}
                    onChange={(e) => setNewChapterId(e.target.value)}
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
                <label className="block text-xs font-semibold mb-1">Question</label>
                <textarea
                  required
                  rows={2}
                  maxLength={BLUEPRINT_LIMITS.mcqQuestion}
                  value={newQuestion}
                  onChange={(e) => setNewQuestion(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  required
                  placeholder="Option A"
                  value={optA}
                  onChange={(e) => setOptA(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                />
                <input
                  required
                  placeholder="Option B"
                  value={optB}
                  onChange={(e) => setOptB(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                />
                <input
                  required
                  placeholder="Option C"
                  value={optC}
                  onChange={(e) => setOptC(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                />
                <input
                  required
                  placeholder="Option D"
                  value={optD}
                  onChange={(e) => setOptD(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Correct Option</label>
                <select
                  value={correctIndex}
                  onChange={(e) => setCorrectIndex(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                >
                  <option value={0}>Option A</option>
                  <option value={1}>Option B</option>
                  <option value={2}>Option C</option>
                  <option value={3}>Option D</option>
                  <option value={-1}>Uncertain (Mark for Admin Review)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Explanation</label>
                <textarea
                  rows={2}
                  maxLength={BLUEPRINT_LIMITS.mcqExplanation}
                  value={explanation}
                  onChange={(e) => setExplanation(e.target.value)}
                  placeholder="Clinical rationale or textbook reference..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-500"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2.5 rounded-xl bg-violet-600 text-white text-xs font-semibold"
                >
                  {saving ? 'Saving...' : 'Publish MCQ'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
