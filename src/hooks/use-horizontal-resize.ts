import type { MouseEvent as ReactMouseEvent, RefObject } from 'react';
import { useEffect, useRef, useState } from 'react';

import { createRafScheduler } from '@/lib/raf-scheduler';

interface UseHorizontalResizeOptions {
  initialWidth: number;
  minWidth: number;
  maxWidthFraction?: number; // Fraction of container width (e.g., 0.5 for 50%)
  maxWidth?: number; // Absolute max width (takes precedence over maxWidthFraction if smaller)
  direction?: 'left' | 'right'; // Which direction increases width ('right' = drag right to grow, 'left' = drag left to grow)
  onWidthChange: (width: number) => void;
  resizeTargetRef?: RefObject<HTMLElement | null>;
}

export function useHorizontalResize({
  initialWidth,
  minWidth,
  maxWidthFraction = 0.5,
  maxWidth: maxWidthAbsolute,
  direction = 'right',
  onWidthChange,
  resizeTargetRef,
}: UseHorizontalResizeOptions) {
  const containerRef = useRef<HTMLDivElement>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => () => dragCleanupRef.current?.(), []);

  const handleMouseDown = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || dragCleanupRef.current) return;
    e.preventDefault();
    setIsDragging(true);

      const startX = e.clientX;
      const containerWidth = containerRef.current
        ? containerRef.current.offsetWidth
        : window.innerWidth;
      const fractionMax = containerWidth * maxWidthFraction;
      const effectiveMax =
        maxWidthAbsolute !== undefined
          ? Math.min(fractionMax, maxWidthAbsolute)
          : fractionMax;
      const boundedMax = Math.max(minWidth, effectiveMax);
      const startWidth = Math.min(
        Math.max(initialWidth, minWidth),
        boundedMax,
      );
      const directionMultiplier = direction === 'right' ? 1 : -1;
      const target = resizeTargetRef?.current ?? e.currentTarget.parentElement;
      let latestWidth: number | null = null;
      const updateWidth = createRafScheduler((newWidth: number) => {
        latestWidth = newWidth;
        if (target) target.style.width = `${newWidth}px`;
      });

      const handleMouseMove = (moveEvent: MouseEvent | ReactMouseEvent) => {
        if (!(moveEvent.buttons & 1)) {
          handleMouseUp();
          return;
        }
        const delta = (moveEvent.clientX - startX) * directionMultiplier;
        const containerWidth = containerRef.current
          ? containerRef.current.offsetWidth
          : window.innerWidth;
        const fractionMax = containerWidth * maxWidthFraction;
        const effectiveMax =
          maxWidthAbsolute !== undefined
            ? Math.min(fractionMax, maxWidthAbsolute)
            : fractionMax;
        const boundedMax = Math.max(minWidth, effectiveMax);
        const newWidth = Math.min(
          Math.max(startWidth + delta, minWidth),
          boundedMax,
        );
        updateWidth.schedule(newWidth);
      };

      const handleMouseUp = () => {
        updateWidth.flush();
        if (latestWidth !== null) onWidthChange(latestWidth);
        setIsDragging(false);
        dragCleanupRef.current?.();
      };
      const handleWindowBlur = () => handleMouseUp();

      dragCleanupRef.current = () => {
        updateWidth.cancel();
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp, true);
        window.removeEventListener('blur', handleWindowBlur);
        dragCleanupRef.current = null;
      };
      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp, true);
      window.addEventListener('blur', handleWindowBlur);
  };

  return {
    containerRef,
    isDragging,
    handleMouseDown,
  };
}
