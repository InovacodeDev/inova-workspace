import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type {
  ButtonHTMLAttributes,
  CSSProperties,
  InputHTMLAttributes,
  ReactNode,
  TextareaHTMLAttributes,
} from 'react';
import { CaretDown, Check, CheckCircle, Warning, X } from '@phosphor-icons/react';
import { getInitials } from './theme';
import type { ToneKind } from './types';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'tonal' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  children: ReactNode;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  className = '',
  type = 'button',
  children,
  ...rest
}: ButtonProps) {
  const sizeClass =
    size === 'sm'
      ? 'h-8 px-3 text-[13px] rounded-[10px]'
      : size === 'lg'
        ? 'h-12 px-5 text-[15px] rounded-[10px]'
        : 'h-10 px-4 text-[14px] rounded-[10px]';

  const variantClass =
    variant === 'primary'
      ? 'bg-primary-fill text-primary-on hover:bg-primary-hover font-medium border border-transparent'
      : variant === 'tonal'
        ? 'bg-primary-subtle text-primary-subtle-text hover:bg-bg-selected font-medium border border-transparent'
        : variant === 'ghost'
          ? 'bg-transparent text-text-secondary hover:bg-bg-hover hover:text-text-primary font-medium border border-transparent'
          : variant === 'danger'
            ? 'bg-danger-fill text-primary-on hover:opacity-90 font-medium border border-transparent'
            : 'bg-bg-surface text-text-primary border border-border-default hover:bg-bg-hover font-medium';

  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer transition-colors duration-150 disabled:opacity-50 disabled:cursor-not-allowed ${sizeClass} ${variantClass} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  active?: boolean;
  size?: 'sm' | 'md';
  children: ReactNode;
}

