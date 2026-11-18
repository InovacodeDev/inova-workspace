import { useId } from 'react';

interface BrandLogoProps {
  compact?: boolean;
  size?: number;
}

export function BrandLogo({ compact = false, size = 32 }: BrandLogoProps) {
  const uid = useId().replace(/:/g, '');
  const grad1 = `${uid}-g1`;
  const grad2 = `${uid}-g2`;
  const gradShadow = `${uid}-gs`;

  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="8 24 104 88"
        width={size}
        height={Math.round((size * 88) / 104)}
        role="img"
        aria-label="InovaKanban"
        className="block shrink-0"
      >
        <defs>
          <linearGradient
            id={grad1}
            gradientUnits="userSpaceOnUse"
            x1="24"
            y1="36"
            x2="60"
            y2="100"
          >
            <stop offset="0" stopColor="#8462FB" />
            <stop offset="0.55" stopColor="#4A22C9" />
            <stop offset="1" stopColor="#2A10A6" />
          </linearGradient>
          <linearGradient id={grad2} gradientUnits="userSpaceOnUse" x1="60" y1="36" x2="96" y2="98">
            <stop offset="0" stopColor="#5236EE" />
            <stop offset="0.45" stopColor="#0B5BDB" />
            <stop offset="1" stopColor="#2EADFF" />
          </linearGradient>
          <linearGradient
            id={gradShadow}
            gradientUnits="userSpaceOnUse"
            x1="60"
            y1="36"
            x2="75"
            y2="36"
          >
            <stop offset="0" stopColor="#0A0838" stopOpacity="0.6" />
            <stop offset="1" stopColor="#0A0838" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path
          d="M24 100 V36 H60 V82"
          stroke={`url(#${grad1})`}
          strokeWidth="16"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
        <path
          d="M60 36 H96 V66"
          stroke={`url(#${grad2})`}
          strokeWidth="16"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
        <path
          d="M96 90 V98"
          stroke={`url(#${grad2})`}
          strokeWidth="16"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
        <path
          d="M60 36 H75"
          stroke={`url(#${gradShadow})`}
          strokeWidth="16"
          strokeLinecap="round"
          fill="none"
        />
      </svg>
      {!compact && (
        <span className="font-display text-[20px] font-semibold leading-none tracking-[-0.025em] text-text-primary">
          Inova<span className="text-text-link">Kanban</span>
        </span>
      )}
    </span>
  );
}
