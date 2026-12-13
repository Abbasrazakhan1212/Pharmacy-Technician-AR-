import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AdminPanelView } from './components/AdminPanelView';
import { BooksView } from './components/BooksView';
import { DashboardView } from './components/DashboardView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Layout } from './components/Layout';
import { McqsView } from './components/McqsView';
import { NotesView } from './components/NotesView';
import { PastPapersView } from './components/PastPapersView';
import { PdfViewerModal } from './components/PdfViewerModal';
import { SetupGuideView } from './components/SetupGuideView';
import { TestsView } from './components/TestsView';
import { ZarhaAiView } from './components/ZarhaAiView';
import { AdSenseProvider } from './context/AdSenseContext';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './context/ToastContext';
import { usePortalData } from './hooks/usePortalData';
import type { Material, NavSection } from './types';

function PortalShell() {
  const {
    subjects,
    chapters,
    materials,
    mcqs,
    tests,
    aiReviews,
    admins,
    attempts,
    loading,
    dataError,
    refreshLocalAttempts,
  } = usePortalData();

  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [selectedSubjectFilter, setSelectedSubjectFilter] = useState<string | undefined>(undefined);
  const [selectedChapterFilter, setSelectedChapterFilter] = useState<string | undefined>(undefined);
  const [viewerMaterial, setViewerMaterial] = useState<Material | null>(null);

  const books = useMemo(
    () => materials.filter((m) => m.category === 'book'),
    [materials],
  );
  const notes = useMemo(
    () => materials.filter((m) => m.category === 'note'),
    [materials],
  );
  const pastPapers = useMemo(
    () => materials.filter((m) => m.category === 'past_paper'),
    [materials],
  );
  const pendingReviewCount = useMemo(
    () => aiReviews.filter((r) => r.reviewStatus === 'pending').length,
    [aiReviews],
  );

  const handleNavigate = (section: NavSection, subjectId?: string, chapterId?: string) => {
    setSelectedSubjectFilter(subjectId);
    setSelectedChapterFilter(chapterId);
    setActiveSection(section);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <Layout
      activeSection={activeSection}
      onNavigate={(sec) => handleNavigate(sec)}
      pendingReviewCount={pendingReviewCount}
    >
      {dataError && (
        <div className="mb-4 p-3.5 rounded-xl bg-amber-500/15 border border-amber-500/35 text-xs sm:text-sm text-amber-800 dark:text-amber-200">
          {dataError}
        </div>
      )}

      <AnimatePresence mode="wait">
        <motion.div
          key={activeSection}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.16 }}
        >
          {activeSection === 'dashboard' && (
            <DashboardView
              subjects={subjects}
              chapters={chapters}
              materials={materials}
              mcqs={mcqs}
              tests={tests}
              loading={loading}
              onNavigate={handleNavigate}
              onOpenMaterial={setViewerMaterial}
            />
          )}

          {activeSection === 'books' && (
            <BooksView
              books={books}
              subjects={subjects}
              chapters={chapters}
              initialSubjectId={selectedSubjectFilter}
              initialChapterId={selectedChapterFilter}
              onOpenMaterial={setViewerMaterial}
            />
          )}

          {activeSection === 'notes' && (
            <NotesView
              notes={notes}
              subjects={subjects}
              chapters={chapters}
              initialSubjectId={selectedSubjectFilter}
              initialChapterId={selectedChapterFilter}
              onOpenMaterial={setViewerMaterial}
            />
          )}

          {activeSection === 'mcqs' && (
            <McqsView
              mcqs={mcqs}
              subjects={subjects}
              chapters={chapters}
              attempts={attempts}
              initialSubjectId={selectedSubjectFilter}
              initialChapterId={selectedChapterFilter}
              onRefreshLocalAttempts={refreshLocalAttempts}
              onNavigate={(sec) => handleNavigate(sec)}
              onOpenMaterial={setViewerMaterial}
            />
          )}

          {activeSection === 'tests' && (
            <TestsView
              tests={tests}
              subjects={subjects}
              chapters={chapters}
              attempts={attempts}
              initialSubjectId={selectedSubjectFilter}
              initialChapterId={selectedChapterFilter}
              onRefreshLocalAttempts={refreshLocalAttempts}
              onNavigate={(sec) => handleNavigate(sec)}
              onOpenMaterial={setViewerMaterial}
            />
          )}

          {activeSection === 'past_papers' && (
            <PastPapersView
              papers={pastPapers}
              subjects={subjects}
              chapters={chapters}
              initialSubjectId={selectedSubjectFilter}
              initialChapterId={selectedChapterFilter}
              onOpenMaterial={setViewerMaterial}
            />
          )}

          {activeSection === 'zarha_ai' && (
            <ZarhaAiView
              subjects={subjects}
              chapters={chapters}
              materials={materials}
              mcqs={mcqs}
              tests={tests}
              onNavigate={(sec) => handleNavigate(sec)}
            />
          )}

          {activeSection === 'admin' && (
            <AdminPanelView
              subjects={subjects}
              chapters={chapters}
              materials={materials}
              mcqs={mcqs}
              tests={tests}
              aiReviews={aiReviews}
              admins={admins}
              onNavigate={(sec) => handleNavigate(sec)}
            />
          )}

          {activeSection === 'setup' && <SetupGuideView />}
        </motion.div>
      </AnimatePresence>

      <PdfViewerModal
        material={viewerMaterial}
        onClose={() => setViewerMaterial(null)}
      />
    </Layout>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <AdSenseProvider>
              <PortalShell />
            </AdSenseProvider>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
