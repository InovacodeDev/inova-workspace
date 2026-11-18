import { useId } from 'react';

interface BrandLogoProps {
  compact?: boolean;
  size?: number;
}

export function BrandLogo({ compact = false, size = 32 }: BrandLogoProps) {
  const uid = useId().replace(/:/g, '');
  const clipA = `${uid}-ca`;
  const clipB = `${uid}-cb`;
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
          <clipPath id={clipA}>
            <polygon points="0,0 70,0 70,73 127,130 0,130" />
          </clipPath>
          <clipPath id={clipB}>
            <polygon points="40,0 130,0 130,127 80,77 80,130 40,130" />
          </clipPath>
          <linearGradient
            id={grad1}
            gradientUnits="userSpaceOnUse"
            x1="22"
            y1="30"
            x2="84"
            y2="108"
          >
            <stop offset="0" stopColor="#8462FB" />
            <stop offset="0.55" stopColor="#4A22C9" />
            <stop offset="1" stopColor="#2A10A6" />
          </linearGradient>
          <linearGradient
            id={grad2}
            gradientUnits="userSpaceOnUse"
            x1="58"
            y1="36"
            x2="104"
            y2="106"
          >
            <stop offset="0" stopColor="#5236EE" />
            <stop offset="0.45" stopColor="#0B5BDB" />
            <stop offset="1" stopColor="#2EADFF" />
          </linearGradient>
          <linearGradient
            id={gradShadow}
            gradientUnits="userSpaceOnUse"
            x1="57"
            y1="72"
            x2="72"
            y2="60"
          >
            <stop offset="0" stopColor="#0A0838" stopOpacity="0.6" />
            <stop offset="1" stopColor="#0A0838" stopOpacity="0" />
          </linearGradient>
        </defs>
        <g>
          <path
            d="M60 70 L22 38 V98 H106"
            stroke={`url(#${grad1})`}
            strokeWidth="16"
            strokeLinejoin="round"
            fill="none"
            clipPath={`url(#${clipA})`}
          />
        </g>
        <path
          d="M56.2 73.2 L98 38 V106"
          stroke={`url(#${grad2})`}
          strokeWidth="16"
          strokeLinejoin="round"
          fill="none"
          clipPath={`url(#${clipB})`}
        />
        <path d="M56.2 73.2 L74 58.2" stroke={`url(#${gradShadow})`} strokeWidth="16" fill="none" />
      </svg>
      {!compact && (
        <span className="font-display text-[20px] font-semibold leading-none tracking-[-0.025em] text-text-primary">
          Inova<span className="text-text-link">Kanban</span>
        </span>
      )}
    </span>
  );
}
