import React, { useEffect, useMemo, useState } from 'react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import {
  Download,
  Eye,
  FileImage,
  FileText,
  Loader2,
  PenLine,
  Plus,
  RefreshCw,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { AdSlot } from './AdSlot';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { findDuplicateMaterial, formatFileSize } from '../lib/duplicateCheck';
import { downloadMaterialFile } from '../lib/fileDownload';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { uploadEducationalFile, validateUploadFile } from '../lib/storageUpload';
import { BLUEPRINT_LIMITS, type Chapter, type Material, type Subject } from '../types';

interface NotesViewProps {
  notes: Material[];
  subjects: Subject[];
  chapters: Chapter[];
  initialSubjectId?: string;
  initialChapterId?: string;
  onOpenMaterial: (material: Material) => void;
}

export function NotesView({
  notes,
  subjects,
  chapters,
  initialSubjectId,
  initialChapterId,
  onOpenMaterial,
}: NotesViewProps) {
  const { user, isAdmin } = useAuth();
  const { showToast } = useToast();
  const [search, setSearch] = useState('');
  const [subjectFilter, setSubjectFilter] = useState(initialSubjectId || 'all');
  const [chapterFilter, setChapterFilter] = useState(initialChapterId || 'all');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [noteMode, setNoteMode] = useState<'file' | 'manual'>('file');
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [subjectId, setSubjectId] = useState(subjects[0]?.id || '');
  const [chapterId, setChapterId] = useState('');
  const [description, setDescription] = useState('');
  const [contentText, setContentText] = useState('');
  const [noteFile, setNoteFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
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

  const visibleNotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return notes
      .filter((n) => n.status === 'published' || isAdmin)
      .filter((n) => subjectFilter === 'all' || n.subjectId === subjectFilter)
      .filter((n) => chapterFilter === 'all' || n.chapterId === chapterFilter)
      .filter(
        (n) =>
          !q ||
          n.title.toLowerCase().includes(q) ||
          n.subjectName.toLowerCase().includes(q) ||
          (n.chapterName || '').toLowerCase().includes(q) ||
          (n.fileName || '').toLowerCase().includes(q) ||
          (n.contentText || '').toLowerCase().includes(q),
      );
  }, [notes, isAdmin, subjectFilter, chapterFilter, search]);

  const totalAccessibleNotes = useMemo(
    () => notes.filter((n) => n.status === 'published' || isAdmin).length,
    [notes, isAdmin],
  );

  const filterChapters = useMemo(
    () => chapters.filter((c) => subjectFilter === 'all' || c.subjectId === subjectFilter),
    [chapters, subjectFilter],
  );

  const formChapters = useMemo(
    () => chapters.filter((c) => c.subjectId === (subjectId || subjects[0]?.id)),
    [chapters, subjectId, subjects],
  );

  const submitNote = async () => {
    if (!user || !isAdmin) return;
    const selectedSubject = subjects.find((s) => s.id === (subjectId || subjects[0]?.id));
    if (!selectedSubject) {
      showToast('Create a subject first', 'error');
      return;
    }

    const cleanTitle = title.trim().slice(0, BLUEPRINT_LIMITS.materialTitle);
    if (!cleanTitle) {
      showToast('Please enter a note title', 'error');
      return;
    }
    if (noteMode === 'file') {
      if (!noteFile) {
        showToast('Please select a PDF, image, or document file', 'error');
        return;
      }
      const err = validateUploadFile(noteFile);
      if (err) {
        setUploadError(err);
        showToast('Invalid File', 'error', err);
        return;
      }
    }
    if (noteMode === 'manual' && !contentText.trim()) {
      showToast('Please enter the written note content', 'error');
      return;
    }

    const duplicate = findDuplicateMaterial(notes, {
      category: 'note',
      subjectId: selectedSubject.id,
      title: cleanTitle,
      fileName: noteMode === 'file' ? noteFile?.name : undefined,
      fileSize: noteMode === 'file' ? noteFile?.size : undefined,
    });
    if (duplicate) {
      const dupMsg = `Duplicate detected: "${duplicate.title}" already exists in this subject.`;
      setUploadError(dupMsg);
      showToast('Duplicate Note Blocked', 'error', dupMsg);
      return;
    }

    setSaving(true);
    setUploadError(null);
    setUploadProgress(0);
    try {
      let fileUrl = '';
      let fileName = '';
      let fileType = 'text/plain';
      let fileSize = 0;
      let storageProvider: 'firebase' | 'server' | 'manual' = 'manual';

      if (noteMode === 'file' && noteFile) {
        const uploaded = await uploadEducationalFile(noteFile, 'notes', {
          onProgress: (pct) => setUploadProgress(pct),
        });
        if (!uploaded.fileUrl) {
          throw new Error('File upload did not return a valid storage URL.');
        }
        fileUrl = uploaded.fileUrl;
        fileName = uploaded.fileName.slice(0, BLUEPRINT_LIMITS.fileName);
        fileType = uploaded.fileType;
        fileSize = uploaded.fileSize;
        storageProvider = uploaded.storageProvider;
      }

      const selectedChapter = chapters.find((c) => c.id === chapterId);
      try {
        await addDoc(collection(db, 'materials'), {
          category: 'note',
          title: cleanTitle,
          subjectId: selectedSubject.id,
          subjectName: selectedSubject.name.slice(0, BLUEPRINT_LIMITS.subjectName),
          chapterId: selectedChapter?.id || '',
          chapterName: selectedChapter
            ? `Ch ${selectedChapter.chapterNumber}: ${selectedChapter.title}`.slice(0, BLUEPRINT_LIMITS.chapterTitle)
            : '',
          description: description.trim().slice(0, BLUEPRINT_LIMITS.materialDescription),
          contentText:
            noteMode === 'manual'
              ? contentText.trim().slice(0, BLUEPRINT_LIMITS.contentText)
              : '',
          fileUrl,
          fileName,
          fileType,
          fileSize,
          storageProvider,
          status: 'published',
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, 'materials');
      }

      showToast('Study note saved', 'success', cleanTitle);
      setTitle('');
      setDescription('');
      setContentText('');
      setNoteFile(null);
      setChapterId('');
      setUploadProgress(0);
      setShowCreateModal(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Save failed';
      setUploadError(msg);
      showToast('Could not save note', 'error', msg);
    } finally {
      setSaving(false);
    }
  };

  const handleCreateNote = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitNote();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
              Study Notes
            </h1>
            <span className="px-2.5 py-1 rounded-lg bg-violet-500/15 text-violet-700 dark:text-violet-200 font-mono text-xs font-semibold tabular-nums">
              {visibleNotes.length}
              {visibleNotes.length !== totalAccessibleNotes ? ` / ${totalAccessibleNotes}` : ''} Notes
            </span>
          </div>
          <p className="text-sm text-slate-500 dark:text-violet-300/75 mt-1">
            Subject-wise &amp; chapter-wise PDF notes, lecture images, documents, and written summaries
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={() => {
              if (!subjectId && subjects[0]) setSubjectId(subjects[0].id);
              setShowCreateModal(true);
            }}
            className="btn-outline-animated inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold text-violet-700 dark:text-violet-100 bg-violet-500/10 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Add Study Note</span>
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
            placeholder="Search notes..."
            className="w-full pl-10 pr-3 py-2.5 rounded-xl bg-white/80 dark:bg-[#0D0A1A]/70 border border-slate-200 dark:border-violet-500/20 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
          />
        </div>
        <select
          value={subjectFilter}
          onChange={(e) => {
            setSubjectFilter(e.target.value);
            setChapterFilter('all');
          }}
          aria-label="Filter notes by subject"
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
          aria-label="Filter notes by chapter"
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

      {/* Notes List */}
      {visibleNotes.length === 0 ? (
        <div className="glass-card rounded-2xl p-10 text-center space-y-3">
          <FileText className="w-10 h-10 mx-auto text-violet-400" />
          <h2 className="text-base font-semibold text-slate-800 dark:text-violet-100">
            No study notes available
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-violet-300/75 max-w-md mx-auto">
            {isAdmin
              ? 'Upload PDF notes, lecture images, or write notes manually.'
              : 'No notes match your search or selected filters.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {visibleNotes.map((note) => {
            const isImage = note.fileType?.startsWith('image/');
            const sizeLabel = formatFileSize(note.fileSize);

            return (
              <article
                key={note.id}
                className="glass-card rounded-2xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs text-violet-600 dark:text-violet-300 font-medium">
                    <span className="truncate">
                      {note.subjectName}
                      {note.chapterName ? ` · ${note.chapterName}` : ''}
                    </span>
                    <span className="shrink-0 flex items-center gap-1.5">
                      {note.status !== 'published' && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-500 text-[10px] font-bold uppercase">
                          {note.status}
                        </span>
                      )}
                      {isImage ? (
                        <FileImage className="w-4 h-4" />
                      ) : note.storageProvider === 'manual' ? (
                        <PenLine className="w-4 h-4" />
                      ) : (
                        <FileText className="w-4 h-4" />
                      )}
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white line-clamp-2">
                    {note.title}
                  </h3>
                  {note.fileName && (
                    <p className="text-[11px] font-mono text-slate-500 dark:text-violet-300/75 truncate">
                      {note.fileName}
                      {sizeLabel ? ` · ${sizeLabel}` : ''}
                    </p>
                  )}
                  {(note.description || note.contentText) && (
                    <p className="text-xs text-slate-600 dark:text-violet-200/75 line-clamp-3">
                      {note.description || note.contentText}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2 pt-2 border-t border-slate-200/70 dark:border-violet-500/15">
                  <button
                    type="button"
                    onClick={() => onOpenMaterial(note)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold transition-colors"
                  >
                    <Eye className="w-4 h-4" />
                    <span>Preview</span>
                  </button>
                  {(note.fileUrl || note.contentText) && (
                    <button
                      type="button"
                      disabled={downloadingId === note.id}
                      onClick={async () => {
                        setDownloadingId(note.id);
                        try {
                          const saved = await downloadMaterialFile(note);
                          showToast('Download started', 'success', saved);
                        } catch (err) {
                          showToast(
                            'Download Failed',
                            'error',
                            err instanceof Error ? err.message : 'Unable to download note.',
                          );
                        } finally {
                          setDownloadingId(null);
                        }
                      }}
                      aria-label={`Download ${note.title}`}
                      className="btn-outline-animated inline-flex items-center justify-center p-2 rounded-xl text-violet-700 dark:text-violet-200 disabled:opacity-50"
                    >
                      {downloadingId === note.id ? (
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

      {/* Create Note Modal */}
      {showCreateModal && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="glass-card w-full max-w-xl rounded-2xl p-6 space-y-4 bg-white dark:bg-[#150F29] max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Add Study Note
              </h2>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-2 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex gap-2 p-1 rounded-xl bg-slate-100 dark:bg-[#0D0A1A]">
              <button
                type="button"
                onClick={() => setNoteMode('file')}
                className={`flex-1 py-2 rounded-lg text-xs font-semibold transition-colors ${
                  noteMode === 'file'
                    ? 'bg-violet-600 text-white'
                    : 'text-slate-600 dark:text-violet-300'
                }`}
              >
                Upload PDF / Image / Doc
              </button>
              <button
                type="button"
                onClick={() => setNoteMode('manual')}
                className={`flex-1 py-2 rounded-lg text-xs font-semibold transition-colors ${
                  noteMode === 'manual'
                    ? 'bg-violet-600 text-white'
                    : 'text-slate-600 dark:text-violet-300'
                }`}
              >
                Write Note Manually
              </button>
            </div>

            <form onSubmit={handleCreateNote} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold mb-1">Note Title</label>
                <input
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.materialTitle}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Cholinergic Agonists & Antagonists Summary"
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
                  <label className="block text-xs font-semibold mb-1">Chapter</label>
                  <select
                    value={chapterId}
                    onChange={(e) => setChapterId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                  >
                    <option value="">General Subject Note</option>
                    {formChapters.map((c) => (
                      <option key={c.id} value={c.id}>
                        Ch {c.chapterNumber}: {c.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Short Summary</label>
                <input
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.materialDescription}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Key topics covered in this note..."
                  className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm"
                />
              </div>

              {noteMode === 'file' ? (
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Attach PDF, Image, or Document (Max 20 MB)
                  </label>
                  <input
                    type="file"
                    required
                    accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.md,.csv,.doc,.docx"
                    onChange={(e) => {
                      const picked = e.target.files?.[0] || null;
                      setUploadError(null);
                      if (picked) {
                        const err = validateUploadFile(picked);
                        if (err) {
                          setUploadError(err);
                          setNoteFile(null);
                          e.target.value = '';
                          return;
                        }
                      }
                      setNoteFile(picked);
                    }}
                    className="w-full text-xs file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:bg-violet-600 file:text-white file:font-semibold"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-semibold mb-1">Written Note Content</label>
                  <textarea
                    required
                    rows={8}
                    maxLength={BLUEPRINT_LIMITS.contentText}
                    value={contentText}
                    onChange={(e) => setContentText(e.target.value)}
                    placeholder="Type or paste structured study notes, mechanisms, dosages, or Urdu/English definitions..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 text-sm leading-relaxed"
                  />
                </div>
              )}

              {saving && noteMode === 'file' && (
                <div className="space-y-1 p-2.5 rounded-xl bg-violet-500/10 border border-violet-500/20">
                  <div className="flex items-center justify-between text-xs font-medium">
                    <span>Uploading &amp; Saving Note...</span>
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

              {uploadError && !saving && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-between gap-2 text-xs text-rose-600 dark:text-rose-200">
                  <span className="flex-1">{uploadError}</span>
                  <button
                    type="button"
                    onClick={submitNote}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 text-white font-semibold shrink-0"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Retry</span>
                  </button>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-500"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-semibold"
                >
                  <Upload className="w-4 h-4" />
                  <span>{saving ? (noteMode === 'file' ? `Uploading ${uploadProgress}%...` : 'Saving...') : 'Publish Note'}</span>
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
