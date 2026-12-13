import React, { useEffect, useMemo, useState } from 'react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { BookOpen, Download, Eye, Loader2, Plus, RefreshCw, Search, Upload, X } from 'lucide-react';
import { AdSlot } from './AdSlot';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { findDuplicateMaterial, formatFileSize } from '../lib/duplicateCheck';
import { downloadMaterialFile } from '../lib/fileDownload';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { uploadEducationalFile, validateUploadFile } from '../lib/storageUpload';
import { BLUEPRINT_LIMITS, type Chapter, type Material, type Subject } from '../types';

interface BooksViewProps {
  books: Material[];
  subjects: Subject[];
  chapters: Chapter[];
  initialSubjectId?: string;
  initialChapterId?: string;
  onOpenMaterial: (material: Material) => void;
}

const DEFAULT_COVERS = [
  '/src/assets/images/cover_pharmacology_1797138692294.jpg',
  '/src/assets/images/cover_pharmaceutics_1797138693409.jpg',
];

export function BooksView({
  books,
  subjects,
  chapters,
  initialSubjectId,
  initialChapterId,
  onOpenMaterial,
}: BooksViewProps) {
  const { user, isAdmin } = useAuth();
  const { showToast } = useToast();
  const [search, setSearch] = useState('');
  const [subjectFilter, setSubjectFilter] = useState(initialSubjectId || 'all');
  const [chapterFilter, setChapterFilter] = useState(initialChapterId || 'all');
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  // Upload form state
  const [title, setTitle] = useState('');
  const [subjectId, setSubjectId] = useState(subjects[0]?.id || '');
  const [chapterId, setChapterId] = useState('');
  const [description, setDescription] = useState('');
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [coverFile, setCoverFile] = useState<File | null>(null);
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

  const visibleBooks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return books
      .filter((b) => b.status === 'published' || isAdmin)
      .filter((b) => subjectFilter === 'all' || b.subjectId === subjectFilter)
      .filter((b) => chapterFilter === 'all' || b.chapterId === chapterFilter)
      .filter(
        (b) =>
          !q ||
          b.title.toLowerCase().includes(q) ||
          b.subjectName.toLowerCase().includes(q) ||
          (b.chapterName || '').toLowerCase().includes(q) ||
          (b.fileName || '').toLowerCase().includes(q),
      );
  }, [books, isAdmin, subjectFilter, chapterFilter, search]);

  const totalAccessibleBooks = useMemo(
    () => books.filter((b) => b.status === 'published' || isAdmin).length,
    [books, isAdmin],
  );

  const filterChapters = useMemo(
    () => chapters.filter((c) => subjectFilter === 'all' || c.subjectId === subjectFilter),
    [chapters, subjectFilter],
  );

  const formChapters = useMemo(
    () => chapters.filter((c) => c.subjectId === (subjectId || subjects[0]?.id)),
    [chapters, subjectId, subjects],
  );

  const submitBookUpload = async () => {
    if (!user || !isAdmin) return;
    const selectedSubject = subjects.find((s) => s.id === (subjectId || subjects[0]?.id));
    if (!selectedSubject) {
      showToast('Create a subject first', 'error', 'Add a subject in Admin Panel before uploading books.');
      return;
    }
    if (!pdfFile) {
      showToast('Select a PDF file', 'error');
      return;
    }
    const pdfErr = validateUploadFile(pdfFile, ['.pdf']);
    if (pdfErr) {
      setUploadError(pdfErr);
      showToast('Invalid PDF File', 'error', pdfErr);
      return;
    }
    if (coverFile) {
      const covErr = validateUploadFile(coverFile, ['.png', '.jpg', '.jpeg', '.webp']);
      if (covErr) {
        setUploadError(covErr);
        showToast('Invalid Cover Image', 'error', covErr);
        return;
      }
    }

    const cleanTitle = title.trim().slice(0, BLUEPRINT_LIMITS.materialTitle);
    if (!cleanTitle) {
      showToast('Enter book title', 'error');
      return;
    }

    const duplicate = findDuplicateMaterial(books, {
      category: 'book',
      subjectId: selectedSubject.id,
      title: cleanTitle,
      fileName: pdfFile.name,
      fileSize: pdfFile.size,
    });
    if (duplicate) {
      const dupMsg = `Duplicate detected: "${duplicate.title}" (${duplicate.fileName || duplicate.subjectName}) already exists in this subject.`;
      setUploadError(dupMsg);
      showToast('Duplicate Book Blocked', 'error', dupMsg);
      return;
    }

    setUploading(true);
    setUploadError(null);
    setUploadProgress(0);

    try {
      const uploaded = await uploadEducationalFile(pdfFile, 'books', {
        allowedExtensions: ['.pdf'],
        onProgress: (pct) => setUploadProgress(coverFile ? Math.round(pct * 0.85) : pct),
      });
      if (!uploaded.fileUrl) {
        throw new Error('Storage upload completed without a valid file URL.');
      }

      let coverUrl = '';
      if (coverFile) {
        const cov = await uploadEducationalFile(coverFile, 'covers', {
          allowedExtensions: ['.png', '.jpg', '.jpeg', '.webp'],
          onProgress: (pct) => setUploadProgress(85 + Math.round(pct * 0.15)),
        });
        coverUrl = cov.fileUrl;
      }

      const selectedChapter = chapters.find((c) => c.id === chapterId);
      try {
        await addDoc(collection(db, 'materials'), {
          category: 'book',
          title: cleanTitle,
          subjectId: selectedSubject.id,
          subjectName: selectedSubject.name.slice(0, BLUEPRINT_LIMITS.subjectName),
          chapterId: selectedChapter?.id || '',
          chapterName: selectedChapter
            ? `Ch ${selectedChapter.chapterNumber}: ${selectedChapter.title}`.slice(0, BLUEPRINT_LIMITS.chapterTitle)
            : '',
          description: description.trim().slice(0, BLUEPRINT_LIMITS.materialDescription),
          fileUrl: uploaded.fileUrl,
          fileName: uploaded.fileName.slice(0, BLUEPRINT_LIMITS.fileName),
          fileType: uploaded.fileType,
          fileSize: uploaded.fileSize,
          coverUrl,
          storageProvider: uploaded.storageProvider,
          status: 'published',
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, 'materials');
      }

      showToast('Book uploaded & published', 'success', cleanTitle);
      setTitle('');
      setDescription('');
      setPdfFile(null);
      setCoverFile(null);
      setChapterId('');
      setUploadProgress(0);
      setShowUploadModal(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed';
      setUploadError(msg);
      showToast('Book upload failed', 'error', msg);
    } finally {
      setUploading(false);
    }
  };

  const handleUploadBook = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitBookUpload();
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
              Books Library
            </h1>
            <span className="px-2.5 py-1 rounded-lg bg-violet-500/15 text-violet-700 dark:text-violet-200 font-mono text-xs font-semibold tabular-nums">
              {visibleBooks.length}
              {visibleBooks.length !== totalAccessibleBooks ? ` / ${totalAccessibleBooks}` : ''} Books
            </span>
          </div>
          <p className="text-sm text-slate-500 dark:text-violet-300/75 mt-1">
            Read Pharmacy Technician 2nd Year textbooks inside the portal or download PDFs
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
            <span>Upload PDF Book</span>
          </button>
        )}
      </div>

      {/* Filters */}
      <div className="glass-card rounded-2xl p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search books by title or subject..."
            className="w-full pl-10 pr-3 py-2.5 rounded-xl bg-white/80 dark:bg-[#0D0A1A]/70 border border-slate-200 dark:border-violet-500/20 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
          />
        </div>
        <select
          value={subjectFilter}
          onChange={(e) => {
            setSubjectFilter(e.target.value);
            setChapterFilter('all');
          }}
          aria-label="Filter books by subject"
          className="px-3.5 py-2.5 rounded-xl bg-white/80 dark:bg-[#0D0A1A]/70 border border-slate-200 dark:border-violet-500/20 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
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
          aria-label="Filter books by chapter"
          className="px-3.5 py-2.5 rounded-xl bg-white/80 dark:bg-[#0D0A1A]/70 border border-slate-200 dark:border-violet-500/20 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
        >
          <option value="all">All Chapters</option>
          {filterChapters.map((c) => (
            <option key={c.id} value={c.id}>
              Ch {c.chapterNumber}: {c.title}
            </option>
          ))}
        </select>
      </div>

      {/* Books Grid */}
      {visibleBooks.length === 0 ? (
        <div className="glass-card rounded-2xl p-10 text-center space-y-3">
          <BookOpen className="w-10 h-10 mx-auto text-violet-400" />
          <h2 className="text-base font-semibold text-slate-800 dark:text-violet-100">
            No books found
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-violet-300/75 max-w-md mx-auto">
            {isAdmin
              ? 'Upload a PDF textbook using the button above, or send a PDF to Zarha AI to classify and save it.'
              : 'No textbooks match your current filter yet.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {visibleBooks.map((book, idx) => {
            const coverSrc = book.coverUrl || DEFAULT_COVERS[idx % DEFAULT_COVERS.length];
            const sizeLabel = formatFileSize(book.fileSize);

            return (
              <article
                key={book.id}
                className="glass-card rounded-2xl overflow-hidden flex flex-col justify-between group"
              >
                <div>
                  <div className="relative aspect-[3/4] max-h-64 w-full overflow-hidden bg-[#191230]">
                    <img
                      src={coverSrc}
                      alt={book.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#0D0A1A]/95 via-[#0D0A1A]/30 to-transparent" />
                    {book.status !== 'published' && (
                      <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-md bg-amber-500/90 text-black text-[10px] font-bold uppercase">
                        {book.status.replace('_', ' ')}
                      </span>
                    )}
                    <div className="absolute bottom-3 left-3 right-3">
                      <p className="text-xs font-medium text-violet-200 truncate">
                        {book.subjectName}
                        {book.chapterName ? ` · ${book.chapterName}` : ''}
                      </p>
                      <h3 className="text-base font-bold text-white line-clamp-2 mt-0.5">
                        {book.title}
                      </h3>
                    </div>
                  </div>
                  <div className="px-4 pt-3 space-y-1.5">
                    {book.fileName && (
                      <p className="text-[11px] font-mono text-slate-500 dark:text-violet-300/80 truncate">
                        {book.fileName}
                        {sizeLabel ? ` · ${sizeLabel}` : ''}
                      </p>
                    )}
                    {book.description && (
                      <p className="text-xs text-slate-600 dark:text-violet-200/75 line-clamp-2">
                        {book.description}
                      </p>
                    )}
                  </div>
                </div>

                <div className="p-4 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onOpenMaterial(book)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold transition-colors"
                  >
                    <Eye className="w-4 h-4" />
                    <span>Read PDF</span>
                  </button>
                  {book.fileUrl && (
                    <button
                      type="button"
                      disabled={downloadingId === book.id}
                      onClick={async () => {
                        setDownloadingId(book.id);
                        try {
                          const saved = await downloadMaterialFile(book);
                          showToast('Download started', 'success', saved);
                        } catch (err) {
                          showToast(
                            'Download Failed',
                            'error',
                            err instanceof Error ? err.message : 'Unable to download PDF.',
                          );
                        } finally {
                          setDownloadingId(null);
                        }
                      }}
                      aria-label={`Download ${book.title}`}
                      className="btn-outline-animated inline-flex items-center justify-center p-2.5 rounded-xl text-violet-700 dark:text-violet-200 disabled:opacity-50"
                    >
                      {downloadingId === book.id ? (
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

      {/* Upload Book Modal (Admin) */}
      {showUploadModal && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="glass-card w-full max-w-lg rounded-2xl p-6 space-y-4 bg-white dark:bg-[#150F29]">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Upload PDF Book
              </h2>
              <button
                type="button"
                onClick={() => setShowUploadModal(false)}
                className="p-2 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleUploadBook} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold mb-1">Book Title</label>
                <input
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.materialTitle}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Lippincott Illustrated Reviews: Pharmacology"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                />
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
                    <option value="">Full Book / All Chapters</option>
                    {formChapters.map((c) => (
                      <option key={c.id} value={c.id}>
                        Ch {c.chapterNumber}: {c.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Description</label>
                <textarea
                  rows={2}
                  maxLength={BLUEPRINT_LIMITS.materialDescription}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Edition, author, or syllabus coverage..."
                  className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">PDF File (Max 20 MB)</label>
                <input
                  type="file"
                  required
                  accept=".pdf,application/pdf"
                  onChange={(e) => {
                    const picked = e.target.files?.[0] || null;
                    setUploadError(null);
                    if (picked) {
                      const err = validateUploadFile(picked, ['.pdf']);
                      if (err) {
                        setUploadError(err);
                        setPdfFile(null);
                        e.target.value = '';
                        return;
                      }
                    }
                    setPdfFile(picked);
                  }}
                  className="w-full text-xs file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-violet-600 file:text-white file:font-semibold"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Book Cover Image (Optional)</label>
                <input
                  type="file"
                  accept=".png,.jpg,.jpeg,.webp,image/*"
                  onChange={(e) => {
                    const picked = e.target.files?.[0] || null;
                    setUploadError(null);
                    if (picked) {
                      const err = validateUploadFile(picked, ['.png', '.jpg', '.jpeg', '.webp']);
                      if (err) {
                        setUploadError(err);
                        setCoverFile(null);
                        e.target.value = '';
                        return;
                      }
                    }
                    setCoverFile(picked);
                  }}
                  className="w-full text-xs file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-violet-500/20 file:text-violet-300 file:font-semibold"
                />
              </div>

              {uploading && (
                <div className="space-y-1 p-2.5 rounded-xl bg-violet-500/10 border border-violet-500/20">
                  <div className="flex items-center justify-between text-xs font-medium">
                    <span>Uploading &amp; Saving to Database...</span>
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
                  {pdfFile && (
                    <button
                      type="button"
                      onClick={submitBookUpload}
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
                  className="px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-500 hover:bg-slate-100 dark:hover:bg-violet-950/50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={uploading}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-semibold"
                >
                  <Upload className="w-4 h-4" />
                  <span>{uploading ? `Uploading ${uploadProgress}%...` : 'Publish Book'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <AdSlot placement="library" />
    </div>
  );
}
