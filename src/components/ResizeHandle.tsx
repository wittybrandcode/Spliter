import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';

interface ResizeHandleProps {
  /** Called with horizontal pixel delta relative to the drag start position (positive = pointer moved right). */
  onResize: (deltaX: number) => void;
  /** Called on double-click to reset panel width to default. */
  onReset: () => void;
  /** When true, the splitter is locked (e.g. 1/2 · 1/4 · 1/4 structured layout mode). */
  disabled?: boolean;
  label: string;
}

/**
 * Tactile vertical broadcast dock splitter.
 * Uses pointer capture for smooth zero-drop dragging and avoids text selection while resizing.
 */
export function ResizeHandle({ onResize, onReset, disabled = false, label }: ResizeHandleProps) {
  const [dragging, setDragging] = useState(false);
  const lastXRef = useRef<number | null>(null);

  useEffect(() => {
    if (disabled && dragging) {
      lastXRef.current = null;
      setDragging(false);
    }
  }, [disabled, dragging]);

  useEffect(() => {
    if (!dragging) return;
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    return () => {
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
    };
  }, [dragging]);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (disabled) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      lastXRef.current = e.clientX;
      setDragging(true);
    },
    [disabled],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (disabled || lastXRef.current === null) return;
      const delta = e.clientX - lastXRef.current;
      if (delta !== 0) {
        lastXRef.current = e.clientX;
        onResize(delta);
      }
    },
    [disabled, onResize],
  );

  const endDrag = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    lastXRef.current = null;
    setDragging(false);
  }, []);

  const handleDoubleClick = useCallback(() => {
    if (disabled) return;
    onReset();
  }, [disabled, onReset]);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-disabled={disabled}
      title={
        disabled
          ? 'Locked to 1/2 · 1/4 · 1/4 — click Columns button to unlock free resize'
          : `${label} (double-click to reset to 1/4)`
      }
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={handleDoubleClick}
      className={`group relative w-[5px] -mx-[2px] shrink-0 z-20 flex items-center justify-center touch-none select-none ${
        disabled ? 'cursor-default' : 'cursor-col-resize'
      }`}
    >
      <div
        className={`h-full transition-colors ${
          disabled
            ? 'w-[1px] bg-[#1a1f29]'
            : dragging
              ? 'w-[2px] bg-[#2563eb] shadow-[0_0_8px_rgba(37,99,235,0.65)]'
              : 'w-[1px] bg-[#222834] group-hover:w-[2px] group-hover:bg-[#3b82f6]'
        }`}
      />
      {!disabled && (
        <div
          className={`absolute top-1/2 -translate-y-1/2 w-[3px] h-8 transition-opacity ${
            dragging
              ? 'bg-[#60a5fa] opacity-100'
              : 'bg-[#4b5568] opacity-0 group-hover:opacity-100'
          }`}
        />
      )}
    </div>
  );
}
