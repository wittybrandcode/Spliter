import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';

interface SmartNumberInputProps {
  value: number;
  onChange: (next: number) => void;
  min: number;
  max: number;
  step?: number;
  precision?: number;
  unit?: string;
  label?: string;
  ariaLabel?: string;
  title?: string;
  size?: 'sm' | 'md';
  fullWidth?: boolean;
  valueWidthClass?: string;
  className?: string;
  accent?: 'blue' | 'amber';
}

function clampAndRound(raw: number, min: number, max: number, precision: number): number {
  const clamped = Math.max(min, Math.min(max, raw));
  const factor = 10 ** precision;
  return Math.round(clamped * factor) / factor;
}

/**
 * Broadcast-grade smart numeric stepper control:
 * - Zero native OS white spinner arrows
 * - Strictly LTR internal layout (− | value | +) even inside RTL panels
 * - Supports direct typing (Enter/blur commits, Escape reverts)
 * - Supports mouse-wheel stepping (±step, Shift = ×5)
 * - Supports ArrowUp / ArrowDown stepping (±step, Shift = ×5)
 * - Supports horizontal scrub-dragging on the label (like a console knob)
 * - Borderless matte slate buttons with clear readable sizing and zero rounded corners
 */
export function SmartNumberInput({
  value,
  onChange,
  min,
  max,
  step = 1,
  precision = 0,
  unit,
  label,
  ariaLabel,
  title,
  size = 'sm',
  fullWidth = false,
  valueWidthClass,
  className = '',
  accent = 'blue',
}: SmartNumberInputProps) {
  const [draft, setDraft] = useState<string>(() =>
    precision > 0 ? value.toFixed(precision) : String(Math.round(value)),
  );
  const [isEditing, setIsEditing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const scrubRef = useRef<{ startX: number; startVal: number } | null>(null);

  useEffect(() => {
    if (!isEditing) {
      setDraft(precision > 0 ? value.toFixed(precision) : String(Math.round(value)));
    }
  }, [value, precision, isEditing]);

  const applyDelta = (delta: number) => {
    const next = clampAndRound(value + delta, min, max, precision);
    if (next !== value) onChange(next);
  };

  const commitDraft = (raw: string) => {
    const cleaned = raw.trim();
    const parsed = Number.parseFloat(cleaned);
    if (!Number.isNaN(parsed)) {
      const next = clampAndRound(parsed, min, max, precision);
      onChange(next);
      setDraft(precision > 0 ? next.toFixed(precision) : String(Math.round(next)));
    } else {
      setDraft(precision > 0 ? value.toFixed(precision) : String(Math.round(value)));
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const mult = e.shiftKey ? 5 : 1;
      const dir = e.key === 'ArrowUp' ? 1 : -1;
      const next = clampAndRound(value + dir * step * mult, min, max, precision);
      onChange(next);
      setDraft(precision > 0 ? next.toFixed(precision) : String(Math.round(next)));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      commitDraft(draft);
      setIsEditing(false);
      inputRef.current?.blur();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setDraft(precision > 0 ? value.toFixed(precision) : String(Math.round(value)));
      setIsEditing(false);
      inputRef.current?.blur();
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (document.activeElement !== inputRef.current || e.deltaY === 0) return;
    e.preventDefault();
    const mult = e.shiftKey ? 5 : 1;
    const dir = e.deltaY < 0 ? 1 : -1;
    applyDelta(dir * step * mult);
  };

  const handleLabelPointerDown = (e: React.PointerEvent<HTMLSpanElement>) => {
    e.preventDefault();
    scrubRef.current = { startX: e.clientX, startVal: value };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleLabelPointerMove = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (!scrubRef.current) return;
    const dx = e.clientX - scrubRef.current.startX;
    const mult = e.shiftKey ? 0.25 : 1;
    const pixelsPerStep = 4;
    const steps = Math.round((dx / pixelsPerStep) * mult);
    const next = clampAndRound(scrubRef.current.startVal + steps * step, min, max, precision);
    if (next !== value) onChange(next);
  };

  const handleLabelPointerUp = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (!scrubRef.current) return;
    scrubRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const isMd = size === 'md';
  const heightCls = isMd ? 'h-9' : 'h-7';
  const btnCls = isMd ? 'w-8 h-9' : 'w-7 h-7';
  const iconSize = isMd ? 14 : 12;
  const textCls = isMd ? 'text-[13px]' : 'text-[12px]';
  const defaultValW = unit ? (isMd ? 'w-14' : 'w-12') : isMd ? 'w-12' : 'w-10';
  const activeBtnCls =
    accent === 'amber'
      ? 'hover:bg-[#3f2e12] active:bg-[#d97706] active:text-white'
      : 'hover:bg-[#243654] active:bg-[#2563eb] active:text-white';
  const focusBgCls = accent === 'amber' ? 'focus:bg-[#1e180c]' : 'focus:bg-[#111b2c]';
  const atMin = value <= min;
  const atMax = value >= max;

  return (
    <div
      dir="ltr"
      title={title ?? 'اسحب التسمية أو استخدم العجلة أو الأسهم (Shift ×5)'}
      onWheel={handleWheel}
      className={`inline-flex items-stretch select-none ${fullWidth ? 'w-full' : ''} ${className}`}
    >
      {label && (
        <span
          onPointerDown={handleLabelPointerDown}
          onPointerMove={handleLabelPointerMove}
          onPointerUp={handleLabelPointerUp}
          onPointerCancel={handleLabelPointerUp}
          className={`${heightCls} px-2 bg-[#141a24] text-[#94a3b8] hover:text-[#e2e8f0] text-[10px] font-mono font-bold tracking-wider uppercase flex items-center cursor-ew-resize shrink-0`}
        >
          {label}
        </span>
      )}

      <button
        type="button"
        tabIndex={-1}
        disabled={atMin}
        onClick={() => applyDelta(-step)}
        aria-label={`Decrease ${ariaLabel ?? label ?? 'value'}`}
        className={`${btnCls} bg-[#182234] text-[#dbe4f0] ${activeBtnCls} disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center shrink-0 cursor-pointer transition-colors`}
      >
        <Minus size={iconSize} strokeWidth={2.6} />
      </button>

      <div
        className={`${heightCls} ${
          fullWidth ? 'flex-1 min-w-[2.5rem]' : valueWidthClass ?? defaultValW
        } bg-[#06090e] flex items-center justify-center px-1 gap-0.5`}
      >
        <input
          ref={inputRef}
          type="text"
          inputMode={precision > 0 ? 'decimal' : 'numeric'}
          value={draft}
          aria-label={ariaLabel ?? label ?? 'Numeric value'}
          onFocus={(e) => {
            setIsEditing(true);
            e.target.select();
          }}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            setIsEditing(false);
            commitDraft(draft);
          }}
          onKeyDown={handleKeyDown}
          className={`w-full h-full bg-transparent text-center font-mono ${textCls} font-bold tabular-nums text-[#f1f5f9] focus:outline-none ${focusBgCls}`}
        />
        {unit && !isEditing && (
          <span className="text-[10px] font-mono font-semibold text-[#64748b] shrink-0 pointer-events-none">
            {unit}
          </span>
        )}
      </div>

      <button
        type="button"
        tabIndex={-1}
        disabled={atMax}
        onClick={() => applyDelta(step)}
        aria-label={`Increase ${ariaLabel ?? label ?? 'value'}`}
        className={`${btnCls} bg-[#182234] text-[#dbe4f0] ${activeBtnCls} disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center shrink-0 cursor-pointer transition-colors`}
      >
        <Plus size={iconSize} strokeWidth={2.6} />
      </button>
    </div>
  );
}
