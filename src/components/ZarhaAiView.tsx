import React, { useMemo, useState } from 'react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  FileUp,
  Loader2,
  Paperclip,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { apiFetchJson } from '../lib/apiClient';
import {
  findDuplicateMaterial,
  findDuplicateMcq,
  findDuplicateTest,
} from '../lib/duplicateCheck';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { uploadEducationalFile, validateUploadFile } from '../lib/storageUpload';
import {
  BLUEPRINT_LIMITS,
  type Chapter,
  type ExtractedMCQPreview,
  type Material,
  type MCQItem,
  type NavSection,
  type Subject,
  type TestOpenQuestion,
  type TestPaper,
} from '../types';

interface ZarhaAiViewProps {
  subjects: Subject[];
  chapters: Chapter[];
  materials: Material[];
  mcqs: MCQItem[];
  tests: TestPaper[];
  onNavigate: (section: NavSection) => void;
}

interface ChatMessage {
  role: 'user' | 'model';
  text: string;
  fileName?: string;
  isError?: boolean;
  retryPayload?: {
    text: string;
    file?: File | null;
  };
}

interface AnalysisPreview {
  fileName: string;
  fileUrl: string;
  fileType: string;
  fileSize: number;
  storageProvider: 'firebase' | 'server';
  instruction: string;
  detectedCategory: 'book' | 'note' | 'mcq' | 'test' | 'past_paper' | 'uncertain';
  detectedSubject: string;
  detectedChapter: string;
  detectedTitle: string;
  detectedYear: string;
  confidence: 'high' | 'medium' | 'low';
  uncertaintyReason: string;
  summary: string;
  assistantReply: string;
  extractedMcqs: ExtractedMCQPreview[];
  extractedShortQuestions: TestOpenQuestion[];
  extractedLongQuestions: TestOpenQuestion[];
}

function findBestSubject(subjects: Subject[], detectedSubject: string): Subject | undefined {
  const needle = detectedSubject.trim().toLowerCase();
  if (!needle) return undefined;
  return (
    subjects.find((s) => s.name.toLowerCase() === needle || s.code.toLowerCase() === needle) ||
    subjects.find(
      (s) => s.name.toLowerCase().includes(needle) || needle.includes(s.name.toLowerCase()),
    )
  );
}

