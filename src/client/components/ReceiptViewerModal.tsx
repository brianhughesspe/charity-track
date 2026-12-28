import { useEffect, useState } from 'preact/hooks';
import type { DonationRecord } from '../../shared/types';
import { parseReceiptRef, toDriveEmbedUrl } from '../../shared/receiptRef';
import { api } from '../api';

interface ReceiptViewerModalProps {
  token: string;
  donation: DonationRecord;
  onClose: () => void;
}

export function ReceiptViewerModal({ token, donation, onClose }: ReceiptViewerModalProps) {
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
    <div class="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4">
      <div class="w-full max-w-4xl bg-white rounded-2xl shadow-xl border border-slate-200 flex flex-col max-h-[92vh] overflow-hidden">
        <div class="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200">
          <div class="min-w-0">
            <h2 class="text-sm font-bold text-slate-900 truncate">{filename}</h2>
            <p class="text-xs text-slate-500 truncate">
              {donation.donationDate} · {donation.type === 'goods' ? donation.itemName : `${donation.paymentType || 'Cash'} Donation`}
            </p>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            {blobUrl && (
              <button
                type="button"
                onClick={handleDownload}
                class="rounded-lg border border-slate-200 hover:bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700"
              >
                Download
              </button>
            )}
            {parsed.kind === 'url' && (
              <a
                href={parsed.raw}
                target="_blank"
                rel="noopener noreferrer"
                class="rounded-lg border border-slate-200 hover:bg-slate-50 px-3 py-1.5 text-xs font-semibold text-emerald-700"
              >
                Open in New Tab ↗
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              class="text-slate-400 hover:text-slate-700 text-lg px-1"
            >
              ✕
            </button>
          </div>
        </div>

        <div class="flex-1 bg-slate-100 overflow-auto flex items-center justify-center min-h-[420px] p-4">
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
