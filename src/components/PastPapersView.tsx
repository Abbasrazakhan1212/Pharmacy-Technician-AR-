import React, { useEffect, useMemo, useState } from 'react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { Calendar, Download, Eye, FileArchive, Loader2, Plus, RefreshCw, Search, Upload, X } from 'lucide-react';
import { AdSlot } from './AdSlot';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { findDuplicateMaterial, formatFileSize } from '../lib/duplicateCheck';
import { downloadMaterialFile } from '../lib/fileDownload';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { uploadEducationalFile, validateUploadFile } from '../lib/storageUpload';
import { BLUEPRINT_LIMITS, type Chapter, type Material, type Subject } from '../types';

interface PastPapersViewProps {
  papers: Material[];
  subjects: Subject[];
  chapters: Chapter[];
  initialSubjectId?: string;
  initialChapterId?: string;
  onOpenMaterial: (material: Material) => void;
}

export function PastPapersView({
  papers,
  subjects,
  chapters,
  initialSubjectId,
  initialChapterId,
  onOpenMaterial,
}: PastPapersViewProps) {
  const { user, isAdmin } = useAuth();
  const { showToast } = useToast();
  const [search, setSearch] = useState('');
  const [yearFilter, setYearFilter] = useState('all');
  const [subjectFilter, setSubjectFilter] = useState(initialSubjectId || 'all');
  const [chapterFilter, setChapterFilter] = useState(initialChapterId || 'all');
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [examYear, setExamYear] = useState('2024');
  const [subjectId, setSubjectId] = useState(subjects[0]?.id || '');
  const [chapterId, setChapterId] = useState('');
  const [description, setDescription] = useState('');
  const [paperFile, setPaperFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);

  useEffect(() => {
    setSubjectFilter(initialSubjectId || 'all');
    setChapterFilter(initialChapterId || 'all');
  }, [initialSubjectId, initialChapterId]);

  useEffect(() => {
    if (!subjectId && subjects[0]) {
      setSubjectId(subjects[0].id);
    }
  }, [subjects, subjectId]);

  const availableYears = useMemo(() => {
    const yrs = new Set<string>();
    papers.forEach((p) => {
      if (p.examYear) yrs.add(p.examYear);
    });
    return Array.from(yrs).sort((a, b) => b.localeCompare(a));
  }, [papers]);

  const visiblePapers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return papers
      .filter((p) => p.status === 'published' || isAdmin)
      .filter((p) => yearFilter === 'all' || p.examYear === yearFilter)
      .filter((p) => subjectFilter === 'all' || p.subjectId === subjectFilter)
      .filter((p) => chapterFilter === 'all' || p.chapterId === chapterFilter)
      .filter(
        (p) =>
          !q ||
          p.title.toLowerCase().includes(q) ||
          p.subjectName.toLowerCase().includes(q) ||
          (p.chapterName || '').toLowerCase().includes(q) ||
          (p.examYear || '').toLowerCase().includes(q) ||
          (p.fileName || '').toLowerCase().includes(q),
      );
  }, [papers, isAdmin, yearFilter, subjectFilter, chapterFilter, search]);

  const totalAccessiblePapers = useMemo(
    () => papers.filter((p) => p.status === 'published' || isAdmin).length,
    [papers, isAdmin],
  );

  const filterChapters = useMemo(
    () => chapters.filter((c) => subjectFilter === 'all' || c.subjectId === subjectFilter),
    [chapters, subjectFilter],
  );

  const formChapters = useMemo(
    () => chapters.filter((c) => c.subjectId === (subjectId || subjects[0]?.id)),
    [chapters, subjectId, subjects],
  );

  const submitPaperUpload = async () => {
    if (!user || !isAdmin) return;
    const selectedSubject = subjects.find((s) => s.id === (subjectId || subjects[0]?.id));
    if (!selectedSubject) {
      showToast('Create a subject first', 'error');
      return;
    }
    if (!paperFile) {
      showToast('Select a past paper file', 'error');
      return;
    }
    const fileErr = validateUploadFile(paperFile, ['.pdf', '.png', '.jpg', '.jpeg', '.webp']);
    if (fileErr) {
      setUploadError(fileErr);
      showToast('Invalid File', 'error', fileErr);
      return;
    }

    const cleanTitle = title.trim().slice(0, BLUEPRINT_LIMITS.materialTitle);
    if (!cleanTitle) {
      showToast('Enter past paper title', 'error');
      return;
    }

    const duplicate = findDuplicateMaterial(papers, {
      category: 'past_paper',
      subjectId: selectedSubject.id,
      title: cleanTitle,
      fileName: paperFile.name,
      fileSize: paperFile.size,
    });
    if (duplicate) {
      const dupMsg = `Duplicate detected: "${duplicate.title}" (${duplicate.fileName || duplicate.subjectName}) already exists in Past Papers.`;
      setUploadError(dupMsg);
      showToast('Duplicate Past Paper Blocked', 'error', dupMsg);
      return;
    }

    setUploading(true);
    setUploadError(null);
    setUploadProgress(0);
    try {
      const uploaded = await uploadEducationalFile(paperFile, 'past_papers', {
        allowedExtensions: ['.pdf', '.png', '.jpg', '.jpeg', '.webp'],
        onProgress: (pct) => setUploadProgress(pct),
      });
      if (!uploaded.fileUrl) {
        throw new Error('File upload did not return a storage URL.');
      }

      const selectedChapter = chapters.find((c) => c.id === chapterId);

      try {
        await addDoc(collection(db, 'materials'), {
          category: 'past_paper',
          title: cleanTitle,
          subjectId: selectedSubject.id,
          subjectName: selectedSubject.name.slice(0, BLUEPRINT_LIMITS.subjectName),
          chapterId: selectedChapter?.id || '',
          chapterName: selectedChapter
            ? `Ch ${selectedChapter.chapterNumber}: ${selectedChapter.title}`.slice(0, BLUEPRINT_LIMITS.chapterTitle)
            : '',
          description: description.trim().slice(0, BLUEPRINT_LIMITS.materialDescription),
          examYear: examYear.trim().slice(0, BLUEPRINT_LIMITS.examYear),
          fileUrl: uploaded.fileUrl,
          fileName: uploaded.fileName.slice(0, BLUEPRINT_LIMITS.fileName),
          fileType: uploaded.fileType,
          fileSize: uploaded.fileSize,
          storageProvider: uploaded.storageProvider,
          status: 'published',
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, 'materials');
      }

      showToast('Past paper published', 'success', cleanTitle);
      setTitle('');
      setDescription('');
      setChapterId('');
      setPaperFile(null);
      setUploadProgress(0);
      setShowUploadModal(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed';
      setUploadError(msg);
      showToast('Past paper upload failed', 'error', msg);
    } finally {
      setUploading(false);
    }
  };

  const handleUploadPaper = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitPaperUpload();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
              Past Papers Archive
            </h1>
            <span className="px-2.5 py-1 rounded-lg bg-violet-500/15 text-violet-700 dark:text-violet-200 font-mono text-xs font-semibold tabular-nums">
              {visiblePapers.length}
              {visiblePapers.length !== totalAccessiblePapers ? ` / ${totalAccessiblePapers}` : ''} Papers
            </span>
          </div>
          <p className="text-sm text-slate-500 dark:text-violet-300/75 mt-1">
            Previous annual and supplementary examination papers organized by year and subject
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={() => {
              if (!subjectId && subjects[0]) setSubjectId(subjects[0].id);
              setShowUploadModal(true);
            }}
            className="btn-outline-animated inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold text-violet-700 dark:text-violet-100 bg-violet-500/10 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Upload Past Paper</span>
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="glass-card rounded-2xl p-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by year, title, file, or subject..."
            className="w-full pl-10 pr-3 py-2.5 rounded-xl bg-white/80 dark:bg-[#0D0A1A]/70 border border-slate-200 dark:border-violet-500/20 text-sm"
          />
        </div>
        <select
          value={yearFilter}
          onChange={(e) => setYearFilter(e.target.value)}
          aria-label="Filter past papers by year"
          className="px-3.5 py-2.5 rounded-xl bg-white/80 dark:bg-[#0D0A1A]/70 border border-slate-200 dark:border-violet-500/20 text-sm"
        >
          <option value="all">All Years</option>
          {availableYears.map((yr) => (
            <option key={yr} value={yr}>
              {yr}
            </option>
          ))}
        </select>
        <select
          value={subjectFilter}
          onChange={(e) => {
            setSubjectFilter(e.target.value);
            setChapterFilter('all');
          }}
          aria-label="Filter past papers by subject"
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
          aria-label="Filter past papers by chapter"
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

      {/* Papers List */}
      {visiblePapers.length === 0 ? (
        <div className="glass-card rounded-2xl p-10 text-center space-y-3">
          <FileArchive className="w-10 h-10 mx-auto text-violet-400" />
          <h2 className="text-base font-semibold text-slate-800 dark:text-violet-100">
            No past papers found
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-violet-300/75 max-w-md mx-auto">
            {isAdmin
              ? 'Upload annual or supplementary exam papers here or via Zarha AI.'
              : 'Past papers will appear here once published by the Admin.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {visiblePapers.map((paper) => {
            const sizeLabel = formatFileSize(paper.fileSize);

            return (
              <article
                key={paper.id}
                className="glass-card rounded-2xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs text-violet-600 dark:text-violet-300 font-medium">
                    <span className="truncate">
                      {paper.subjectName}
                      {paper.chapterName ? ` · ${paper.chapterName}` : ''}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {paper.status !== 'published' && (
                        <span className="px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-700 dark:text-amber-300 text-[10px] font-bold uppercase">
                          {paper.status.replace('_', ' ')}
                        </span>
                      )}
                      {paper.examYear && (
                        <span className="inline-flex items-center gap-1 font-mono font-semibold">
                          <Calendar className="w-3.5 h-3.5" />
                          {paper.examYear}
                        </span>
                      )}
                    </div>
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white line-clamp-2">
                    {paper.title}
                  </h3>
                  {paper.fileName && (
                    <p className="text-[11px] font-mono text-slate-500 dark:text-violet-300/80 truncate">
                      {paper.fileName}
                      {sizeLabel ? ` · ${sizeLabel}` : ''}
                    </p>
                  )}
                  {paper.description && (
                    <p className="text-xs text-slate-600 dark:text-violet-200/75 line-clamp-2">
                      {paper.description}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2 pt-2 border-t border-slate-200/70 dark:border-violet-500/15">
                  <button
                    type="button"
                    onClick={() => onOpenMaterial(paper)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold transition-colors"
                  >
                    <Eye className="w-4 h-4" />
                    <span>Read PDF</span>
                  </button>
                  {paper.fileUrl && (
                    <button
                      type="button"
                      disabled={downloadingId === paper.id}
                      onClick={async () => {
                        setDownloadingId(paper.id);
                        try {
                          const saved = await downloadMaterialFile(paper);
                          showToast('Download started', 'success', saved);
                        } catch (err) {
                          showToast(
                            'Download Failed',
                            'error',
                            err instanceof Error ? err.message : 'Unable to download past paper.',
                          );
                        } finally {
                          setDownloadingId(null);
                        }
                      }}
                      aria-label={`Download ${paper.title}`}
                      className="btn-outline-animated inline-flex items-center justify-center p-2 rounded-xl text-violet-700 dark:text-violet-200 disabled:opacity-50"
                    >
                      {downloadingId === paper.id ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Download className="w-4 h-4" />
                      )}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Upload Modal */}
      {showUploadModal && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="glass-card w-full max-w-lg rounded-2xl p-6 space-y-4 bg-white dark:bg-[#150F29]">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Upload Past Paper
              </h2>
              <button
                type="button"
                onClick={() => setShowUploadModal(false)}
                className="p-2 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleUploadPaper} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold mb-1">Paper Title</label>
                  <input
                    type="text"
                    required
                    maxLength={BLUEPRINT_LIMITS.materialTitle}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g., Annual Exam Paper — Paper II"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Exam Year</label>
                  <input
                    type="text"
                    required
                    maxLength={BLUEPRINT_LIMITS.examYear}
                    value={examYear}
                    onChange={(e) => setExamYear(e.target.value)}
                    placeholder="2024"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm font-mono"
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
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                  >
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Chapter (Optional)</label>
                  <select
                    value={chapterId}
                    onChange={(e) => setChapterId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                  >
                    <option value="">Full Syllabus Paper</option>
                    {formChapters.map((c) => (
                      <option key={c.id} value={c.id}>
                        Ch {c.chapterNumber}: {c.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Notes / Session Info</label>
                <input
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.materialDescription}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="e.g., Punjab Pharmacy Council Annual Session"
                  className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Past Paper PDF / Image (Max 20 MB)</label>
                <input
                  type="file"
                  required
                  accept=".pdf,.png,.jpg,.jpeg,.webp"
                  onChange={(e) => {
                    const picked = e.target.files?.[0] || null;
                    setUploadError(null);
                    if (picked) {
                      const err = validateUploadFile(picked, ['.pdf', '.png', '.jpg', '.jpeg', '.webp']);
                      if (err) {
                        setUploadError(err);
                        setPaperFile(null);
                        e.target.value = '';
                        return;
                      }
                    }
                    setPaperFile(picked);
                  }}
                  className="w-full text-xs file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-violet-600 file:text-white file:font-semibold"
                />
              </div>

              {uploading && (
                <div className="space-y-1 p-2.5 rounded-xl bg-violet-500/10 border border-violet-500/20">
                  <div className="flex items-center justify-between text-xs font-medium">
                    <span>Uploading &amp; Saving Past Paper...</span>
                    <span className="font-mono">{uploadProgress}%</span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-[#0D0A1A] overflow-hidden">
                    <div
                      className="h-full bg-violet-600 transition-all duration-200"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                </div>
              )}

              {uploadError && !uploading && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-between gap-2 text-xs text-rose-600 dark:text-rose-200">
                  <span className="flex-1">{uploadError}</span>
                  {paperFile && (
                    <button
                      type="button"
                      onClick={submitPaperUpload}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 text-white font-semibold shrink-0"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Retry</span>
                    </button>
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowUploadModal(false)}
                  className="px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-500"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploading}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-semibold"
                >
                  <Upload className="w-4 h-4" />
                  <span>{uploading ? `Uploading ${uploadProgress}%...` : 'Publish Paper'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <AdSlot placement="archive" />
    </div>
  );
}
