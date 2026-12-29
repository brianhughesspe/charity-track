import { useEffect, useRef, useState } from 'preact/hooks';
import { ui } from '../ui';

interface PdfCanvasViewerProps {
  pdfBytes: Uint8Array;
  filename: string;
  blobUrl: string;
  onDownload: () => void;
}

const PDFJS_VERSION = '4.10.38';
const PDFJS_MODULE_URL = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.min.mjs`;
const PDFJS_WORKER_URL = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.worker.min.mjs`;

interface PdfPageLike {
  getViewport(opts: { scale: number }): { width: number; height: number };
  render(opts: { canvasContext: CanvasRenderingContext2D; viewport: { width: number; height: number } }): {
    promise: Promise<void>;
    cancel?: () => void;
  };
}

interface PdfDocLike {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfPageLike>;
  destroy(): Promise<void> | void;
}

interface PdfJsLike {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument(opts: { data: Uint8Array }): {
    promise: Promise<PdfDocLike>;
    destroy?: () => Promise<void> | void;
  };
}

let cachedPdfJsPromise: Promise<PdfJsLike> | null = null;

function loadPdfJs(): Promise<PdfJsLike> {
  if (!cachedPdfJsPromise) {
    cachedPdfJsPromise = (import(/* @vite-ignore */ PDFJS_MODULE_URL) as Promise<PdfJsLike>)
      .then((lib) => {
        lib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
        return lib;
      })
      .catch((err) => {
        cachedPdfJsPromise = null;
        throw err;
      });
  }
  return cachedPdfJsPromise;
}

export function PdfCanvasViewer({
  pdfBytes,
  filename,
  blobUrl,
  onDownload,
}: PdfCanvasViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const pagesHostRef = useRef<HTMLDivElement>(null);
  const [rendering, setRendering] = useState(true);
  const [pageCount, setPageCount] = useState(0);
  const [renderError, setRenderError] = useState('');

  useEffect(() => {
    let cancelled = false;
    let pdfDoc: PdfDocLike | null = null;
    let loadingTask: { promise: Promise<PdfDocLike>; destroy?: () => Promise<void> | void } | null =
      null;

    const host = pagesHostRef.current;
    if (host) host.innerHTML = '';
    setRendering(true);
    setRenderError('');
    setPageCount(0);

    (async () => {
      try {
        const pdfjsLib = await loadPdfJs();
        if (cancelled) return;

        // Pass a fresh copy because PDF.js transfers/detaches the ArrayBuffer to its worker
        const dataCopy = new Uint8Array(pdfBytes.length);
        dataCopy.set(pdfBytes);

        loadingTask = pdfjsLib.getDocument({ data: dataCopy });
        pdfDoc = await loadingTask.promise;
        if (cancelled) return;

        setPageCount(pdfDoc.numPages);
        const containerWidth = Math.max(
          260,
          Math.min((containerRef.current?.clientWidth || window.innerWidth) - 16, 820)
        );
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
          if (cancelled) return;
          const page = await pdfDoc.getPage(pageNum);
          if (cancelled) return;

          const baseViewport = page.getViewport({ scale: 1 });
          const fitScale = containerWidth / baseViewport.width;
          const cssViewport = page.getViewport({ scale: fitScale });
          const renderViewport = page.getViewport({ scale: fitScale * dpr });

          const canvas = document.createElement('canvas');
          canvas.width = Math.floor(renderViewport.width);
          canvas.height = Math.floor(renderViewport.height);
          canvas.style.width = `${Math.floor(cssViewport.width)}px`;
          canvas.style.height = `${Math.floor(cssViewport.height)}px`;
          canvas.className =
            'rounded-lg shadow-sm bg-white border border-slate-200 dark:border-slate-800 max-w-full';

          const ctx = canvas.getContext('2d');
          if (!ctx) continue;

          if (host && !cancelled) {
            host.appendChild(canvas);
          }

          const task = page.render({ canvasContext: ctx, viewport: renderViewport });
          await task.promise;
          if (pageNum === 1 && !cancelled) {
            setRendering(false);
          }
        }
        if (!cancelled) setRendering(false);
      } catch (err) {
        if (cancelled) return;
        setRenderError(err instanceof Error ? err.message : 'Unable to render PDF inline.');
        setRendering(false);
      }
    })();

    return () => {
      cancelled = true;
      try {
        void pdfDoc?.destroy();
        void loadingTask?.destroy?.();
      } catch {
        // ignore cleanup errors
      }
    };
  }, [pdfBytes]);

  if (renderError) {
    return (
      <div class="w-full h-full flex flex-col items-center justify-center gap-3">
        <div class={`${ui.card} sm:hidden p-5 max-w-sm w-full text-center space-y-3`}>
          <div class="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
            {filename}
          </div>
          <p class={`text-xs ${ui.textMuted}`}>
            Inline PDF preview could not load ({renderError}). Download the PDF to view it.
          </p>
          <button type="button" onClick={onDownload} class={`${ui.btnPrimary} w-full`}>
            Download PDF
          </button>
        </div>
        <iframe
          src={blobUrl}
          title={filename}
          class="hidden sm:block w-full h-[75vh] rounded-lg border border-slate-200 dark:border-slate-800 bg-white"
        />
      </div>
    );
  }

  return (
    <div ref={containerRef} class="w-full flex flex-col items-center gap-3 self-start py-1">
      {rendering && (
        <div class="flex flex-col items-center gap-2 py-8">
          <div class="w-6 h-6 rounded-full border-2 border-emerald-200 dark:border-emerald-900 border-t-emerald-600 dark:border-t-emerald-400 animate-spin" />
          <div class={`text-xs ${ui.textMuted}`}>Rendering PDF…</div>
        </div>
      )}
      <div ref={pagesHostRef} class="w-full flex flex-col items-center gap-3" />
      {!rendering && pageCount > 1 && (
        <div class={`text-[11px] ${ui.textMuted} pb-2`}>{pageCount} pages</div>
      )}
    </div>
  );
}
