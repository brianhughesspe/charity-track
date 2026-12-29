import { formatCurrencyDraftOnBlur, sanitizeCurrencyDraft } from '../currency';
import { ui } from '../ui';

interface CurrencyInputProps {
  id?: string;
  value: string;
  onValueChange: (next: string) => void;
  onBlurFormat?: (formatted: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  class?: string;
  disabled?: boolean;
}

export function CurrencyInput({
  id,
  value,
  onValueChange,
  onBlurFormat,
  placeholder = '0.00',
  ariaLabel,
  class: extraClass = '',
  disabled = false,
}: CurrencyInputProps) {
  return (
    <div class="relative flex items-center">
      <span
        aria-hidden="true"
        class="pointer-events-none select-none absolute left-3 text-sm font-semibold text-slate-400 dark:text-slate-500"
      >
        $
      </span>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        disabled={disabled}
        aria-label={ariaLabel}
        value={value}
        placeholder={placeholder}
        onInput={(e) => {
          const el = e.target as HTMLInputElement;
          const clean = sanitizeCurrencyDraft(el.value);
          if (el.value !== clean) el.value = clean;
          onValueChange(clean);
        }}
        onBlur={(e) => {
          const el = e.target as HTMLInputElement;
          const formatted = formatCurrencyDraftOnBlur(el.value);
          if (el.value !== formatted) el.value = formatted;
          onValueChange(formatted);
          onBlurFormat?.(formatted);
        }}
        class={`${ui.input} !pl-7 text-right tabular-nums ${extraClass}`}
      />
    </div>
  );
}
