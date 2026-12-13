import type { Material, MaterialCategory, MCQItem, TestPaper } from '../types';

export function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function findDuplicateMaterial(
  materials: Material[],
  candidate: {
    category: MaterialCategory;
    subjectId: string;
    title: string;
    fileName?: string;
    fileSize?: number;
  },
): Material | undefined {
  const normTitle = candidate.title.trim().toLowerCase();
  const normFile = (candidate.fileName || '').trim().toLowerCase();

  return materials.find((m) => {
    if (m.category !== candidate.category || m.subjectId !== candidate.subjectId) {
      return false;
    }
    const sameTitle = normTitle.length > 0 && m.title.trim().toLowerCase() === normTitle;
    const sameFile =
      normFile.length > 0 &&
      (m.fileName || '').trim().toLowerCase() === normFile &&
      (!candidate.fileSize || !m.fileSize || m.fileSize === candidate.fileSize);
    return sameTitle || sameFile;
  });
}

export function findDuplicateMcq(
  mcqs: MCQItem[],
  subjectId: string,
  question: string,
): MCQItem | undefined {
  const normQ = question.trim().toLowerCase().replace(/\s+/g, ' ');
  return mcqs.find(
    (m) =>
      m.subjectId === subjectId &&
      m.question.trim().toLowerCase().replace(/\s+/g, ' ') === normQ,
  );
}

export function findDuplicateTest(
  tests: TestPaper[],
  candidate: {
    subjectId: string;
    title: string;
    sourceFileName?: string;
  },
): TestPaper | undefined {
  const normTitle = candidate.title.trim().toLowerCase();
  const normFile = (candidate.sourceFileName || '').trim().toLowerCase();
  return tests.find((t) => {
    if (t.subjectId !== candidate.subjectId) return false;
    const sameTitle = normTitle.length > 0 && t.title.trim().toLowerCase() === normTitle;
    const sameFile =
      normFile.length > 0 && (t.sourceFileName || '').trim().toLowerCase() === normFile;
    return sameTitle || sameFile;
  });
}
