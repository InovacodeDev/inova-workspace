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
        aria-label="InovaAtlas"
        className="block shrink-0"
      >
        <defs>
          <linearGradient
            id={grad1}
            gradientUnits="userSpaceOnUse"
            x1="26"
            y1="34"
            x2="86"
            y2="100"
          >
            <stop offset="0" stopColor="#8462FB" />
            <stop offset="0.55" stopColor="#4A22C9" />
            <stop offset="1" stopColor="#2A10A6" />
          </linearGradient>
          <linearGradient
            id={grad2}
            gradientUnits="userSpaceOnUse"
            x1="48"
            y1="34"
            x2="94"
            y2="100"
          >
            <stop offset="0" stopColor="#5236EE" />
            <stop offset="0.45" stopColor="#0B5BDB" />
            <stop offset="1" stopColor="#2EADFF" />
          </linearGradient>
          <linearGradient
            id={gradShadow}
            gradientUnits="userSpaceOnUse"
            x1="64"
            y1="34"
            x2="77"
            y2="47"
          >
            <stop offset="0" stopColor="#0A0838" stopOpacity="0.6" />
            <stop offset="1" stopColor="#0A0838" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path
          d="M64 34 H26 V100 H86"
          stroke={`url(#${grad1})`}
          strokeWidth="16"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
        <path
          d="M64 34 L94 64 V100"
          stroke={`url(#${grad2})`}
          strokeWidth="16"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
        <path
          d="M48 66 H94"
          stroke={`url(#${grad2})`}
          strokeWidth="16"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
        <path
          d="M64 34 L77 47"
          stroke={`url(#${gradShadow})`}
          strokeWidth="16"
          strokeLinecap="round"
          fill="none"
        />
      </svg>
      {!compact && (
        <span className="font-display text-[20px] font-semibold leading-none tracking-[-0.025em] text-text-primary">
          Inova<span className="text-text-link">Atlas</span>
        </span>
      )}
    </span>
  );
}
