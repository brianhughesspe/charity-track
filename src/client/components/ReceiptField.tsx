import { useEffect, useRef, useState } from 'preact/hooks';
import {
  ALLOWED_RECEIPT_MIMES,
  formatReceiptRefs,
  MAX_RECEIPT_BYTES,
  MAX_RECEIPTS_PER_DONATION,
  parseReceiptRefs,
} from '../../shared/receiptRef';
import { api } from '../api';
import { ui } from '../ui';
import { IconReceipt } from './Icons';

interface ReceiptFieldProps {
  token: string;
  value: string;
  onChange: (nextValue: string) => void;
  onError: (msg: string) => void;
  manualText?: string;
  onManualTextChange?: (next: string) => void;
  label?: string;
  helperText?: string;
}

function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const str = String(reader.result || '');
      const idx = str.indexOf(',');
      resolve(idx >= 0 ? str.slice(idx + 1) : str);
    };
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(file);
  });
}

async function maybeCompressImage(file: File): Promise<{ blob: Blob; mimeType: string }> {
  if (!file.type.startsWith('image/') || file.size <= 2 * 1024 * 1024) {
    return { blob: file, mimeType: file.type };
  }
  const imgUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode image.'));
      el.src = imgUrl;
    });
    const maxDim = 2000;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return { blob: file, mimeType: file.type };
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const compressed = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.82)
    );
    if (compressed && compressed.size < file.size) {
      return { blob: compressed, mimeType: 'image/jpeg' };
    }
    return { blob: file, mimeType: file.type };
  } finally {
    URL.revokeObjectURL(imgUrl);
  }
}

export function ReceiptField({
  token,
  value,
  onChange,
  onError,
  manualText: controlledManualText,
  onManualTextChange,
  label = 'Receipts (Upload PDF/Photo or paste link/filename)',
  helperText,
}: ReceiptFieldProps) {
  const [uploading, setUploading] = useState(false);
  const [internalManualText, setInternalManualText] = useState('');
  const latestValueRef = useRef(value);
  useEffect(() => {
    latestValueRef.current = value;
  }, [value]);

  const manualText = controlledManualText !== undefined ? controlledManualText : internalManualText;
  const setManualText = (next: string) => {
    if (onManualTextChange) onManualTextChange(next);
    else setInternalManualText(next);
  };

  const refs = parseReceiptRefs(value);
  const atLimit = refs.length >= MAX_RECEIPTS_PER_DONATION;

  const appendRef = (newRef: string): boolean => {
    const latestRefs = parseReceiptRefs(latestValueRef.current);
    const existingRaw = latestRefs.map((r) => r.raw);
    const incomingLines = Array.from(
      new Set(
        String(newRef || '')
          .split(/\r\n|\r|\n/)
          .map((s) => s.trim())
          .filter(Boolean)
      )
    );
    const uniqueIncoming = incomingLines.filter((line) => !existingRaw.includes(line));
    if (incomingLines.length > 0 && uniqueIncoming.length === 0) {
      onError('That receipt is already attached.');
      return false;
    }
    if (existingRaw.length + uniqueIncoming.length > MAX_RECEIPTS_PER_DONATION) {
      onError(`At most ${MAX_RECEIPTS_PER_DONATION} receipts may be attached.`);
      return false;
    }
    const next = formatReceiptRefs([...existingRaw, ...uniqueIncoming]);
    latestValueRef.current = next;
    onChange(next);
    return true;
  };

  const removeAt = (idx: number) => {
    const latestRefs = parseReceiptRefs(latestValueRef.current);
    const nextList = latestRefs.filter((_, i) => i !== idx).map((r) => r.raw);
    const next = formatReceiptRefs(nextList);
    latestValueRef.current = next;
    onChange(next);
  };

  const handleFileChange = async (e: Event) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    onError('');
    if (parseReceiptRefs(latestValueRef.current).length >= MAX_RECEIPTS_PER_DONATION) {
      onError(`At most ${MAX_RECEIPTS_PER_DONATION} receipts may be attached.`);
      return;
    }
    if (!(ALLOWED_RECEIPT_MIMES as readonly string[]).includes(file.type)) {
      onError('Unsupported file type. Upload a PDF, JPG, PNG, or WebP receipt.');
      return;
    }
    setUploading(true);
    try {
      const { blob, mimeType } = await maybeCompressImage(file);
      if (blob.size > MAX_RECEIPT_BYTES) {
        onError('Receipt file exceeds the 5 MB limit even after compression.');
        return;
      }
      const base64Data = await fileToBase64(blob);
      const res = await api.receiptUpload(token, {
        filename: file.name,
        mimeType,
        base64Data,
      });
      appendRef(res.receiptRef);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to upload receipt.');
    } finally {
      setUploading(false);
    }
  };

  const handleAddManual = () => {
    const trimmed = manualText.trim();
    if (!trimmed) return;
    if (parseReceiptRefs(latestValueRef.current).length >= MAX_RECEIPTS_PER_DONATION) {
      onError(`At most ${MAX_RECEIPTS_PER_DONATION} receipts may be attached.`);
      return;
    }
    onError('');
    if (appendRef(trimmed)) {
      setManualText('');
    }
  };

  return (
    <div class={`${ui.surfaceSubtle} p-3.5 space-y-2.5`}>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <label class="text-xs font-semibold text-slate-700 dark:text-slate-300">
            {label}
            {refs.length > 0 && (
              <span class="ml-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                ({refs.length}/{MAX_RECEIPTS_PER_DONATION})
              </span>
            )}
          </label>
          {helperText && <p class={`text-[11px] ${ui.textMuted} mt-0.5`}>{helperText}</p>}
        </div>
        {!atLimit && (
          <label
            class={`${ui.btnSecondary} !py-1 !px-3 !text-xs focus-within:ring-2 focus-within:ring-emerald-500 ${
              uploading ? 'opacity-60 cursor-wait' : 'cursor-pointer'
            }`}
          >
            <span>{uploading ? 'Uploading…' : 'Attach File (PDF/Image)'}</span>
            <input
              type="file"
              accept="application/pdf,image/jpeg,image/png,image/webp"
              disabled={uploading}
              onChange={handleFileChange}
              class="sr-only"
            />
          </label>
        )}
      </div>

      {refs.length > 0 && (
        <div class="space-y-1.5">
          {refs.map((ref, idx) => (
            <div
              key={`${ref.raw}-${idx}`}
              class={`${ui.alertSuccess} flex items-center justify-between gap-2 !py-1.5`}
            >
              <span class="inline-flex items-center gap-1.5 truncate font-medium">
                <IconReceipt class="w-3.5 h-3.5 shrink-0" />
                <span class="truncate">{ref.label}</span>
              </span>
              <button
                type="button"
                onClick={() => removeAt(idx)}
                class="text-emerald-700 dark:text-emerald-300 hover:text-rose-600 dark:hover:text-rose-400 font-semibold shrink-0"
              >
                Remove
              </button>
            </div>
          ))}
        </div>
      )}

      {!atLimit && (
        <div class="flex items-center gap-2">
          <input
            type="text"
            value={manualText}
            onInput={(e) => setManualText((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddManual();
              }
            }}
            placeholder="Optional: paste Google Drive URL or filename, then tap Add"
            class={`${ui.input} !text-xs !py-1.5`}
          />
          <button
            type="button"
            disabled={!manualText.trim()}
            onClick={handleAddManual}
            class={`${ui.btnSecondary} !py-1.5 !px-3 !text-xs shrink-0`}
          >
            Add
          </button>
        </div>
      )}
    </div>
  );
}
