// Turns a pdf.js document into the positioned text boxes that billXray.ts analyses.
// Kept apart from the React component so it can be checked outside a browser too.
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { TextBox } from './billXray';

/** Pages read from a bill. Bills put everything that matters on the first page or two. */
export const MAX_PAGES = 4;

type Transform = [number, number, number, number, number, number];

// 2D affine multiply, the same as pdf.js's Util.transform (inlined to avoid importing the
// whole library just for this).
const multiply = (m1: Transform, m2: Transform): Transform => [
  m1[0] * m2[0] + m1[2] * m2[1],
  m1[1] * m2[0] + m1[3] * m2[1],
  m1[0] * m2[2] + m1[2] * m2[3],
  m1[1] * m2[2] + m1[3] * m2[3],
  m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
  m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
];

export interface PageSize {
  width: number;
  height: number;
}

export async function extractBoxes(pdf: PDFDocumentProxy): Promise<{ boxes: TextBox[]; pages: PageSize[] }> {
  const boxes: TextBox[] = [];
  const pages: PageSize[] = [];
  for (let n = 1; n <= Math.min(pdf.numPages, MAX_PAGES); n++) {
    const page = await pdf.getPage(n);
    const viewport = page.getViewport({ scale: 1 });
    pages.push({ width: viewport.width, height: viewport.height });
    const content = await page.getTextContent();
    for (const item of content.items) {
      if (!('str' in item) || item.str.trim() === '') continue;
      const tx = multiply(viewport.transform as Transform, item.transform as Transform);
      // Skip rotated text (watermarks, vertical margin notes): it isn't part of the bill's lines.
      if (Math.abs(tx[1]) > 0.01 || Math.abs(tx[2]) > 0.01) continue;
      const h = Math.hypot(tx[2], tx[3]);
      boxes.push({ str: item.str, page: n - 1, x: tx[4], y: tx[5] - h, w: item.width, h });
    }
  }
  return { boxes, pages };
}
