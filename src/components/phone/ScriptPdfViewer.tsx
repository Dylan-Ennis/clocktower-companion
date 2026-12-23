'use client';

import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui';

GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();

const PAGE_INSET = 8;
const ZOOM_STEPS = [1, 1.5, 2, 3];

export function ScriptPdfViewer({ url, scriptName }: { url: string; scriptName: string }) {
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [page, setPage] = useState<PDFPageProxy | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [zoomStep, setZoomStep] = useState(0);
  const [frameSize, setFrameSize] = useState({ width: 0, height: 0 });
  const [failed, setFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      setFrameSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const task = getDocument({ url });
    let active = true;
    void task.promise.then(document => {
      if (active) setPdf(document);
    }, () => {
      if (active) setFailed(true);
    });
    return () => {
      active = false;
      void task.destroy().catch(() => {});
    };
  }, [url, loadAttempt]);

  useEffect(() => {
    if (!pdf) return;
    let active = true;
    void pdf.getPage(pageNumber).then(nextPage => {
      if (active) setPage(nextPage);
    }, () => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [pdf, pageNumber]);

  const currentPage = page?.pageNumber === pageNumber ? page : null;
  const pageSize = currentPage?.getViewport({ scale: 1 });
  const fitScale = pageSize ? Math.max(0, Math.min(
    (frameSize.width - 2 * PAGE_INSET) / pageSize.width,
    (frameSize.height - 2 * PAGE_INSET) / pageSize.height,
  )) : 0;
  const scale = fitScale * ZOOM_STEPS[zoomStep];

  useEffect(() => {
    const element = canvas.current;
    if (!element || !currentPage || scale <= 0) return;
    const viewport = currentPage.getViewport({ scale });
    const density = Math.min(window.devicePixelRatio || 1, 2);
    element.width = Math.ceil(viewport.width * density);
    element.height = Math.ceil(viewport.height * density);
    const task = currentPage.render({ canvas: element, viewport, transform: [density, 0, 0, density, 0, 0] });
    let active = true;
    void task.promise.catch(() => {
      if (active) setFailed(true);
    });
    return () => {
      active = false;
      task.cancel();
    };
  }, [currentPage, scale]);

  function goToPage(number: number) {
    setPageNumber(number);
    frame.current?.scrollTo(0, 0);
  }

  function retry() {
    setPdf(null);
    setPage(null);
    setPageNumber(1);
    setZoomStep(0);
    setFailed(false);
    setLoadAttempt(attempt => attempt + 1);
  }

  return (
    <section aria-label={`${scriptName} script PDF`} className="flex min-h-0 w-full flex-1 flex-col gap-2">
      {pdf && !failed && (
        <div role="group" aria-label="PDF controls" className="flex shrink-0 flex-wrap items-center justify-center gap-2">
          <Button type="button" variant="ghost" block={false} aria-label="Zoom out" disabled={zoomStep === 0}
            onClick={() => setZoomStep(step => Math.max(0, step - 1))}>−</Button>
          <Button type="button" variant="ghost" block={false} onClick={() => setZoomStep(0)}>Fit page</Button>
          <Button type="button" variant="ghost" block={false} aria-label="Zoom in" disabled={zoomStep === ZOOM_STEPS.length - 1}
            onClick={() => setZoomStep(step => Math.min(ZOOM_STEPS.length - 1, step + 1))}>+</Button>
          {pdf.numPages > 1 && (
            <div role="group" aria-label="PDF pages" className="flex items-center gap-2">
              <Button type="button" variant="ghost" block={false} aria-label="Previous page" disabled={pageNumber === 1}
                onClick={() => goToPage(pageNumber - 1)}>‹</Button>
              <span className="text-sm tabular-nums text-parchment" aria-live="polite">{pageNumber} / {pdf.numPages}</span>
              <Button type="button" variant="ghost" block={false} aria-label="Next page" disabled={pageNumber === pdf.numPages}
                onClick={() => goToPage(pageNumber + 1)}>›</Button>
            </div>
          )}
        </div>
      )}
      <div ref={frame} role="region" aria-label="Script page" tabIndex={0}
        className="min-h-0 w-full flex-1 overflow-auto overscroll-contain rounded-xl border border-gold/20 bg-ink/70">
        <div className="grid min-h-full w-max min-w-full place-items-center" style={{ padding: PAGE_INSET }}>
          {failed ? (
            <div role="alert" className="space-y-2 text-center text-parchment">
              <p>Couldn’t load the script PDF.</p>
              <Button type="button" variant="ghost" block={false} onClick={retry}>Retry</Button>
            </div>
          ) : pageSize && scale > 0 ? (
            <canvas key={`${pageNumber}/${scale}`} ref={canvas} role="img" aria-label={`${scriptName} script PDF, page ${pageNumber}`}
              className="block bg-white shadow-lg" style={{ width: pageSize.width * scale, height: pageSize.height * scale }} />
          ) : (
            <p role="status" className="text-parchment/80">Loading script PDF…</p>
          )}
        </div>
      </div>
    </section>
  );
}
