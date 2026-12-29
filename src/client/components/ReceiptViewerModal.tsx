import { useEffect, useState } from 'preact/hooks';
import type { DonationRecord } from '../../shared/types';
import { parseReceiptRef, toDriveEmbedUrl } from '../../shared/receiptRef';
import { useScrollLock } from '../hooks';
import { api } from '../api';
import { formatDisplayDate } from '../state';
import { ui } from '../ui';
import { IconClose } from './Icons';

interface ReceiptViewerModalProps {
  token: string;
  donation: DonationRecord;
  onClose: () => void;
}

export function ReceiptViewerModal({ token, donation, onClose }: ReceiptViewerModalProps) {
  useScrollLock(true);
  const parsed = parseReceiptRef(donation.receiptRef);
  const [loading, setLoading] = useState(parsed.kind === 'drive');
  const [error, setError] = useState('');
  const [blobUrl, setBlobUrl] = useState('');
  const [mimeType, setMimeType] = useState('');
  const [filename, setFilename] = useState(parsed.label || 'receipt');

  useEffect(() => {
    if (parsed.kind !== 'drive') return;
    let active = true;
    let createdUrl = '';

    setLoading(true);
    setError('');
    api
      .receiptGetFile(token, donation.donationId)
      .then((res) => {
        if (!active) return;
        const bin = atob(res.base64Data);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const blob = new Blob([bytes], { type: res.mimeType });
        createdUrl = URL.createObjectURL(blob);
        setBlobUrl(createdUrl);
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
  }, [token, donation.donationId, donation.receiptRef]);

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
    <div class={ui.modalBackdrop}>
      <div class="w-full max-w-4xl bg-white dark:bg-slate-900 rounded-2xl shadow-xl border border-slate-200 dark:border-slate-800 flex flex-col max-h-[92vh] overflow-hidden">
        <div class="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div class="min-w-0">
            <h2 class="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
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
                Open in New Tab ↗
              </a>
            )}
            <button type="button" onClick={onClose} aria-label="Close" class={ui.btnGhost}>
              <IconClose />
            </button>
          </div>
        </div>

        <div class="flex-1 bg-slate-100 dark:bg-slate-950 overflow-auto overscroll-contain flex items-center justify-center min-h-[420px] p-4">
          {loading ? (
            <div class="text-sm text-slate-500">Loading receipt…</div>
          ) : error ? (
            <div class="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-700 max-w-md text-center">
              {error}
            </div>
          ) : parsed.kind === 'drive' && blobUrl ? (
            isImageBlob ? (
              <img
                src={blobUrl}
                alt={filename}
                class="max-w-full max-h-[75vh] rounded-lg shadow-sm bg-white object-contain"
              />
            ) : isPdfBlob ? (
              <iframe
                src={blobUrl}
                title={filename}
                class="w-full h-[75vh] rounded-lg border border-slate-200 bg-white"
              />
            ) : (
              <div class="text-center space-y-3">
                <p class="text-sm text-slate-600">Preview unavailable for this file type.</p>
                <button
                  type="button"
                  onClick={handleDownload}
                  class="rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 py-2 text-sm font-semibold text-white"
                >
                  Download {filename}
                </button>
              </div>
            )
          ) : parsed.kind === 'url' ? (
            isImageUrl ? (
              <img
                src={parsed.raw}
                alt={filename}
                class="max-w-full max-h-[75vh] rounded-lg shadow-sm bg-white object-contain"
              />
            ) : (
              <iframe
                src={embedUrl || parsed.raw}
                title={filename}
                class="w-full h-[75vh] rounded-lg border border-slate-200 bg-white"
              />
            )
          ) : (
            <div class="text-sm text-slate-600">No viewable file attached.</div>
          )}
        </div>
      </div>
    </div>
  );
}
