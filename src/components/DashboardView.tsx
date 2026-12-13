import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Bot,
  CheckSquare,
  ClipboardCheck,
  Download,
  FileArchive,
  FileText,
  FolderOpen,
  Loader2,
  Search,
} from 'lucide-react';
import { motion } from 'motion/react';
import { AdSlot } from './AdSlot';
import { useToast } from '../context/ToastContext';
import { downloadMaterialFile } from '../lib/fileDownload';
import type {
  Chapter,
  Material,
  MCQItem,
  NavSection,
  Subject,
  TestPaper,
} from '../types';

interface DashboardViewProps {
  subjects: Subject[];
  chapters: Chapter[];
  materials: Material[];
  mcqs: MCQItem[];
  tests: TestPaper[];
  loading: boolean;
  onNavigate: (section: NavSection, subjectId?: string, chapterId?: string) => void;
  onOpenMaterial: (material: Material) => void;
}

export function DashboardView({
  subjects,
  chapters,
  materials,
  mcqs,
  tests,
  loading,
  onNavigate,
  onOpenMaterial,
}: DashboardViewProps) {
  const { showToast } = useToast();
  const [searchQuery, setSearchQuery] = useState('');
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const publishedMaterials = useMemo(
    () => materials.filter((m) => m.status === 'published'),
    [materials],
  );
  const publishedMcqs = useMemo(
    () => mcqs.filter((m) => m.status === 'published'),
    [mcqs],
  );
  const publishedTests = useMemo(
    () => tests.filter((t) => t.status === 'published'),
    [tests],
  );

  const booksCount = publishedMaterials.filter((m) => m.category === 'book').length;
  const notesCount = publishedMaterials.filter((m) => m.category === 'note').length;
  const pastPapersCount = publishedMaterials.filter((m) => m.category === 'past_paper').length;

  const recentMaterials = useMemo(
    () => publishedMaterials.slice(0, 6),
    [publishedMaterials],
  );

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return null;
    const matchedMaterials = publishedMaterials
      .filter(
        (m) =>
          m.title.toLowerCase().includes(q) ||
          m.subjectName.toLowerCase().includes(q) ||
          (m.chapterName || '').toLowerCase().includes(q) ||
          (m.examYear || '').toLowerCase().includes(q),
      )
      .slice(0, 8);
    const matchedTests = publishedTests
      .filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.subjectName.toLowerCase().includes(q),
      )
      .slice(0, 4);
    const matchedMcqs = publishedMcqs
      .filter(
        (m) =>
          m.question.toLowerCase().includes(q) ||
          m.subjectName.toLowerCase().includes(q),
      )
      .slice(0, 4);
    return { matchedMaterials, matchedTests, matchedMcqs };
  }, [searchQuery, publishedMaterials, publishedTests, publishedMcqs]);

  const stats = [
    { label: 'Uploaded Books', count: booksCount, icon: BookOpen, section: 'books' as NavSection },
    { label: 'Study Notes', count: notesCount, icon: FileText, section: 'notes' as NavSection },
    { label: 'Practice MCQs', count: publishedMcqs.length, icon: CheckSquare, section: 'mcqs' as NavSection },
    { label: 'Online Tests', count: publishedTests.length, icon: ClipboardCheck, section: 'tests' as NavSection },
    { label: 'Past Papers', count: pastPapersCount, icon: FileArchive, section: 'past_papers' as NavSection },
  ];

  const categoryLabel = (cat: Material['category']) => {
    if (cat === 'book') return 'Book';
    if (cat === 'note') return 'Note';
    return 'Past Paper';
  };

  return (
    <div className="space-y-8">
      {/* Welcome Hero Banner */}
      <motion.section
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25 }}
        className="relative overflow-hidden rounded-3xl border border-violet-500/25 shadow-xl"
      >
        <img
          src="/src/assets/images/hero_pharmacy_portal_1797138692022.jpg"
          alt="Pharmacy Technician Laboratory"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#0D0A1A]/95 via-[#170F30]/85 to-[#1D123D]/55" />
        <div className="relative z-10 p-6 sm:p-8 lg:p-10 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="max-w-2xl space-y-3">
            <p className="text-xs font-semibold tracking-wider text-violet-300 uppercase">
              Pharmacy Technician 2nd Year (AR)
            </p>
            <h1 className="font-display text-2xl sm:text-4xl font-bold text-white leading-tight text-balance">
              Master Pharmacology, Pharmaceutics &amp; Clinical Practice
            </h1>
            <p className="text-sm sm:text-base text-violet-100/80 max-w-xl leading-relaxed">
              Access organized textbooks, chapter-wise notes, AI-extracted MCQ drills, timed online assessments, past papers, and Zarha AI Study Assistant.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('zarha_ai')}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold shadow-lg shadow-violet-600/30 transition-all whitespace-nowrap"
            >
              <Bot className="w-4 h-4" />
              <span>Ask Zarha AI</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('mcqs')}
              className="btn-outline-animated inline-flex items-center gap-2 px-5 py-3 rounded-xl text-sm font-semibold text-white bg-white/5 whitespace-nowrap"
            >
              <span>Practice MCQs</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </motion.section>

      {/* Global Search Bar */}
      <section aria-label="Portal Search" className="space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 dark:text-violet-300/70 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search books, notes, MCQs, tests, past papers, or subjects..."
            className="w-full pl-11 pr-4 py-3.5 rounded-2xl glass-card text-sm text-slate-900 dark:text-violet-50 placeholder:text-slate-400 dark:placeholder:text-violet-300/50 focus:outline-none focus:ring-2 focus:ring-violet-500"
          />
        </div>

        {searchResults && (
          <div className="glass-card rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-slate-600 dark:text-violet-300">
                Search Results for &ldquo;{searchQuery}&rdquo;
              </p>
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="text-xs text-violet-600 dark:text-violet-300 hover:underline"
              >
                Clear
              </button>
            </div>
            {searchResults.matchedMaterials.length === 0 &&
            searchResults.matchedTests.length === 0 &&
            searchResults.matchedMcqs.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-violet-200/70 py-2">
                No matching study materials found.
              </p>
            ) : (
              <div className="divide-y divide-slate-200/70 dark:divide-violet-500/15">
                {searchResults.matchedMaterials.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onOpenMaterial(item)}
                    className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-violet-500/5 px-2 rounded-lg transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-violet-50 truncate">
                        {item.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-violet-300/70 truncate">
                        {categoryLabel(item.category)} · {item.subjectName}
                        {item.chapterName ? ` · ${item.chapterName}` : ''}
                      </p>
                    </div>
                    <ArrowRight className="w-4 h-4 text-violet-400 shrink-0" />
                  </button>
                ))}
                {searchResults.matchedTests.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onNavigate('tests')}
                    className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-violet-500/5 px-2 rounded-lg transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-violet-50 truncate">
                        {t.title}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-violet-300/70 truncate">
                        Online Test · {t.subjectName} · {t.durationMinutes} min
                      </p>
                    </div>
                    <ArrowRight className="w-4 h-4 text-violet-400 shrink-0" />
                  </button>
                ))}
                {searchResults.matchedMcqs.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onNavigate('mcqs')}
                    className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-violet-500/5 px-2 rounded-lg transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-violet-50 truncate">
                        {m.question}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-violet-300/70 truncate">
                        MCQ · {m.subjectName}
                      </p>
                    </div>
                    <ArrowRight className="w-4 h-4 text-violet-400 shrink-0" />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* KPI Metrics Row */}
      <section aria-label="Portal Totals" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
        {stats.map((stat) => {
          const Icon = stat.icon;
          return (
            <button
              key={stat.label}
              type="button"
              onClick={() => onNavigate(stat.section)}
              className="glass-card rounded-2xl p-4 text-left hover:border-violet-400/50 transition-all group"
            >
              <div className="flex items-center justify-between mb-3">
                <span className="p-2 rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-300">
                  <Icon className="w-4 h-4" />
                </span>
                <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-violet-400 group-hover:translate-x-0.5 transition-all" />
              </div>
              <p className="font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
                {loading ? '—' : stat.count}
              </p>
              <p className="text-xs font-medium text-slate-600 dark:text-violet-200/75 mt-1">
                {stat.label}
              </p>
            </button>
          );
        })}
      </section>

      {/* Subject & Chapter Shortcuts */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
              Subjects &amp; Chapter Shortcuts
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-violet-300/75">
              Jump straight to Pharmacy Technician 2nd Year syllabus subjects
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('admin')}
            className="text-xs font-semibold text-violet-600 dark:text-violet-300 hover:underline whitespace-nowrap"
          >
            Manage Subjects
          </button>
        </div>

        {subjects.length === 0 ? (
          <div className="glass-card rounded-2xl p-6 text-center space-y-3">
            <FolderOpen className="w-8 h-8 mx-auto text-violet-400" />
            <p className="text-sm font-medium text-slate-700 dark:text-violet-100">
              No subjects configured yet
            </p>
            <p className="text-xs text-slate-500 dark:text-violet-300/70 max-w-md mx-auto">
              Sign in as Admin to create your 2nd Year subjects (Pharmacology, Pharmaceutics, Pharmacognosy, etc.) or initialize the curriculum from the Admin Panel.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {subjects.map((subject) => {
              const subjChapters = chapters.filter((c) => c.subjectId === subject.id);
              const subjMaterialCount = publishedMaterials.filter(
                (m) => m.subjectId === subject.id,
              ).length;
              const subjMcqCount = publishedMcqs.filter(
                (m) => m.subjectId === subject.id,
              ).length;
              const subjTestCount = publishedTests.filter(
                (t) => t.subjectId === subject.id,
              ).length;

              return (
                <div
                  key={subject.id}
                  className="glass-card rounded-2xl p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-1.5">
                    <p className="text-xs font-mono text-violet-600 dark:text-violet-300">
                      {subject.code} · {subjChapters.length} chapters
                    </p>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      {subject.name}
                    </h3>
                    {subject.description && (
                      <p className="text-xs text-slate-600 dark:text-violet-200/70 line-clamp-2">
                        {subject.description}
                      </p>
                    )}
                  </div>

                  {subjChapters.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {subjChapters.slice(0, 3).map((ch) => (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => onNavigate('notes', subject.id, ch.id)}
                          className="text-xs px-2.5 py-1 rounded-lg bg-violet-500/10 hover:bg-violet-500/20 text-violet-700 dark:text-violet-200 transition-colors truncate max-w-full"
                        >
                          Ch {ch.chapterNumber}: {ch.title}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="pt-3 border-t border-slate-200/70 dark:border-violet-500/15 flex items-center justify-between text-xs">
                    <span className="text-slate-500 dark:text-violet-300/75 tabular-nums">
                      {subjMaterialCount} files · {subjMcqCount} MCQs · {subjTestCount} tests
                    </span>
                    <button
                      type="button"
                      onClick={() => onNavigate('books', subject.id)}
                      className="font-semibold text-violet-600 dark:text-violet-300 hover:underline"
                    >
                      Explore
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Recently Uploaded Content */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
            Recently Uploaded Content
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('books')}
            className="text-xs font-semibold text-violet-600 dark:text-violet-300 hover:underline"
          >
            View Library
          </button>
        </div>

        {recentMaterials.length === 0 ? (
          <div className="glass-card rounded-2xl p-6 text-center space-y-2">
            <p className="text-sm font-medium text-slate-700 dark:text-violet-100">
              No published materials yet
            </p>
            <p className="text-xs text-slate-500 dark:text-violet-300/75">
              Uploaded PDFs, books, notes, and past papers approved by the Admin will appear here automatically.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {recentMaterials.map((item) => (
              <article
                key={item.id}
                className="glass-card rounded-2xl p-4 hover:border-violet-400/50 transition-all flex flex-col justify-between gap-3"
              >
                <div className="space-y-1">
                  <p className="text-xs text-violet-600 dark:text-violet-300 font-medium">
                    {categoryLabel(item.category)} · {item.subjectName}
                  </p>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white line-clamp-2">
                    {item.title}
                  </h3>
                  {item.chapterName && (
                    <p className="text-xs text-slate-500 dark:text-violet-300/75 truncate">
                      {item.chapterName}
                    </p>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-violet-300/70 pt-2 border-t border-slate-200/60 dark:border-violet-500/15">
                  <span className="truncate font-mono text-[11px]">
                    {item.fileName || 'Written Note'}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    {(item.fileUrl || item.contentText) && (
                      <button
                        type="button"
                        disabled={downloadingId === item.id}
                        onClick={async () => {
                          setDownloadingId(item.id);
                          try {
                            const saved = await downloadMaterialFile(item);
                            showToast('Download started', 'success', saved);
                          } catch (err) {
                            showToast(
                              'Download failed',
                              'error',
                              err instanceof Error ? err.message : 'Unable to download file',
                            );
                          } finally {
                            setDownloadingId(null);
                          }
                        }}
                        aria-label={`Download ${item.title}`}
                        className="p-1.5 rounded-lg text-violet-600 dark:text-violet-300 hover:bg-violet-500/15 disabled:opacity-50"
                      >
                        {downloadingId === item.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenMaterial(item)}
                      className="text-violet-600 dark:text-violet-300 font-semibold hover:underline"
                    >
                      Open
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <AdSlot placement="dashboard" />
    </div>
  );
}
