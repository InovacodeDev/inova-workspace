import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { CaretDown, Gear, SignOut } from '@phosphor-icons/react';
import { Avatar, LabelChip } from './UiPrimitives';

interface ProfileMenuProps {
  name: string;
  email: string;
  role?: 'admin' | 'member';
  showRoleBadge?: boolean;
  onOpenSettings: () => void;
  onLogout: () => void | Promise<void>;
}

export function ProfileMenu({
  name,
  email,
  role,
  showRoleBadge = false,
  onOpenSettings,
  onLogout,
}: ProfileMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const focusFirstOnOpenRef = useRef(false);
  const uid = useId().replace(/:/g, '');
  const triggerId = `${uid}-profile-trigger`;
  const menuId = `${uid}-profile-menu`;

  useEffect(() => {
    if (!open) return;

    if (focusFirstOnOpenRef.current) {
      focusFirstOnOpenRef.current = false;
      const firstItem = menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]');
      firstItem?.focus();
    }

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
        event.preventDefault();
        queueMicrotask(() => {
          setOpen(false);
          triggerRef.current?.focus();
        });
      }
    };

    document.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handleTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusFirstOnOpenRef.current = true;
      if (!open) {
        setOpen(true);
      } else {
        const firstItem = menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]');
        firstItem?.focus();
      }
    } else if (event.key === 'Enter' || event.key === ' ') {
      if (!open) {
        focusFirstOnOpenRef.current = true;
      }
    }
  };

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [],
    );
    if (items.length === 0) return;

    const currentIndex = items.findIndex((item) => item === document.activeElement);

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      const nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % items.length;
      items[nextIndex]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      const prevIndex = currentIndex <= 0 ? items.length - 1 : currentIndex - 1;
      items[prevIndex]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      items[items.length - 1]?.focus();
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleTriggerKeyDown}
        className="flex cursor-pointer items-center gap-2 rounded-[10px] border border-border-subtle bg-bg-sunken px-2.5 py-1.5 transition-colors hover:bg-bg-hover"
      >
        <Avatar name={name} size="sm" />
        <span className="hidden max-w-[140px] truncate text-label-sm text-text-primary sm:inline">
          {name}
        </span>
        {showRoleBadge && role === 'admin' && <LabelChip name="Admin" tone="primary" />}
        <CaretDown
          size={14}
          className={`shrink-0 text-text-tertiary transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-labelledby={triggerId}
          onKeyDown={handleMenuKeyDown}
          className="absolute right-0 top-12 z-50 w-[240px] rounded-[14px] border border-border-default bg-bg-raised p-2 shadow-e4"
        >
          <div className="px-2.5 py-1.5">
            <p className="truncate text-label-md text-text-primary">{name}</p>
            <p className="truncate text-mono-sm text-text-tertiary">{email}</p>
          </div>

          <hr className="my-1.5 border-border-subtle" />

          <div className="flex flex-col gap-0.5">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onOpenSettings();
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-label-md text-text-primary transition-colors hover:bg-bg-hover"
            >
              <Gear size={16} className="shrink-0 text-text-secondary" />
              <span>Configurações</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                void onLogout();
              }}
              className="flex w-full cursor-pointer items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-label-md text-danger-fg transition-colors hover:bg-danger-bg"
            >
              <SignOut size={16} className="shrink-0" />
              <span>Sair</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
