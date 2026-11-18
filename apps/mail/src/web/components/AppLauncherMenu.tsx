import { useEffect, useId, useRef, useState } from 'react';
import { ArrowSquareOut, DotsNine } from '@phosphor-icons/react';
import { IconButton } from './UiPrimitives';

export type LauncherAppId = 'mail' | 'docs' | 'kanban' | 'admin';

interface AppLauncherMenuProps {
  currentApp: LauncherAppId;
  domain: string;
  localDev: boolean;
  userRole: 'admin' | 'member';
  enabledFeatures?: ReadonlyArray<string>;
}

interface LauncherAppDefinition {
  id: LauncherAppId;
  featureKey: string;
  label: string;
  description: string;
  localPort: number;
  subdomain: string;
  adminOnly?: boolean;
}

const APP_CATALOG: ReadonlyArray<LauncherAppDefinition> = [
  {
    id: 'mail',
    featureKey: 'mail',
    label: 'InovaMail',
    description: 'E-mail e Agenda',
    localPort: 8788,
    subdomain: 'mail',
  },
  {
    id: 'docs',
    featureKey: 'docs',
    label: 'InovaDocs',
    description: 'Base de conhecimento',
    localPort: 8790,
    subdomain: 'docs',
  },
  {
    id: 'kanban',
    featureKey: 'kanban',
    label: 'InovaKanban',
    description: 'Projetos e sprints',
    localPort: 8791,
    subdomain: 'kanban',
  },
  {
    id: 'admin',
    featureKey: 'dash',
    label: 'InovaAdmin',
    description: 'Painel administrativo',
    localPort: 8789,
    subdomain: 'admin',
    adminOnly: true,
  },
];

function renderAppGlyph(appId: LauncherAppId, uidPrefix: string) {
  const grad1 = `${uidPrefix}-${appId}-g1`;
  const grad2 = `${uidPrefix}-${appId}-g2`;
  const gradShadow = `${uidPrefix}-${appId}-gs`;
  const clipA = `${uidPrefix}-${appId}-ca`;
  const clipB = `${uidPrefix}-${appId}-cb`;

  if (appId === 'mail') {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="8 24 104 88"
        width={22}
        height={19}
        aria-hidden="true"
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
    );
  }

  if (appId === 'docs') {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="8 24 104 88"
        width={22}
        height={19}
        aria-hidden="true"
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
    );
  }

  if (appId === 'kanban') {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="8 24 104 88"
        width={22}
        height={19}
        aria-hidden="true"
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
    );
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="8 24 104 88"
      width={22}
      height={19}
      aria-hidden="true"
      className="block shrink-0"
    >
      <defs>
        <linearGradient id={grad1} gradientUnits="userSpaceOnUse" x1="24" y1="34" x2="68" y2="102">
          <stop offset="0" stopColor="#8462FB" />
          <stop offset="0.55" stopColor="#4A22C9" />
          <stop offset="1" stopColor="#2A10A6" />
        </linearGradient>
        <linearGradient id={grad2} gradientUnits="userSpaceOnUse" x1="46" y1="46" x2="96" y2="102">
          <stop offset="0" stopColor="#5236EE" />
          <stop offset="0.45" stopColor="#0B5BDB" />
          <stop offset="1" stopColor="#2EADFF" />
        </linearGradient>
        <linearGradient
          id={gradShadow}
          gradientUnits="userSpaceOnUse"
          x1="60"
          y1="102"
          x2="76"
          y2="93"
        >
          <stop offset="0" stopColor="#0A0838" stopOpacity="0.6" />
          <stop offset="1" stopColor="#0A0838" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path
        d="M64 34 L24 52 V82 L60 102"
        stroke={`url(#${grad1})`}
        strokeWidth="16"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      <path
        d="M46 66 L60 80 L96 46 V82 L60 102"
        stroke={`url(#${grad2})`}
        strokeWidth="16"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      <path
        d="M60 102 L76 93"
        stroke={`url(#${gradShadow})`}
        strokeWidth="16"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}

export function AppLauncherMenu({
  currentApp,
  domain,
  localDev,
  userRole,
  enabledFeatures = [],
}: AppLauncherMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const uidPrefix = useId().replace(/:/g, '');

  useEffect(() => {
    if (!open) return;

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target;
      if (
        containerRef.current &&
        target instanceof Node &&
        !containerRef.current.contains(target)
      ) {
        queueMicrotask(() => setOpen(false));
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        queueMicrotask(() => setOpen(false));
      }
    };

    document.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const visibleApps = APP_CATALOG.filter((app) => {
    if (app.id === currentApp) return false;
    if (app.adminOnly && userRole !== 'admin') return false;
    return enabledFeatures.includes(app.featureKey);
  });

  if (visibleApps.length === 0) {
    return null;
  }

  return (
    <div ref={containerRef} className="relative">
      <IconButton
        label="Menu de aplicativos"
        active={open}
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((prev) => !prev)}
      >
        <DotsNine size={20} weight="bold" />
      </IconButton>

      {open && (
        <div
          role="menu"
          aria-label="Aplicativos InovaWorkspace"
          className="absolute right-0 top-12 z-50 w-[280px] rounded-[14px] border border-border-default bg-bg-raised p-2 shadow-e4"
        >
          <p className="px-2.5 pb-1.5 pt-1 text-overline text-text-tertiary">Aplicativos</p>
          <div className="flex flex-col gap-1">
            {visibleApps.map((app) => {
              const href = localDev
                ? `http://localhost:${app.localPort}`
                : `https://${app.subdomain}.${domain}`;
              return (
                <a
                  key={app.id}
                  role="menuitem"
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setOpen(false)}
                  className="flex items-center justify-between gap-3 rounded-[10px] px-2.5 py-2 transition-colors hover:bg-bg-hover"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-border-subtle bg-bg-sunken">
                      {renderAppGlyph(app.id, uidPrefix)}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-label-md text-text-primary">{app.label}</p>
                      <p className="truncate text-body-sm text-text-secondary">{app.description}</p>
                    </div>
                  </div>
                  <ArrowSquareOut size={14} className="shrink-0 text-text-tertiary" />
                </a>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
