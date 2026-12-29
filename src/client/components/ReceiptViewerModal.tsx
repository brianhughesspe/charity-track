import { useEffect, useState } from 'preact/hooks';
import type { DonationRecord } from '../../shared/types';
import {
  extractDriveFileIdFromUrl,
  parseReceiptRefs,
  toDriveEmbedUrl,
} from '../../shared/receiptRef';
import { useScrollLock } from '../hooks';
import { api } from '../api';
import { formatDisplayDate } from '../state';
import { ui } from '../ui';
import { IconClose } from './Icons';
import { PdfCanvasViewer } from './PdfCanvasViewer';

interface ReceiptViewerModalProps {
  token: string;
  donation: DonationRecord;
  receiptIndex?: number;
  onClose: () => void;
}

export function ReceiptViewerModal({
  token,
  donation,
  receiptIndex = 0,
  onClose,
}: ReceiptViewerModalProps) {
  useScrollLock(true);
  const refs = parseReceiptRefs(donation.receiptRef);
  const parsed = refs[receiptIndex] ?? { kind: 'none' as const, raw: '', label: '' };
  const isDriveUrl =
    parsed.kind === 'url' && Boolean(extractDriveFileIdFromUrl(parsed.raw));
  const shouldStreamViaApi = parsed.kind === 'drive' || isDriveUrl;

  const [loading, setLoading] = useState(shouldStreamViaApi);
  const [error, setError] = useState('');
  const [blobUrl, setBlobUrl] = useState('');
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [mimeType, setMimeType] = useState('');
  const [filename, setFilename] = useState(parsed.label || 'receipt');

  useEffect(() => {
    if (!shouldStreamViaApi) {
      setLoading(false);
      setError('');
      setBlobUrl('');
      setPdfBytes(null);
      setMimeType('');
      setFilename(parsed.label || 'receipt');
      return;
    }
    let active = true;
    let createdUrl = '';

    setLoading(true);
    setError('');
    setBlobUrl('');
    setPdfBytes(null);
    setFilename(parsed.label || 'receipt');
    api
      .receiptGetFile(token, donation.donationId, receiptIndex)
      .then((res) => {
        if (!active) return;
        const bin = atob(res.base64Data);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const blob = new Blob([bytes], { type: res.mimeType });
        createdUrl = URL.createObjectURL(blob);
        setBlobUrl(createdUrl);
        setPdfBytes(res.mimeType === 'application/pdf' ? bytes : null);
        setMimeType(res.mimeType);
        setFilename(res.filename || parsed.label);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load receipt file.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [token, donation.donationId, donation.receiptRef, receiptIndex, shouldStreamViaApi]);

  const handleDownload = () => {
    if (!blobUrl) return;
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const embedUrl = parsed.kind === 'url' ? toDriveEmbedUrl(parsed.raw) : null;
  const isImageUrl =
    parsed.kind === 'url' && /\.(png|jpe?g|webp|gif)(\?.*)?$/i.test(parsed.raw);
  const isImageBlob = mimeType.startsWith('image/');
  const isPdfBlob = mimeType === 'application/pdf';

  return (
    <div
      class={ui.modalBackdrop}
      role="dialog"
      aria-modal="true"
      aria-labelledby="receipt-viewer-title"
    >
      <div class={`${ui.modalPanel} max-w-4xl`}>
        <div class={ui.modalHeader}>
          <div class="min-w-0">
            <h2
              id="receipt-viewer-title"
              class="text-sm font-bold text-slate-900 dark:text-slate-100 truncate"
            >
              {filename}
            </h2>
            <p class="text-xs text-slate-500 dark:text-slate-400 truncate">
              {formatDisplayDate(donation.donationDate)} ·{' '}
              {donation.type === 'goods'
                ? donation.itemName
                : `${donation.paymentType || 'Cash'} Donation`}
            </p>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            {blobUrl && (
              <button
                type="button"
                onClick={handleDownload}
                class={`${ui.btnSecondary} !px-3 !py-1.5 !text-xs`}
              >
                Download
              </button>
            )}
            {parsed.kind === 'url' && (
              <a
                href={parsed.raw}
                target="_blank"
                rel="noopener noreferrer"
                class={`${ui.btnSecondary} !px-3 !py-1.5 !text-xs !text-emerald-700 dark:!text-emerald-400`}
              >
                Open ↗
              </a>
            )}
            <button type="button" onClick={onClose} aria-label="Close" class={ui.btnGhost}>
              <IconClose />
            </button>
          </div>
        </div>

        <div class="flex-1 min-h-0 bg-slate-100 dark:bg-slate-950 overflow-auto overscroll-contain flex items-center justify-center p-3 sm:p-4 sm:min-h-[420px]">
          {loading ? (
            <div class="flex flex-col items-center gap-2.5">
              <div class="w-6 h-6 rounded-full border-2 border-emerald-200 dark:border-emerald-900 border-t-emerald-600 dark:border-t-emerald-400 animate-spin" />
              <div class={`text-xs ${ui.textMuted}`}>Loading receipt…</div>
            </div>
          ) : blobUrl ? (
            isImageBlob ? (
              <img
                src={blobUrl}
                alt={filename}
                class="max-w-full max-h-full sm:max-h-[75vh] rounded-lg shadow-sm bg-white object-contain"
              />
            ) : isPdfBlob && pdfBytes ? (
              <PdfCanvasViewer
                pdfBytes={pdfBytes}
                filename={filename}
                blobUrl={blobUrl}
                onDownload={handleDownload}
              />
            ) : (
              <div class="text-center space-y-3">
                <p class={`text-sm ${ui.textSecondary}`}>Preview unavailable for this file type.</p>
                <button type="button" onClick={handleDownload} class={ui.btnPrimary}>
                  Download {filename}
                </button>
              </div>
            )
          ) : parsed.kind === 'url' ? (
            isImageUrl ? (
              <img
                src={parsed.raw}
                alt={filename}
                class="max-w-full max-h-full sm:max-h-[75vh] rounded-lg shadow-sm bg-white object-contain"
              />
            ) : (
              <div class="w-full h-full flex flex-col items-center justify-center gap-3">
                {/* Mobile fallback: avoid third-party cookie Google Sign-In iframe */}
                <div class={`${ui.card} sm:hidden p-5 max-w-sm w-full text-center space-y-3`}>
                  <div class="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {isDriveUrl ? 'Open Receipt in Google Drive' : 'Open Receipt Link'}
                  </div>
                  <p class={`text-xs ${ui.textMuted}`}>
                    {error && isDriveUrl
                      ? 'Inline preview was unavailable for this linked Drive file.'
                      : isDriveUrl
                        ? 'Tap below to view this receipt in Google Drive.'
                        : 'Tap below to open this receipt in a new browser tab.'}
                  </p>
                  {error && (
                    <p class={`${ui.alertError} font-mono text-[11px] text-left max-h-32 overflow-y-auto break-words`}>
                      {error}
                    </p>
                  )}
                  <a
                    href={parsed.raw}
                    target="_blank"
                    rel="noopener noreferrer"
                    class={`${ui.btnPrimary} w-full`}
                  >
                    {isDriveUrl ? 'Open in Google Drive ↗' : 'Open Receipt Link ↗'}
                  </a>
                </div>
                {/* Desktop iframe fallback (with error notice if Drive streaming failed) */}
                {error && isDriveUrl && (
                  <div class={`hidden sm:block w-full ${ui.alertError} font-mono text-[11px] break-words`}>
                    Inline Drive streaming failed ({error}) — showing Google Drive embed fallback.
                  </div>
                )}
                <iframe
                  src={embedUrl || parsed.raw}
                  title={filename}
                  class="hidden sm:block w-full h-[75vh] rounded-lg border border-slate-200 dark:border-slate-800 bg-white"
                />
              </div>
            )
          ) : error ? (
            <div class={`${ui.alertError} max-w-md text-center`}>{error}</div>
          ) : (
            <div class={`text-sm ${ui.textSecondary}`}>No viewable file attached.</div>
          )}
        </div>
      </div>
    </div>
  );
}
