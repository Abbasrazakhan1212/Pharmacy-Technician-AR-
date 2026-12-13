import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Maximize2,
  Minimize2,
  RefreshCw,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useToast } from '../context/ToastContext';
import {
  downloadMaterialFile,
  fetchVerifiedFileBytes,
  isPdfMaterial,
  resolveMaterialFileUrls,
} from '../lib/fileDownload';
import type { Material } from '../types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfViewerModalProps {
  material: Material | null;
  onClose: () => void;
}

export function PdfViewerModal({ material, onClose }: PdfViewerModalProps) {
  const { showToast } = useToast();
  const modalContainerRef = useRef<HTMLDivElement | null>(null);
  const viewportWrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<pdfjsLib.RenderTask | null>(null);

  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [zoomScale, setZoomScale] = useState(1);
  const [fitWidthScale, setFitWidthScale] = useState(1);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [renderingPage, setRenderingPage] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const isPdf = Boolean(
    material?.fileUrl &&
      isPdfMaterial(material.fileUrl, material.fileName, material.fileType),
  );

  const isImage = Boolean(
    material?.fileUrl &&
      (material.fileType?.toLowerCase().startsWith('image/') ||
        /\.(png|jpe?g|webp|gif)$/i.test(material.fileName || material.fileUrl || '')),
  );

  const resolvedUrls = material?.fileUrl
    ? resolveMaterialFileUrls(
        material.fileUrl,
        material.fileName,
        material.fileType,
        material.title,
      )
    : null;

  // Load PDF document bytes safely via fetchVerifiedFileBytes
  useEffect(() => {
    if (!material || !material.fileUrl || !isPdf) {
      setPdfDoc(null);
      setNumPages(0);
      setPageNumber(1);
      setPageInput('1');
      setPdfError(null);
      setLoadingPdf(false);
      return;
    }

    const abortController = new AbortController();
    let activeTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    let cancelled = false;

    const loadPdf = async () => {
      setLoadingPdf(true);
      setPdfError(null);
      setPdfDoc(null);
      setNumPages(0);
      setPageNumber(1);
      setPageInput('1');
      setZoomScale(1);

      try {
        const { bytes } = await fetchVerifiedFileBytes(
          material.fileUrl!,
          material.fileName,
          material.fileType,
          material.title,
          abortController.signal,
        );
        if (cancelled) return;

        const loadingTask = pdfjsLib.getDocument({
          data: bytes,
          useWorkerFetch: false,
        });
        activeTask = loadingTask;
        const activeDoc = await loadingTask.promise;
        if (cancelled) {
          await loadingTask.destroy();
          return;
        }

        setPdfDoc(activeDoc);
        setNumPages(activeDoc.numPages);
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === 'AbortError')) {
          return;
        }
        const msg =
          err instanceof Error
            ? err.message
            : 'Unable to open this PDF document. Please try downloading instead.';
        setPdfError(msg);
      } finally {
        if (!cancelled) {
          setLoadingPdf(false);
        }
      }
    };

    loadPdf();

    return () => {
      cancelled = true;
      abortController.abort();
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
      }
      if (activeTask) {
        activeTask.destroy().catch(() => {});
      }
    };
  }, [material, isPdf, reloadNonce]);

  // Compute responsive Fit-Width base scale for current page & container width
  const renderCurrentPage = useCallback(async () => {
    if (!pdfDoc || !canvasRef.current || !viewportWrapRef.current) return;

    if (renderTaskRef.current) {
      try {
        renderTaskRef.current.cancel();
      } catch {
        // ignore
      }
    }

    setRenderingPage(true);
    try {
      const page = await pdfDoc.getPage(pageNumber);
      const unscaledViewport = page.getViewport({ scale: 1 });
      const wrapWidth = Math.max(260, viewportWrapRef.current.clientWidth - 24);
      const computedFit = Math.min(2.2, Math.max(0.45, wrapWidth / unscaledViewport.width));
      setFitWidthScale(computedFit);

      const effectiveScale = computedFit * zoomScale;
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const viewport = page.getViewport({ scale: effectiveScale });
      const canvas = canvasRef.current;
      const context = canvas.getContext('2d');
      if (!context) return;

      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;

      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, viewport.width, viewport.height);

      const renderTask = page.render({
        canvasContext: context,
        viewport,
        canvas,
      });
      renderTaskRef.current = renderTask;
      await renderTask.promise;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!msg.includes('Rendering cancelled')) {
        setPdfError('Failed to render PDF page. Try zooming or reloading the document.');
      }
    } finally {
      setRenderingPage(false);
    }
  }, [pdfDoc, pageNumber, zoomScale]);

  useEffect(() => {
    renderCurrentPage();
  }, [renderCurrentPage]);

  // Re-render cleanly on window/fullscreen resize
  useEffect(() => {
    if (!pdfDoc) return;
    const handleResize = () => {
      renderCurrentPage();
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [pdfDoc, renderCurrentPage]);

  // Sync browser fullscreen state
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    if (!material) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (e.key === 'Escape') {
        if (isFullscreen && !document.fullscreenElement) {
          setIsFullscreen(false);
        } else if (!document.fullscreenElement) {
          onClose();
        }
      } else if (e.key === 'ArrowRight' && pageNumber < numPages) {
        setPageNumber((p) => {
          const next = Math.min(numPages, p + 1);
          setPageInput(String(next));
          return next;
        });
      } else if (e.key === 'ArrowLeft' && pageNumber > 1) {
        setPageNumber((p) => {
          const next = Math.max(1, p - 1);
          setPageInput(String(next));
          return next;
        });
      } else if (e.key === '+' || e.key === '=') {
        setZoomScale((z) => Math.min(3, Number((z + 0.25).toFixed(2))));
      } else if (e.key === '-') {
        setZoomScale((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [material, pageNumber, numPages, isFullscreen, onClose]);

  if (!material) return null;

  const goToPage = (target: number) => {
    if (numPages <= 0) return;
    const clamped = Math.max(1, Math.min(numPages, target));
    setPageNumber(clamped);
    setPageInput(String(clamped));
    viewportWrapRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handlePageInputSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseInt(pageInput, 10);
    if (!Number.isNaN(parsed)) {
      goToPage(parsed);
    } else {
      setPageInput(String(pageNumber));
    }
  };

  const handleToggleFullscreen = async () => {
    try {
      if (!isFullscreen) {
        if (modalContainerRef.current?.requestFullscreen) {
          await modalContainerRef.current.requestFullscreen();
        }
        setIsFullscreen(true);
      } else {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
        }
        setIsFullscreen(false);
      }
    } catch {
      // Fallback CSS fullscreen when iframe sandbox blocks native Fullscreen API
      setIsFullscreen((prev) => !prev);
    }
  };

  const handleDownload = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const savedName = await downloadMaterialFile(material);
      showToast('Download started', 'success', savedName);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Download failed.';
      showToast('Download Failed', 'error', msg);
    } finally {
      setDownloading(false);
    }
  };

  const displayZoomPct = Math.round(zoomScale * 100);

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm ${
        isFullscreen ? 'p-0' : 'p-0 sm:p-4'
      }`}
      role="dialog"
      aria-modal="true"
      aria-label={`Viewing ${material.title}`}
    >
      <div
        ref={modalContainerRef}
        className={`w-full h-full bg-white dark:bg-[#130E24] border border-violet-500/20 shadow-2xl flex flex-col overflow-hidden ${
          isFullscreen ? 'rounded-none' : 'sm:h-[92vh] sm:max-w-6xl sm:rounded-2xl'
        }`}
      >
        {/* Top bar */}
        <div className="flex items-center justify-between gap-3 px-3 sm:px-4 py-2.5 border-b border-slate-200 dark:border-violet-500/20 bg-slate-50 dark:bg-[#191230]">
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-violet-50 truncate">
              {material.title}
            </h3>
            <p className="text-[11px] sm:text-xs text-slate-500 dark:text-violet-300/75 truncate">
              {material.subjectName}
              {material.chapterName ? ` · ${material.chapterName}` : ''}
              {material.examYear ? ` · ${material.examYear}` : ''}
              {material.fileName ? ` · ${material.fileName}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {(material.fileUrl || material.contentText) && (
              <button
                type="button"
                disabled={downloading}
                onClick={handleDownload}
                className="btn-outline-animated inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-violet-700 dark:text-violet-200 whitespace-nowrap disabled:opacity-50 min-h-[40px]"
              >
                {downloading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">
                  {downloading ? 'Downloading...' : 'Download'}
                </span>
              </button>
            )}
            {resolvedUrls?.openTabUrl && (
              <a
                href={resolvedUrls.openTabUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="Open in new tab"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-violet-600 text-white hover:bg-violet-500 transition-colors whitespace-nowrap min-h-[40px]"
              >
                <ExternalLink className="w-4 h-4" />
                <span className="hidden md:inline">Open Tab</span>
              </a>
            )}
            {isPdf && (
              <button
                type="button"
                onClick={handleToggleFullscreen}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen reading'}
                title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen reading'}
                className="p-2 rounded-xl text-slate-600 dark:text-violet-200 hover:bg-slate-200/70 dark:hover:bg-violet-500/20 transition-colors min-h-[40px] min-w-[40px] flex items-center justify-center"
              >
                {isFullscreen ? (
                  <Minimize2 className="w-4 h-4" />
                ) : (
                  <Maximize2 className="w-4 h-4" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close reader"
              className="p-2 rounded-xl text-slate-500 hover:text-slate-900 dark:text-violet-300 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-violet-500/20 transition-colors min-h-[40px] min-w-[40px] flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* PDF Controls Toolbar (Zoom + Page Navigation) */}
        {isPdf && numPages > 0 && !pdfError && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-2 border-b border-slate-200 dark:border-violet-500/15 bg-white/90 dark:bg-[#140E27] text-xs">
            {/* Page Navigation */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={pageNumber <= 1 || renderingPage}
                onClick={() => goToPage(pageNumber - 1)}
                aria-label="Previous page"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-slate-100 dark:bg-violet-950/60 hover:bg-violet-500/20 disabled:opacity-40"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <form onSubmit={handlePageInputSubmit} className="flex items-center gap-1.5">
                <span className="text-slate-500 dark:text-violet-300/80 hidden sm:inline">
                  Page
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Current page number"
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value)}
                  onBlur={() => {
                    const parsed = parseInt(pageInput, 10);
                    if (!Number.isNaN(parsed)) goToPage(parsed);
                    else setPageInput(String(pageNumber));
                  }}
                  className="w-12 h-8 text-center rounded-lg bg-slate-100 dark:bg-[#0D0A1A] border border-slate-200 dark:border-violet-500/25 font-mono text-xs"
                />
                <span className="font-mono text-slate-600 dark:text-violet-200">
                  / {numPages}
                </span>
              </form>
              <button
                type="button"
                disabled={pageNumber >= numPages || renderingPage}
                onClick={() => goToPage(pageNumber + 1)}
                aria-label="Next page"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-slate-100 dark:bg-violet-950/60 hover:bg-violet-500/20 disabled:opacity-40"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* Zoom Controls */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={zoomScale <= 0.5}
                onClick={() =>
                  setZoomScale((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))
                }
                aria-label="Zoom out"
                title="Zoom out"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-slate-100 dark:bg-violet-950/60 hover:bg-violet-500/20 disabled:opacity-40"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span
                className="font-mono w-12 text-center text-slate-700 dark:text-violet-100 tabular-nums"
                title={`Effective scale ${(fitWidthScale * zoomScale * 100).toFixed(0)}%`}
              >
                {displayZoomPct}%
              </span>
              <button
                type="button"
                disabled={zoomScale >= 3}
                onClick={() =>
                  setZoomScale((z) => Math.min(3, Number((z + 0.25).toFixed(2))))
                }
                aria-label="Zoom in"
                title="Zoom in"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-slate-100 dark:bg-violet-950/60 hover:bg-violet-500/20 disabled:opacity-40"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoomScale(1)}
                title="Fit to screen width"
                className="min-h-[36px] px-2.5 rounded-lg bg-slate-100 dark:bg-violet-950/60 hover:bg-violet-500/20 text-xs font-medium inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Fit</span>
              </button>
            </div>
          </div>
        )}

        {/* Viewer viewport */}
        <div
          ref={viewportWrapRef}
          className="flex-1 overflow-auto bg-slate-100 dark:bg-[#0B0816] relative"
        >
          {material.contentText && !material.fileUrl ? (
            <article className="max-w-3xl mx-auto p-6 sm:p-10 my-4 sm:my-6 bg-white dark:bg-[#17112B] rounded-2xl border border-slate-200 dark:border-violet-500/20 shadow-sm">
              <h1 className="text-2xl font-bold text-slate-900 dark:text-violet-50 mb-2">
                {material.title}
              </h1>
              <p className="text-xs text-slate-500 dark:text-violet-300/70 mb-6 pb-4 border-b border-slate-200 dark:border-violet-500/15">
                {material.subjectName}
                {material.chapterName ? ` · ${material.chapterName}` : ''}
              </p>
              <div className="whitespace-pre-wrap text-[15px] leading-relaxed text-slate-800 dark:text-violet-100/90">
                {material.contentText}
              </div>
            </article>
          ) : material.fileUrl && isPdf ? (
            <div className="min-h-full w-full flex flex-col items-center justify-start p-3 sm:p-5">
              {loadingPdf ? (
                <div className="my-auto flex flex-col items-center justify-center gap-3 p-8 text-center">
                  <Loader2 className="w-9 h-9 text-violet-500 animate-spin" />
                  <p className="text-sm font-semibold text-slate-700 dark:text-violet-100">
                    Loading PDF document...
                  </p>
                  <p className="text-xs text-slate-500 dark:text-violet-300/75">
                    {material.fileName || material.title}
                  </p>
                </div>
              ) : pdfError ? (
                <div className="my-auto max-w-md w-full glass-card rounded-2xl p-6 text-center space-y-4 border-rose-500/30">
                  <AlertTriangle className="w-10 h-10 mx-auto text-rose-500" />
                  <div className="space-y-1">
                    <h4 className="text-base font-bold text-slate-900 dark:text-white">
                      Could Not Open PDF
                    </h4>
                    <p className="text-xs sm:text-sm text-rose-600 dark:text-rose-200">
                      {pdfError}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => setReloadNonce((n) => n + 1)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry</span>
                    </button>
                    <button
                      type="button"
                      disabled={downloading}
                      onClick={handleDownload}
                      className="btn-outline-animated inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download PDF</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="relative flex flex-col items-center">
                  {renderingPage && (
                    <div className="absolute top-3 right-3 z-10 px-2.5 py-1 rounded-lg bg-black/70 text-white text-[11px] flex items-center gap-1.5">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>Rendering...</span>
                    </div>
                  )}
                  <canvas
                    ref={canvasRef}
                    className="rounded-lg shadow-xl bg-white max-w-none"
                  />
                  {numPages > 1 && (
                    <div className="mt-4 mb-2 flex items-center gap-3">
                      <button
                        type="button"
                        disabled={pageNumber <= 1 || renderingPage}
                        onClick={() => goToPage(pageNumber - 1)}
                        className="btn-outline-animated inline-flex items-center gap-1 px-3.5 py-2 rounded-xl text-xs font-semibold disabled:opacity-40"
                      >
                        <ChevronLeft className="w-4 h-4" />
                        <span>Previous</span>
                      </button>
                      <span className="text-xs font-mono text-slate-600 dark:text-violet-200">
                        Page {pageNumber} of {numPages}
                      </span>
                      <button
                        type="button"
                        disabled={pageNumber >= numPages || renderingPage}
                        onClick={() => goToPage(pageNumber + 1)}
                        className="btn-outline-animated inline-flex items-center gap-1 px-3.5 py-2 rounded-xl text-xs font-semibold disabled:opacity-40"
                      >
                        <span>Next</span>
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : material.fileUrl && isImage ? (
            <div className="w-full h-full flex items-center justify-center p-4">
              <img
                src={resolvedUrls?.fetchUrl || material.fileUrl}
                alt={material.title}
                referrerPolicy="no-referrer"
                className="max-w-full max-h-full object-contain rounded-xl shadow-lg"
              />
            </div>
          ) : material.fileUrl ? (
            <div className="max-w-lg mx-auto my-12 p-6 glass-card rounded-2xl text-center space-y-4">
              <FileText className="w-12 h-12 mx-auto text-violet-400" />
              <h4 className="text-lg font-semibold text-slate-900 dark:text-violet-50">
                {material.fileName || material.title}
              </h4>
              <p className="text-sm text-slate-600 dark:text-violet-200/75">
                {material.description || 'This document format is ready to download or open directly.'}
              </p>
              <button
                type="button"
                disabled={downloading}
                onClick={handleDownload}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-violet-600 text-white text-sm font-semibold hover:bg-violet-500 transition-colors disabled:opacity-50"
              >
                {downloading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                <span>{downloading ? 'Downloading...' : 'Download Document'}</span>
              </button>
            </div>
          ) : (
            <div className="max-w-lg mx-auto my-12 p-6 glass-card rounded-2xl text-center space-y-2">
              <p className="text-sm text-slate-600 dark:text-violet-200/75">
                {material.description || 'No file attachment available for preview.'}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