export function IconButton({
  label,
  active = false,
  size = 'md',
  className = '',
  type = 'button',
  children,
  ...rest
}: IconButtonProps) {
  const sizeClass = size === 'sm' ? 'h-8 w-8 rounded-[10px]' : 'h-10 w-10 rounded-[10px]';
  const activeClass = active
    ? 'bg-primary-subtle text-primary-subtle-text'
    : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary';

  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={`inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors duration-150 disabled:opacity-40 disabled:cursor-not-allowed ${sizeClass} ${activeClass} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  label?: string;
  leadingIcon?: ReactNode;
  error?: string | null;
  helperText?: string;
  size?: 'sm' | 'md';
}

export function TextField({
  label,
  leadingIcon,
  error,
  helperText,
  size = 'md',
  id,
  className = '',
  ...rest
}: TextFieldProps) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;

  return (
    <div className="flex w-full flex-col gap-1">
      {label && (
        <label htmlFor={fieldId} className="text-label-sm text-text-secondary">
          {label}
        </label>
      )}
      <div
        className={`flex items-center border bg-bg-surface transition-colors ${
          size === 'sm' ? 'h-8 gap-2 rounded-[8px] px-2.5' : 'h-10 gap-2.5 rounded-[10px] px-3'
        } ${
          error
            ? 'border-danger-fg/80 focus-within:border-danger-fg focus-within:ring-2 focus-within:ring-danger-bg'
            : 'border-border-default hover:border-border-strong/55 focus-within:border-primary-fill focus-within:ring-2 focus-within:ring-primary-subtle'
        }`}
      >
        {leadingIcon && <span className="flex shrink-0 text-text-tertiary">{leadingIcon}</span>}
        <input
          id={fieldId}
          aria-invalid={Boolean(error)}
          className={`min-w-0 flex-1 border-0 bg-transparent p-0 text-text-primary placeholder:text-text-tertiary focus:outline-none disabled:cursor-not-allowed disabled:text-text-tertiary ${
            size === 'sm' ? 'text-[13px] leading-5' : 'text-body-md'
          } ${className}`}
          {...rest}
        />
      </div>
      {error && (
        <span className="inline-flex items-center gap-1.5 text-body-sm text-danger-fg">
          <Warning size={15} weight="bold" className="shrink-0" />
          <span>{error}</span>
        </span>
      )}
      {!error && helperText && (
        <span className="text-body-sm text-text-secondary">{helperText}</span>
      )}
    </div>
  );
}

interface TextAreaFieldProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  error?: string | null;
}

export function TextAreaField({ label, error, id, className = '', ...rest }: TextAreaFieldProps) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;

  return (
    <div className="flex w-full flex-col gap-1">
      {label && (
        <label htmlFor={fieldId} className="text-label-sm text-text-secondary">
          {label}
        </label>
      )}
      <textarea
        id={fieldId}
        aria-invalid={Boolean(error)}
        className={`w-full rounded-[10px] border bg-bg-surface px-3 py-2.5 text-body-md text-text-primary placeholder:text-text-tertiary transition-colors focus:outline-none disabled:cursor-not-allowed disabled:bg-bg-sunken/60 disabled:text-text-tertiary ${
          error
            ? 'border-danger-fg/80 focus:border-danger-fg focus:ring-2 focus:ring-danger-bg'
            : 'border-border-default hover:border-border-strong/55 focus:border-primary-fill focus:ring-2 focus:ring-primary-subtle'
        } ${className}`}
        {...rest}
      />
      {error && (
        <span className="inline-flex items-center gap-1.5 text-body-sm text-danger-fg">
          <Warning size={15} weight="bold" className="shrink-0" />
          <span>{error}</span>
        </span>
      )}
    </div>
  );
}

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  colorDot?: string;
}

interface SelectFieldProps<T extends string> {
  label?: string;
  value: T;
  options: ReadonlyArray<SelectOption<T>>;
  onChange: (value: T) => void;
  placeholder?: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
  className?: string;
}

function supportsNativeAnchorSelect(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('position-area: block-end') &&
    CSS.supports('width: anchor-size(width)')
  );
}

export function SelectField<T extends string>({
  label,
  value,
  options,
  onChange,
  placeholder = 'Selecionar',
  disabled = false,
  size = 'md',
  className = '',
}: SelectFieldProps<T>) {
  const [open, setOpen] = useState(false);
  const [fallbackRect, setFallbackRect] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLUListElement>(null);
  const labelId = useId();
  const rawId = useId();
  const listboxId = useId();
  const anchorName = `--inova-sel-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const supportsAnchor = supportsNativeAnchorSelect();
  const supportsPopover =
    typeof HTMLElement !== 'undefined' && Object.hasOwn(HTMLElement.prototype, 'popover');

  const updateFallbackPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const estimatedHeight = Math.min(options.length * 36 + 10, 240);
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const openUpwards = spaceBelow < estimatedHeight && rect.top > spaceBelow;
    const top = openUpwards
      ? Math.max(8, rect.top - estimatedHeight - 4)
      : Math.min(window.innerHeight - estimatedHeight - 8, rect.bottom + 4);
    setFallbackRect({
      top,
      left: Math.max(8, Math.min(rect.left, window.innerWidth - rect.width - 8)),
      width: rect.width,
    });
  }, [options.length]);

  const openMenu = useCallback(() => {
    if (!supportsAnchor) {
      updateFallbackPosition();
    }
    const popoverEl = popoverRef.current;
    if (popoverEl && supportsPopover && typeof popoverEl.showPopover === 'function') {
      if (!popoverEl.matches(':popover-open')) {
        popoverEl.showPopover();
      }
      setOpen(true);
      return;
    }
    setOpen(true);
  }, [supportsAnchor, supportsPopover, updateFallbackPosition]);

  const closeMenu = useCallback(() => {
    const popoverEl = popoverRef.current;
    if (popoverEl && supportsPopover && typeof popoverEl.hidePopover === 'function') {
      if (popoverEl.matches(':popover-open')) {
        popoverEl.hidePopover();
      }
    }
    setOpen(false);
  }, [supportsPopover]);

  useEffect(() => {
    if (!open || supportsAnchor) return;
    const handleReposition = () => updateFallbackPosition();
    window.addEventListener('scroll', handleReposition, true);
    window.addEventListener('resize', handleReposition);
    return () => {
      window.removeEventListener('scroll', handleReposition, true);
      window.removeEventListener('resize', handleReposition);
    };
  }, [open, supportsAnchor, updateFallbackPosition]);

  useEffect(() => {
    if (!open || supportsPopover) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, supportsPopover]);

  const currentOption = options.find((opt) => opt.value === value);

  const triggerStyle: CSSProperties = { anchorName };

  const popoverStyle: CSSProperties | undefined = supportsAnchor
    ? { positionAnchor: anchorName }
    : fallbackRect
      ? {
          position: 'fixed',
          top: `${fallbackRect.top}px`,
          left: `${fallbackRect.left}px`,
          width: `${fallbackRect.width}px`,
          zIndex: 60,
        }
      : undefined;

  return (
    <div ref={rootRef} className={`relative flex w-full flex-col gap-1 ${className}`}>
      {label && (
        <span id={labelId} className="text-label-sm text-text-secondary">
          {label}
        </span>
      )}
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={listboxId}
        aria-labelledby={label ? labelId : undefined}
        disabled={disabled}
        style={triggerStyle}
        onClick={() => {
          if (open) {
            closeMenu();
          } else {
            openMenu();
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (!open) {
              openMenu();
              return;
            }
            const idx = options.findIndex((item) => item.value === value);
            const delta = event.key === 'ArrowDown' ? 1 : -1;
            const nextIdx = (idx + delta + options.length) % options.length;
            const nextOpt = options[nextIdx];
            if (nextOpt) {
              onChange(nextOpt.value);
            }
          }
        }}
        className={`flex w-full cursor-pointer items-center justify-between gap-2 border bg-bg-surface text-left transition-colors disabled:cursor-not-allowed disabled:bg-bg-sunken/60 disabled:opacity-60 ${
          size === 'sm'
            ? 'h-8 rounded-[8px] px-2.5 text-[13px]'
            : 'h-10 rounded-[10px] px-3 text-body-md'
        } ${
          open
            ? 'border-primary-fill ring-2 ring-primary-subtle'
            : 'border-border-default hover:border-border-strong/55 hover:bg-bg-hover/30'
        }`}
      >
        <span className="flex min-w-0 items-center gap-2 truncate">
          {currentOption?.colorDot && (
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: currentOption.colorDot }}
            />
          )}
          <span
            className={`truncate ${currentOption ? 'text-text-primary' : 'text-text-tertiary'}`}
          >
            {currentOption?.label ?? placeholder}
          </span>
        </span>
        <CaretDown
          size={size === 'sm' ? 13 : 15}
          className={`shrink-0 text-text-tertiary transition-transform duration-150 ${
            open ? 'rotate-180 text-text-secondary' : ''
          }`}
        />
      </button>

      <ul
        ref={popoverRef}
        id={listboxId}
        popover={supportsPopover ? 'auto' : undefined}
        role="listbox"
        hidden={supportsPopover ? undefined : !open}
        style={popoverStyle}
        onToggle={(event) => {
          const toggleEvent = event as unknown as { newState?: string };
          if (toggleEvent.newState === 'open') {
            if (!supportsAnchor) {
              updateFallbackPosition();
            }
            setOpen(true);
          } else if (toggleEvent.newState === 'closed') {
            setOpen(false);
          }
        }}
        className="inova-select-popover max-h-60 overflow-y-auto rounded-[10px] border border-border-default bg-bg-raised p-1 shadow-e3"
      >
        {options.map((opt) => {
          const selected = opt.value === value;
          return (
            <li key={opt.value} role="option" aria-selected={selected}>
              <button
                type="button"
                onClick={() => {
                  onChange(opt.value);
                  closeMenu();
                }}
                className={`flex h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-[7px] px-2.5 text-left text-[13px] transition-colors ${
                  selected
                    ? 'bg-primary-subtle/75 font-medium text-primary-subtle-text'
                    : 'text-text-primary hover:bg-bg-hover'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2 truncate">
                  {opt.colorDot && (
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: opt.colorDot }}
                    />
                  )}
                  <span className="truncate">{opt.label}</span>
                </span>
                {selected && (
                  <Check size={14} weight="bold" className="shrink-0 text-primary-fill" />
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  accentColor?: string;
  swatchColor?: string;
}

export function Checkbox({ checked, onChange, label, accentColor, swatchColor }: CheckboxProps) {
  const inputId = useId();
  return (
    <label
      htmlFor={inputId}
      className="flex min-h-[32px] cursor-pointer items-center gap-2.5 select-none text-body-md text-text-primary"
    >
      <input
        id={inputId}
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="sr-only"
      />
      <span
        aria-hidden="true"
        className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[6px] transition-colors ${
          checked ? 'text-primary-on' : 'border-[1.5px] border-border-strong bg-bg-surface'
        } ${checked && !accentColor ? 'bg-primary-fill' : ''}`}
        style={checked && accentColor ? { backgroundColor: accentColor } : undefined}
      >
        {checked && <Check size={12} weight="bold" />}
      </span>
      {swatchColor && (
        <span
          className="h-2.5 w-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: swatchColor }}
        />
      )}
      <span className="truncate">{label}</span>
    </label>
  );
}

interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string> {
  value: T;
  options: ReadonlyArray<SegmentedOption<T>>;
  onChange: (value: T) => void;
  ariaLabel: string;
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex h-8 items-center gap-0.5 rounded-[10px] bg-bg-hover p-1"
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            className={`h-6 cursor-pointer rounded-[6px] px-3 text-[13px] leading-[18px] transition-all ${
              active
                ? 'bg-bg-raised font-semibold text-text-primary shadow-e1'
                : 'font-medium text-text-secondary hover:text-text-primary'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

interface FilterPillProps {
  active: boolean;
  onClick: () => void;
  icon?: ReactNode;
  label: string;
}

export function FilterPill({ active, onClick, icon, label }: FilterPillProps) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors ${
        active
          ? 'border-transparent bg-primary-subtle text-primary-subtle-text'
          : 'border-border-default bg-bg-surface text-text-primary hover:bg-bg-hover'
      }`}
    >
      {active ? <Check size={14} weight="bold" /> : icon}
      <span>{label}</span>
    </button>
  );
}

const TONE_CLASSES: Record<ToneKind, string> = {
  primary: 'bg-primary-subtle text-primary-subtle-text',
  secondary: 'bg-secondary-subtle text-secondary-subtle-text',
  accent: 'bg-accent-subtle text-accent-subtle-text',
  success: 'bg-success-bg text-success-fg',
  warning: 'bg-warning-bg text-warning-fg',
  danger: 'bg-danger-bg text-danger-fg',
};

interface LabelChipProps {
  name: string;
  tone: ToneKind;
  onRemove?: () => void;
}

export function LabelChip({ name, tone, onRemove }: LabelChipProps) {
  return (
    <span
      className={`inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-[6px] px-2 text-[12px] font-medium leading-4 ${TONE_CLASSES[tone]}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      <span>{name}</span>
      {onRemove && (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onRemove();
          }}
          aria-label={`Remover marcador ${name}`}
          className="ml-0.5 inline-flex cursor-pointer items-center justify-center rounded hover:opacity-75"
        >
          <X size={10} weight="bold" />
        </button>
      )}
    </span>
  );
}

interface AvatarProps {
  name: string;
  size?: 'sm' | 'md' | 'lg';
  tone?: ToneKind;
}

export function Avatar({ name, size = 'md', tone = 'primary' }: AvatarProps) {
  const sizeClass =
    size === 'sm'
      ? 'h-6 w-6 text-[10px]'
      : size === 'lg'
        ? 'h-10 w-10 text-[13px]'
        : 'h-9 w-9 text-[13px]';

  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold ${sizeClass} ${TONE_CLASSES[tone]}`}
    >
      {getInitials(name)}
    </span>
  );
}

interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}

