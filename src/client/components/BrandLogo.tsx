interface BrandLogoProps {
  size?: 'sm' | 'md';
}

export function BrandLogo({ size = 'sm' }: BrandLogoProps) {
  const dim = size === 'md' ? 'w-11 h-11' : 'w-9 h-9';
  return (
    <svg
      class={`${dim} shrink-0 drop-shadow-sm`}
      viewBox="0 0 32 32"
      role="img"
      aria-label="CharityTrack logo"
    >
      <defs>
        <linearGradient id="ct-logo-grad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#10b981" />
          <stop offset="100%" stop-color="#047857" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill="url(#ct-logo-grad)" />
      <path
        d="M16 25.5s-8.5-5.2-8.5-11.2A4.8 4.8 0 0 1 16 11a4.8 4.8 0 0 1 8.5 3.3c0 6-8.5 11.2-8.5 11.2z"
        fill="#ffffff"
      />
      <path
        d="M12.3 16.3l2.5 2.5 5-5.3"
        fill="none"
        stroke="#059669"
        stroke-width="2.3"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}