function findBestChapter(
  chapters: Chapter[],
  subjectId: string,
  detectedChapter: string,
): Chapter | undefined {
  const needle = detectedChapter.trim().toLowerCase();
  if (!needle || !subjectId) return undefined;
  const subjChapters = chapters.filter((c) => c.subjectId === subjectId);
  const exact = subjChapters.find((c) => c.title.toLowerCase() === needle);
  if (exact) return exact;
  const titleMatch = subjChapters.find(
    (c) => c.title.toLowerCase().includes(needle) || needle.includes(c.title.toLowerCase()),
  );
  if (titleMatch) return titleMatch;
  const numMatch = needle.match(/(?:ch(?:apter)?\.?\s*#?\s*)(\d+)/i);
  if (numMatch) {
    const num = Number(numMatch[1]);
    return subjChapters.find((c) => c.chapterNumber === num);
  }
  return undefined;
}

const EXAMPLE_COMMANDS = [
  'Ye PDF MCQs section mein add kar do.',
  'Is file ko Pharmacology Chapter 2 mein save karo.',
  'Is PDF ke tamam MCQs extract karke chapter-wise arrange karo.',
  'Ye test wale questions Tests section mein daal do.',
  'Is file ko Past Papers section mein add karo.',
  'Is PDF mein short questions aur long questions alag kar do.',
];

const LETTERS = ['A', 'B', 'C', 'D'];

export function ZarhaAiView({
  subjects,
  chapters,
  materials,
  mcqs,
  tests,
  onNavigate,
}: ZarhaAiViewProps) {
  const { user, isAdmin, getIdToken } = useAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState<'analyze' | 'chat'>(isAdmin ? 'analyze' : 'chat');

  // Study Chat State
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: 'model',
      text: 'Assalam-o-Alaikum! Main Zarha AI Study Assistant hoon. Aap mujhse English, Urdu, ya Roman Urdu mein Pharmacy Technician 2nd Year ke kisi bhi subject ya PDF/image ke baare mein pooch sakte hain.',
    },
  ]);
  const [chatInput, setChatInput] = useState('');
  const [chatFile, setChatFile] = useState<File | null>(null);
  const [chatLoading, setChatLoading] = useState(false);

  // Admin AI Analyzer State
  const [analyzeFile, setAnalyzeFile] = useState<File | null>(null);
  const [instruction, setInstruction] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [analyzeStage, setAnalyzeStage] = useState('');
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [preview, setPreview] = useState<AnalysisPreview | null>(null);

  // Editable confirmation overrides
  const [confirmCategory, setConfirmCategory] = useState<
    'book' | 'note' | 'mcq' | 'test' | 'past_paper' | 'uncertain'
  >('note');
  const [confirmSubjectId, setConfirmSubjectId] = useState('');
  const [confirmChapterId, setConfirmChapterId] = useState('');
  const [confirmTitle, setConfirmTitle] = useState('');
  const [confirmYear, setConfirmYear] = useState('');
  const [confirmDuration, setConfirmDuration] = useState(30);
  const [publishing, setPublishing] = useState(false);

  const confirmChapters = useMemo(
    () => chapters.filter((c) => c.subjectId === confirmSubjectId),
    [chapters, confirmSubjectId],
  );

  const executeChatRequest = async (
    textToSend: string,
    attachedFile: File | null,
    historySnapshot: ChatMessage[],
  ) => {
    setChatLoading(true);
    try {
      const formData = new FormData();
      formData.append('message', textToSend);
      formData.append(
        'historyJson',
        JSON.stringify(
          historySnapshot
            .filter((m) => !m.isError)
            .slice(-8)
            .map((m) => ({ role: m.role, text: m.text })),
        ),
      );
      formData.append('isAdmin', String(isAdmin));
      if (attachedFile) {
        const errMsg = validateUploadFile(attachedFile, [
          '.pdf',
          '.png',
          '.jpg',
          '.jpeg',
          '.webp',
          '.txt',
          '.md',
          '.csv',
        ]);
        if (errMsg) throw new Error(errMsg);
        formData.append('file', attachedFile);
      }

      const data = await apiFetchJson<{ success: boolean; reply: string }>(
        '/api/zarha/chat',
        {
          method: 'POST',
          body: formData,
          timeoutMs: 65000,
          retries: 1,
        },
      );

      if (!data.reply) {
        throw new Error('Zarha AI returned an empty reply.');
      }

      setMessages((prev) => [...prev, { role: 'model', text: data.reply }]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Chat request failed.';
      showToast('Zarha AI Error', 'error', msg);
      setMessages((prev) => [
        ...prev,
        {
          role: 'model',
          text: msg,
          isError: true,
          retryPayload: { text: textToSend, file: attachedFile },
        },
      ]);
    } finally {
      setChatLoading(false);
    }
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!chatInput.trim() && !chatFile) || chatLoading) return;

    if (chatFile) {
      const fileErr = validateUploadFile(chatFile, [
        '.pdf',
        '.png',
        '.jpg',
        '.jpeg',
        '.webp',
        '.txt',
        '.md',
        '.csv',
      ]);
      if (fileErr) {
        showToast('Invalid Attachment', 'error', fileErr);
        return;
      }
    }

    const textToSend = chatInput.trim() || 'Explain and analyze this attached study file.';
    const userMsg: ChatMessage = {
      role: 'user',
      text: textToSend,
      fileName: chatFile?.name,
    };
    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    setChatInput('');
    const attached = chatFile;
    setChatFile(null);

    await executeChatRequest(textToSend, attached, nextMessages);
  };

  const handleRetryChat = async (idx: number, payload: { text: string; file?: File | null }) => {
    if (chatLoading) return;
    const filtered = messages.filter((_, i) => i !== idx);
    setMessages(filtered);
    await executeChatRequest(payload.text, payload.file ?? null, filtered);
  };

  const runAnalysis = async () => {
    if (!user || !isAdmin) {
      showToast('Admin Sign-In Required', 'error');
      return;
    }
    if (!analyzeFile) {
      showToast('Please select a PDF, image, or text document', 'error');
      return;
    }

    const fileErr = validateUploadFile(analyzeFile, [
      '.pdf',
      '.png',
      '.jpg',
      '.jpeg',
      '.webp',
      '.txt',
      '.md',
      '.csv',
    ]);
    if (fileErr) {
      setAnalyzeError(fileErr);
      showToast('Invalid File', 'error', fileErr);
      return;
    }

    setAnalyzing(true);
    setAnalyzeError(null);
    setUploadProgress(0);
    setAnalyzeStage('Uploading file securely...');
    setPreview(null);

    try {
      const idToken = await getIdToken();
      if (!idToken) throw new Error('Missing Firebase ID token. Please sign in again.');

      // Step 1: Store file reliably first with live progress
      const uploaded = await uploadEducationalFile(analyzeFile, 'ai_uploads', {
        onProgress: (pct) => setUploadProgress(pct),
        allowedExtensions: ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.txt', '.md', '.csv'],
      });

      setAnalyzeStage('Analyzing document with Zarha AI...');

      // Step 2: Analyze with Gemini on server via safe JSON client
      const formData = new FormData();
      formData.append('file', analyzeFile);
      formData.append('instruction', instruction.trim());
      formData.append(
        'subjectsJson',
        JSON.stringify(subjects.map((s) => ({ id: s.id, name: s.name, code: s.code }))),
      );
      formData.append(
        'chaptersJson',
        JSON.stringify(
          chapters.map((c) => ({
            id: c.id,
            subjectId: c.subjectId,
            chapterNumber: c.chapterNumber,
            title: c.title,
          })),
        ),
      );

      const data = await apiFetchJson<{
        success: boolean;
        detectedCategory?: string;
        detectedSubject?: string;
        detectedChapter?: string;
        detectedTitle?: string;
        detectedYear?: string;
        confidence?: string;
        uncertaintyReason?: string;
        summary?: string;
        assistantReply?: string;
        extractedMcqs?: ExtractedMCQPreview[];
        extractedShortQuestions?: TestOpenQuestion[];
        extractedLongQuestions?: TestOpenQuestion[];
      }>('/api/zarha/analyze', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
        body: formData,
        timeoutMs: 115000,
        retries: 1,
      });

      const detectedCat = (['book', 'note', 'mcq', 'test', 'past_paper', 'uncertain'].includes(
        String(data.detectedCategory || ''),
      )
        ? data.detectedCategory
        : 'uncertain') as AnalysisPreview['detectedCategory'];

      const normalizedMcqs: ExtractedMCQPreview[] = Array.isArray(data.extractedMcqs)
        ? data.extractedMcqs.map((m: ExtractedMCQPreview) => ({
            question: String(m.question || '').slice(0, BLUEPRINT_LIMITS.mcqQuestion),
            options: Array.isArray(m.options)
              ? [0, 1, 2, 3].map((i) => String(m.options[i] || `Option ${LETTERS[i]}`))
              : ['Option A', 'Option B', 'Option C', 'Option D'],
            correctIndex:
              typeof m.correctIndex === 'number' && m.correctIndex >= 0 && m.correctIndex <= 3
                ? m.correctIndex
                : -1,
            answerStatus:
              typeof m.correctIndex === 'number' && m.correctIndex >= 0 && m.correctIndex <= 3
                ? m.answerStatus === 'verified'
                  ? 'verified'
                  : 'needs_review'
                : 'needs_review',
            explanation: String(m.explanation || '').slice(0, BLUEPRINT_LIMITS.mcqExplanation),
            suggestedChapter: m.suggestedChapter ? String(m.suggestedChapter) : '',
          }))
        : [];

      const normalizedShorts: TestOpenQuestion[] = Array.isArray(data.extractedShortQuestions)
        ? data.extractedShortQuestions.map((q: TestOpenQuestion) => ({
            question: String(q.question || ''),
            marks: Number(q.marks) || 2,
            sampleAnswer: String(q.sampleAnswer || ''),
          }))
        : [];

      const normalizedLongs: TestOpenQuestion[] = Array.isArray(data.extractedLongQuestions)
        ? data.extractedLongQuestions.map((q: TestOpenQuestion) => ({
            question: String(q.question || ''),
            marks: Number(q.marks) || 5,
            sampleAnswer: String(q.sampleAnswer || ''),
          }))
        : [];

      const fallbackTitle = uploaded.fileName.replace(/\.[^.]+$/, '');
      const cleanDetectedTitle = String(data.detectedTitle || '').trim() || fallbackTitle;

      const analysisResult: AnalysisPreview = {
        fileName: uploaded.fileName,
        fileUrl: uploaded.fileUrl,
        fileType: uploaded.fileType,
        fileSize: uploaded.fileSize,
        storageProvider: uploaded.storageProvider,
        instruction: instruction.trim(),
        detectedCategory: detectedCat,
        detectedSubject: String(data.detectedSubject || ''),
        detectedChapter: String(data.detectedChapter || ''),
        detectedTitle: cleanDetectedTitle,
        detectedYear: String(data.detectedYear || ''),
        confidence: (['high', 'medium', 'low'].includes(String(data.confidence || ''))
          ? data.confidence
          : 'medium') as 'high' | 'medium' | 'low',
        uncertaintyReason: String(data.uncertaintyReason || ''),
        summary: String(data.summary || ''),
        assistantReply: String(data.assistantReply || ''),
        extractedMcqs: normalizedMcqs,
        extractedShortQuestions: normalizedShorts,
        extractedLongQuestions: normalizedLongs,
      };

      setPreview(analysisResult);
      setConfirmCategory(detectedCat);
      setConfirmTitle(cleanDetectedTitle.slice(0, BLUEPRINT_LIMITS.materialTitle));
      setConfirmYear(analysisResult.detectedYear);

      const matchedSubj = findBestSubject(subjects, analysisResult.detectedSubject);
      const targetSubjId = matchedSubj?.id || subjects[0]?.id || '';
      setConfirmSubjectId(targetSubjId);

      const matchedChap = findBestChapter(chapters, targetSubjId, analysisResult.detectedChapter);
      setConfirmChapterId(matchedChap?.id || '');

      showToast('Zarha AI analysis ready', 'info', 'Review the preview and confirm before publishing.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Analysis failed';
      setAnalyzeError(msg);
      showToast('AI Analysis Error', 'error', msg);
    } finally {
      setAnalyzing(false);
      setAnalyzeStage('');
    }
  };

  const handleAnalyzeFile = async (e: React.FormEvent) => {
    e.preventDefault();
    await runAnalysis();
  };

  const handleSaveToReviewQueue = async () => {
    if (!user || !isAdmin || !preview) return;
    setPublishing(true);
    try {
      await addDoc(collection(db, 'aiReviews'), {
        fileName: preview.fileName.slice(0, BLUEPRINT_LIMITS.fileName),
        fileUrl: preview.fileUrl.slice(0, BLUEPRINT_LIMITS.url),
        fileType: preview.fileType.slice(0, 100),
        fileSize: preview.fileSize,
        storageProvider: preview.storageProvider,
        userInstruction: preview.instruction.slice(0, BLUEPRINT_LIMITS.materialDescription),
        detectedCategory: confirmCategory,
        detectedSubject:
          subjects.find((s) => s.id === confirmSubjectId)?.name || preview.detectedSubject,
        detectedChapter:
          chapters.find((c) => c.id === confirmChapterId)?.title || preview.detectedChapter,
        detectedYear: confirmYear.slice(0, BLUEPRINT_LIMITS.examYear),
        confidence: preview.confidence,
        uncertaintyReason: preview.uncertaintyReason.slice(0, 1000),
        summary: preview.summary.slice(0, 3000),
        extractedMcqs: preview.extractedMcqs.slice(0, 100),
        extractedShortQuestions: preview.extractedShortQuestions.slice(0, 100),
        extractedLongQuestions: preview.extractedLongQuestions.slice(0, 50),
        reviewStatus: 'pending',
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast('Saved to Admin Review Queue', 'success', 'Approve it anytime from the Admin Panel.');
      setPreview(null);
      setAnalyzeFile(null);
      setInstruction('');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'aiReviews');
    } finally {
      setPublishing(false);
    }
  };

  const handleConfirmPublish = async () => {
    if (!user || !isAdmin || !preview) return;

    if (confirmCategory === 'uncertain') {
      showToast(
        'Select Category First',
        'error',
        'Zarha AI marked this file uncertain. Choose Book, Note, MCQs, Test, or Past Paper before publishing.',
      );
      return;
    }

    let targetSubject = subjects.find((s) => s.id === confirmSubjectId);
    setPublishing(true);

    try {
      // Auto-create subject if portal has none yet and AI detected a subject name
      if (!targetSubject) {
        const subjName = (preview.detectedSubject || 'General Pharmacy').slice(
          0,
          BLUEPRINT_LIMITS.subjectName,
        );
        const subjCode = subjName.slice(0, 4).toUpperCase().replace(/[^A-Z]/g, 'PH');
        const createdSubjRef = await addDoc(collection(db, 'subjects'), {
          name: subjName,
          code: subjCode || 'PHAR',
          description: 'Created during Zarha AI upload confirmation',
          order: subjects.length + 1,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        targetSubject = {
          id: createdSubjRef.id,
          name: subjName,
          code: subjCode || 'PHAR',
          order: subjects.length + 1,
          createdBy: user.uid,
        };
      }

      const selectedChapter = chapters.find((c) => c.id === confirmChapterId);
      const chapterLabel = selectedChapter
        ? `Ch ${selectedChapter.chapterNumber}: ${selectedChapter.title}`.slice(
            0,
            BLUEPRINT_LIMITS.chapterTitle,
          )
        : preview.detectedChapter.slice(0, BLUEPRINT_LIMITS.chapterTitle);
      const finalTitle = (confirmTitle.trim() || preview.fileName.replace(/\.[^.]+$/, '') || preview.fileName).slice(
        0,
        BLUEPRINT_LIMITS.materialTitle,
      );

      let extraSummary = '';

      if (confirmCategory === 'book' || confirmCategory === 'note' || confirmCategory === 'past_paper') {
        const dup = findDuplicateMaterial(materials, {
          category: confirmCategory,
          subjectId: targetSubject.id,
          title: finalTitle,
          fileName: preview.fileName,
          fileSize: preview.fileSize,
        });
        if (dup) {
          throw new Error(
            `Duplicate detected: "${dup.title}" (${dup.fileName || dup.subjectName}) is already published in this section.`,
          );
        }

        await addDoc(collection(db, 'materials'), {
          category: confirmCategory,
          title: finalTitle,
          subjectId: targetSubject.id,
          subjectName: targetSubject.name.slice(0, BLUEPRINT_LIMITS.subjectName),
          chapterId: selectedChapter?.id || '',
          chapterName: chapterLabel,
          description: preview.summary.slice(0, BLUEPRINT_LIMITS.materialDescription),
          fileUrl: preview.fileUrl,
          fileName: preview.fileName.slice(0, BLUEPRINT_LIMITS.fileName),
          fileType: preview.fileType,
          fileSize: preview.fileSize,
          examYear:
            confirmCategory === 'past_paper'
              ? (confirmYear || '2024').slice(0, BLUEPRINT_LIMITS.examYear)
              : '',
          storageProvider: preview.storageProvider,
          status: 'published',
          aiGeneratedSummary: preview.summary.slice(0, BLUEPRINT_LIMITS.materialDescription),
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else if (confirmCategory === 'mcq') {
        if (preview.extractedMcqs.length === 0) {
          throw new Error(
            'No MCQs were extracted from this file (it may be a scanned image or descriptive note). Change Content Type to "Notes" or "Past Paper" to publish the PDF directly.',
          );
        }
        let addedMcqs = 0;
        let skippedDuplicates = 0;
        for (const m of preview.extractedMcqs) {
          if (findDuplicateMcq(mcqs, targetSubject.id, m.question)) {
            skippedDuplicates += 1;
            continue;
          }
          await addDoc(collection(db, 'mcqs'), {
            subjectId: targetSubject.id,
            subjectName: targetSubject.name.slice(0, BLUEPRINT_LIMITS.subjectName),
            chapterId: selectedChapter?.id || '',
            chapterName: (m.suggestedChapter || chapterLabel).slice(0, BLUEPRINT_LIMITS.chapterTitle),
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
            sourceFileUrl: preview.fileUrl,
            sourceFileName: preview.fileName.slice(0, BLUEPRINT_LIMITS.fileName),
            status: 'published',
            createdBy: user.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          addedMcqs += 1;
        }
        if (addedMcqs === 0 && skippedDuplicates > 0) {
          throw new Error('All extracted MCQs already exist in this subject.');
        }
        extraSummary = ` (${addedMcqs} added${skippedDuplicates > 0 ? `, ${skippedDuplicates} duplicates skipped` : ''})`;
      } else if (confirmCategory === 'test') {
        const dupTest = findDuplicateTest(tests, {
          subjectId: targetSubject.id,
          title: finalTitle,
          sourceFileName: preview.fileName,
        });
        if (dupTest) {
          throw new Error(`Duplicate test detected: "${dupTest.title}" already exists in Tests.`);
        }

        const testMcqs = preview.extractedMcqs.slice(0, 100).map((m) => ({
          question: m.question,
          options: m.options,
          correctIndex: m.correctIndex,
          explanation: m.explanation,
          marks: 1,
          needsReview: m.correctIndex === -1,
        }));
        const shortQuestions = preview.extractedShortQuestions.slice(0, 100);
        const longQuestions = preview.extractedLongQuestions.slice(0, 50);
        const totalMarks = Math.max(
          1,
          testMcqs.reduce((s, q) => s + q.marks, 0) +
            shortQuestions.reduce((s, q) => s + (q.marks || 2), 0) +
            longQuestions.reduce((s, q) => s + (q.marks || 5), 0),
        );

        await addDoc(collection(db, 'tests'), {
          title: finalTitle,
          subjectId: targetSubject.id,
          subjectName: targetSubject.name.slice(0, BLUEPRINT_LIMITS.subjectName),
          chapterId: selectedChapter?.id || '',
          chapterName: chapterLabel,
          durationMinutes: Math.max(1, confirmDuration),
          totalMarks,
          mcqs: testMcqs,
          shortQuestions,
          longQuestions,
          sourceFileUrl: preview.fileUrl,
          sourceFileName: preview.fileName.slice(0, BLUEPRINT_LIMITS.fileName),
          status: 'published',
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const sectionMap: Record<string, NavSection> = {
        book: 'books',
        note: 'notes',
        mcq: 'mcqs',
        test: 'tests',
        past_paper: 'past_papers',
      };
      const targetSection = sectionMap[confirmCategory];

      showToast(
        'Published Successfully',
        'success',
        `Saved to ${confirmCategory.replace('_', ' ').toUpperCase()} section${extraSummary}.`,
      );
      setPreview(null);
      setAnalyzeFile(null);
      setInstruction('');
      if (targetSection) {
        onNavigate(targetSection);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Publish failed';
      showToast('Publish Failed', 'error', msg);
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="glass-card rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <img
            src="/src/assets/images/zarha_ai_avatar_1797138692616.jpg"
            alt="Zarha AI Study Assistant"
            referrerPolicy="no-referrer"
            className="w-14 h-14 rounded-2xl object-cover border border-violet-500/30 shrink-0"
          />
          <div>
            <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
              ZARHA AI STUDY ASSISTANT
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-violet-300/80">
              Understands English, Urdu, and Roman Urdu · Document Analysis, MCQ Extraction &amp; Study Help
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-[#0D0A1A] self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setTab('analyze')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              tab === 'analyze'
                ? 'bg-violet-600 text-white'
                : 'text-slate-600 dark:text-violet-300'
            }`}
          >
            AI Upload &amp; Classify
          </button>
          <button
            type="button"
            onClick={() => setTab('chat')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              tab === 'chat'
                ? 'bg-violet-600 text-white'
                : 'text-slate-600 dark:text-violet-300'
            }`}
          >
            Study Chat
          </button>
        </div>
      </div>

      {/* Tab 1: Admin AI Upload & Classification Workflow */}
      {tab === 'analyze' && (
        <div className="space-y-6">
          {!isAdmin ? (
            <div className="glass-card rounded-2xl p-8 text-center space-y-3">
              <ShieldAlert className="w-10 h-10 mx-auto text-amber-400" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Admin Sign-In Required for Content Publishing
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 dark:text-violet-300/75 max-w-md mx-auto">
                Only authorized Admins can upload files for classification and publish materials to the portal. Students can switch to the Study Chat tab to ask Zarha AI questions!
              </p>
              <div className="flex justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setTab('chat')}
                  className="px-4 py-2.5 rounded-xl bg-violet-600 text-white text-xs font-semibold"
                >
                  Open Study Chat
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('admin')}
                  className="btn-outline-animated px-4 py-2.5 rounded-xl text-xs font-semibold"
                >
                  Admin Sign-In
                </button>
              </div>
            </div>
          ) : (
            <>
              <form onSubmit={handleAnalyzeFile} className="glass-card rounded-2xl p-5 sm:p-6 space-y-5">
                <div className="space-y-1">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    Step 1: Upload File &amp; Instruct Zarha AI
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-violet-300/75">
                    Zarha AI will analyze your PDF/image/text, classify it, extract questions, and show a preview for your confirmation. Nothing is published automatically.
                  </p>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold mb-1.5">
                      Upload PDF, Image, or Document (Max 20 MB)
                    </label>
                    <label className="flex flex-col items-center justify-center gap-2 p-6 rounded-2xl border-2 border-dashed border-violet-500/35 hover:border-violet-400 bg-violet-500/5 cursor-pointer transition-colors text-center">
                      <FileUp className="w-7 h-7 text-violet-400" />
                      <span className="text-xs font-medium text-slate-700 dark:text-violet-100">
                        {analyzeFile ? analyzeFile.name : 'Tap to choose PDF, PNG, JPG, WEBP, TXT, or MD'}
                      </span>
                      {analyzeFile && (
                        <span className="text-[11px] font-mono text-violet-400">
                          {(analyzeFile.size / 1024 / 1024).toFixed(2)} MB
                        </span>
                      )}
                      <input
                        type="file"
                        accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.md,.csv"
                        onChange={(e) => {
                          const picked = e.target.files?.[0] || null;
                          setAnalyzeError(null);
                          if (picked) {
                            const err = validateUploadFile(picked, [
                              '.pdf',
                              '.png',
                              '.jpg',
                              '.jpeg',
                              '.webp',
                              '.txt',
                              '.md',
                              '.csv',
                            ]);
                            if (err) {
                              setAnalyzeError(err);
                              setAnalyzeFile(null);
                              return;
                            }
                          }
                          setAnalyzeFile(picked);
                        }}
                        className="sr-only"
                      />
                    </label>
                  </div>

                  <div className="space-y-2.5">
                    <label className="block text-xs font-semibold">
                      Instruction in English, Urdu, or Roman Urdu
                    </label>
                    <textarea
                      rows={3}
                      value={instruction}
                      onChange={(e) => setInstruction(e.target.value)}
                      placeholder='e.g., "Ye PDF MCQs section mein add kar do" or "Is file ko Pharmacology Chapter 2 mein save karo"'
                      className="w-full px-3.5 py-2.5 rounded-xl bg-white/80 dark:bg-[#0D0A1A]/70 border border-slate-200 dark:border-violet-500/20 text-sm"
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {EXAMPLE_COMMANDS.map((cmd) => (
                        <button
                          key={cmd}
                          type="button"
                          onClick={() => setInstruction(cmd)}
                          className="text-[11px] px-2.5 py-1 rounded-lg bg-violet-500/10 hover:bg-violet-500/20 text-violet-700 dark:text-violet-200 text-left transition-colors"
                        >
                          {cmd}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {analyzing && (
                  <div className="space-y-1.5 p-3 rounded-xl bg-violet-500/10 border border-violet-500/25">
                    <div className="flex items-center justify-between text-xs font-medium text-violet-700 dark:text-violet-200">
                      <span>{analyzeStage || 'Processing...'}</span>
                      <span className="font-mono">{uploadProgress}%</span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-[#0D0A1A] overflow-hidden">
                      <div
                        className="h-full bg-violet-600 transition-all duration-200"
                        style={{ width: `${uploadProgress}%` }}
                      />
                    </div>
                  </div>
                )}

                {analyzeError && !analyzing && (
                  <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-700 dark:text-rose-200">
                    <span className="flex-1 min-w-[200px]">{analyzeError}</span>
                    {analyzeFile && (
                      <button
                        type="button"
                        onClick={runAnalysis}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 text-white font-semibold hover:bg-rose-500"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Retry Analysis</span>
                      </button>
                    )}
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={analyzing || !analyzeFile}
                    className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-sm font-semibold shadow-lg shadow-violet-600/25"
                  >
                    {analyzing ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>{analyzeStage || 'Analyzing Document...'}</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4" />
                        <span>Analyze &amp; Preview</span>
                      </>
                    )}
                  </button>
                </div>
              </form>

              {/* Step 5 & 6: Analysis Preview & Mandatory Admin Confirmation */}
              {preview && (
                <section className="glass-card rounded-2xl p-5 sm:p-6 space-y-5 border-violet-500/40">
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200/70 dark:border-violet-500/20 pb-4">
                    <div className="space-y-1">
                      <p className="text-xs font-semibold text-violet-500 uppercase">
                        Zarha AI Analysis Preview — Confirmation Required
                      </p>
                      <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                        {preview.fileName}
                      </h2>
                      <p className="text-sm text-slate-700 dark:text-violet-100">
                        {preview.assistantReply}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPreview(null)}
                      className="p-2 rounded-lg text-slate-400 hover:text-rose-400"
                      title="Discard analysis"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  {(preview.confidence !== 'high' ||
                    preview.detectedCategory === 'uncertain' ||
                    preview.uncertaintyReason) && (
                    <div className="p-3.5 rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-start gap-2.5 text-xs sm:text-sm text-amber-800 dark:text-amber-100">
                      <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-semibold">
                          Admin Verification Needed ({preview.confidence} confidence)
                        </p>
                        <p className="mt-0.5">
                          {preview.uncertaintyReason ||
                            'Please confirm or select the correct category, subject, and chapter below before publishing.'}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Editable Classification Fields */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-xs font-semibold mb-1">Content Type</label>
                      <select
                        value={confirmCategory}
                        onChange={(e) =>
                          setConfirmCategory(
                            e.target.value as AnalysisPreview['detectedCategory'],
                          )
                        }
                        className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                      >
                        <option value="book">Book</option>
                        <option value="note">Notes</option>
                        <option value="mcq">MCQs</option>
                        <option value="test">Test Paper</option>
                        <option value="past_paper">Past Paper</option>
                        <option value="uncertain">Uncertain (Select One)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold mb-1">
                        Subject {preview.detectedSubject ? `(AI: ${preview.detectedSubject})` : ''}
                      </label>
                      <select
                        value={confirmSubjectId}
                        onChange={(e) => {
                          setConfirmSubjectId(e.target.value);
                          setConfirmChapterId('');
                        }}
                        className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                      >
                        {subjects.length === 0 ? (
                          <option value="">Auto-create: {preview.detectedSubject || 'General Pharmacy'}</option>
                        ) : (
                          subjects.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))
                        )}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold mb-1">
                        Chapter {preview.detectedChapter ? `(AI: ${preview.detectedChapter})` : ''}
                      </label>
                      <select
                        value={confirmChapterId}
                        onChange={(e) => setConfirmChapterId(e.target.value)}
                        className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                      >
                        <option value="">General / Use Detected Chapter</option>
                        {confirmChapters.map((c) => (
                          <option key={c.id} value={c.id}>
                            Ch {c.chapterNumber}: {c.title}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold mb-1">Display Title</label>
                      <input
                        value={confirmTitle}
                        onChange={(e) => setConfirmTitle(e.target.value)}
                        maxLength={BLUEPRINT_LIMITS.materialTitle}
                        placeholder="Title shown on portal cards"
                        className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                      />
                    </div>
                  </div>

                  {(confirmCategory === 'past_paper' || confirmCategory === 'test') && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      {confirmCategory === 'past_paper' && (
                        <div>
                          <label className="block text-xs font-semibold mb-1">Exam Year</label>
                          <input
                            value={confirmYear}
                            onChange={(e) => setConfirmYear(e.target.value)}
                            placeholder="2024"
                            className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm font-mono"
                          />
                        </div>
                      )}
                      {confirmCategory === 'test' && (
                        <div>
                          <label className="block text-xs font-semibold mb-1">Test Duration (min)</label>
                          <input
                            type="number"
                            min={1}
                            max={300}
                            value={confirmDuration}
                            onChange={(e) => setConfirmDuration(Number(e.target.value))}
                            className="w-full px-3 py-2.5 rounded-xl bg-white dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm font-mono"
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {/* Summary & Extracted Counts */}
                  <div className="p-4 rounded-xl bg-slate-100/80 dark:bg-[#0D0A1A]/70 space-y-2">
                    <p className="text-xs font-semibold text-slate-600 dark:text-violet-300 tabular-nums">
                      Extracted Questions: {preview.extractedMcqs.length} MCQs ·{' '}
                      {preview.extractedShortQuestions.length} Short Questions ·{' '}
                      {preview.extractedLongQuestions.length} Long Questions
                    </p>
                    <p className="text-xs sm:text-sm text-slate-700 dark:text-violet-100/90">
                      {preview.summary}
                    </p>
                  </div>

                  {/* Extracted Questions Preview */}
                  {preview.extractedMcqs.length > 0 && (
                    <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
                      <h3 className="text-xs font-bold uppercase text-violet-500">
                        Extracted MCQs Preview
                      </h3>
                      {preview.extractedMcqs.map((m, idx) => (
                        <div
                          key={idx}
                          className="p-3.5 rounded-xl bg-white/70 dark:bg-[#0D0A1A]/60 border border-slate-200 dark:border-violet-500/15 space-y-1.5 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="font-semibold text-slate-900 dark:text-white">
                              {idx + 1}. {m.question}
                            </p>
                            {m.correctIndex === -1 ? (
                              <span className="text-amber-500 font-semibold shrink-0">
                                Needs Review
                              </span>
                            ) : (
                              <span className="text-emerald-500 font-mono font-semibold shrink-0">
                                Key: {LETTERS[m.correctIndex]}
                              </span>
                            )}
                          </div>
                          <p className="text-slate-500 dark:text-violet-200/75">
                            {m.options.map((o, i) => `${LETTERS[i]}) ${o}`).join(' · ')}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}

                  {(preview.extractedShortQuestions.length > 0 ||
                    preview.extractedLongQuestions.length > 0) && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-60 overflow-y-auto">
                      {preview.extractedShortQuestions.length > 0 && (
                        <div className="p-3.5 rounded-xl bg-white/70 dark:bg-[#0D0A1A]/60 border border-slate-200 dark:border-violet-500/15 space-y-1.5">
                          <h4 className="text-xs font-bold text-violet-500">
                            Short Questions ({preview.extractedShortQuestions.length})
                          </h4>
                          {preview.extractedShortQuestions.map((q, i) => (
                            <p key={i} className="text-xs">
                              {i + 1}. {q.question}
                            </p>
                          ))}
                        </div>
                      )}
                      {preview.extractedLongQuestions.length > 0 && (
                        <div className="p-3.5 rounded-xl bg-white/70 dark:bg-[#0D0A1A]/60 border border-slate-200 dark:border-violet-500/15 space-y-1.5">
                          <h4 className="text-xs font-bold text-violet-500">
                            Long Questions ({preview.extractedLongQuestions.length})
                          </h4>
                          {preview.extractedLongQuestions.map((q, i) => (
                            <p key={i} className="text-xs">
                              {i + 1}. {q.question}
                            </p>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Confirmation Buttons */}
                  <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-slate-200/70 dark:border-violet-500/20">
                    <button
                      type="button"
                      disabled={publishing}
                      onClick={() => setPreview(null)}
                      className="px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-500 hover:bg-slate-100 dark:hover:bg-violet-950/40"
                    >
                      Discard
                    </button>
                    <button
                      type="button"
                      disabled={publishing}
                      onClick={handleSaveToReviewQueue}
                      className="btn-outline-animated px-4 py-2.5 rounded-xl text-xs font-semibold"
                    >
                      Save to Review Queue
                    </button>
                    <button
                      type="button"
                      disabled={publishing}
                      onClick={handleConfirmPublish}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-semibold shadow-lg shadow-violet-600/25"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {publishing ? 'Saving...' : 'Confirm & Publish to Section'}
                      </span>
                    </button>
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      )}

      {/* Tab 2: Study Chat */}
      {tab === 'chat' && (
        <div className="glass-card rounded-2xl flex flex-col h-[70vh] min-h-[460px] overflow-hidden">
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
            {messages.map((m, idx) => (
              <div
                key={idx}
                className={`flex gap-3 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                {m.role === 'model' && (
                  <img
                    src="/src/assets/images/zarha_ai_avatar_1797138692616.jpg"
                    alt="Zarha AI"
                    referrerPolicy="no-referrer"
                    className="w-8 h-8 rounded-xl object-cover shrink-0 mt-1"
                  />
                )}
                <div
                  className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-4 py-3 text-sm whitespace-pre-wrap leading-relaxed ${
                    m.role === 'user'
                      ? 'bg-violet-600 text-white'
                      : m.isError
                        ? 'bg-rose-500/10 text-rose-800 dark:text-rose-200 border border-rose-500/30'
                        : 'bg-white/80 dark:bg-[#1C1436] text-slate-900 dark:text-violet-50 border border-slate-200 dark:border-violet-500/20'
                  }`}
                >
                  {m.fileName && (
                    <p className="text-[11px] font-mono opacity-80 mb-1">
                      Attached: {m.fileName}
                    </p>
                  )}
                  <p>{m.text}</p>
                  {m.isError && m.retryPayload && (
                    <button
                      type="button"
                      disabled={chatLoading}
                      onClick={() => handleRetryChat(idx, m.retryPayload!)}
                      className="mt-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-500 disabled:opacity-50"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Retry Message</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
            {chatLoading && (
              <div className="flex items-center gap-2 text-xs text-violet-400">
                <Bot className="w-4 h-4 animate-pulse" />
                <span>Zarha AI is thinking...</span>
              </div>
            )}
          </div>

          <form
            onSubmit={handleSendChat}
            className="p-3 sm:p-4 border-t border-slate-200 dark:border-violet-500/20 bg-white/60 dark:bg-[#130E24]/80 space-y-2"
          >
            {chatFile && (
              <div className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-violet-500/15 text-xs">
                <span className="truncate">Attached: {chatFile.name}</span>
                <button
                  type="button"
                  onClick={() => setChatFile(null)}
                  className="text-rose-400 font-semibold ml-2"
                >
                  Remove
                </button>
              </div>
            )}
            <div className="flex items-center gap-2">
              <label
                title="Attach PDF, image, or text document"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-slate-100 dark:bg-violet-950/60 hover:bg-violet-500/20 cursor-pointer shrink-0"
              >
                <Paperclip className="w-4 h-4 text-violet-500" />
                <input
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.md,.csv"
                  onChange={(e) => {
                    const picked = e.target.files?.[0] || null;
                    if (picked) {
                      const err = validateUploadFile(picked, [
                        '.pdf',
                        '.png',
                        '.jpg',
                        '.jpeg',
                        '.webp',
                        '.txt',
                        '.md',
                        '.csv',
                      ]);
                      if (err) {
                        showToast('Invalid Attachment', 'error', err);
                        e.target.value = '';
                        return;
                      }
                    }
                    setChatFile(picked);
                  }}
                  className="sr-only"
                />
              </label>
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Ask Zarha AI in English, Urdu, or Roman Urdu..."
                className="flex-1 min-h-[44px] px-4 rounded-xl bg-white dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
              />
              <button
                type="submit"
                disabled={chatLoading}
                className="min-h-[44px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center gap-1.5 shrink-0"
              >
                <Send className="w-4 h-4" />
                <span className="hidden sm:inline">Send</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