export function Switch({ checked, onChange, label, disabled = false }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-10 shrink-0 cursor-pointer items-center rounded-full p-0.5 transition-colors duration-150 disabled:opacity-50 ${
        checked ? 'bg-primary-fill' : 'bg-border-strong'
      }`}
    >
      <span
        className={`h-5 w-5 rounded-full bg-white shadow-e1 transition-transform duration-150 ${
          checked ? 'translate-x-4' : 'translate-x-0'
        }`}
      />
    </button>
  );
}

interface ModalDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  widthClass?: string;
  children: ReactNode;
}

export function ModalDialog({
  open,
  onClose,
  title,
  widthClass = 'max-w-[520px]',
  children,
}: ModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      onClose={() => {
        const dialog = dialogRef.current;
        if (dialog) {
          dialog.returnValue = '';
        }
        onClose();
      }}
      onClick={(event) => {
        const dialog = dialogRef.current;
        if (!dialog || 'closedBy' in HTMLDialogElement.prototype) {
          return;
        }
        if (event.target === dialog) {
          dialog.close();
        }
      }}
      className={`m-auto w-[calc(100vw-32px)] ${widthClass} rounded-[14px] border border-border-default bg-bg-raised p-0 text-text-primary shadow-e4`}
    >
      <div className="flex items-center justify-between border-b border-border-subtle/80 px-5 py-3.5">
        <h2 className="text-heading-sm text-text-primary">{title}</h2>
        <IconButton label="Fechar" size="sm" onClick={onClose}>
          <X size={18} />
        </IconButton>
      </div>
      <div className="max-h-[82vh] overflow-y-auto p-5">{children}</div>
    </dialog>
  );
}

interface ToastMessage {
  id: string;
  text: string;
  undoLabel?: string;
  onUndo?: () => void;
}

interface ToastBannerProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
}

export function ToastBanner({ toast, onDismiss }: ToastBannerProps) {
  if (!toast) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-[10px] bg-text-primary py-2.5 pl-4 pr-2.5 text-[14px] font-medium text-bg-surface shadow-e4"
    >
      <CheckCircle size={18} weight="fill" className="shrink-0" />
      <span>{toast.text}</span>
      {toast.onUndo && (
        <button
          type="button"
          onClick={() => {
            toast.onUndo?.();
            onDismiss();
          }}
          className="h-8 cursor-pointer rounded-[8px] px-2.5 font-semibold text-bg-surface underline hover:opacity-80"
        >
          {toast.undoLabel ?? 'Desfazer'}
        </button>
      )}
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Fechar aviso"
        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-[8px] opacity-80 hover:opacity-100"
      >
        <X size={16} />
      </button>
    </div>
  );
}
