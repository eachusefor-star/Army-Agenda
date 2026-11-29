import { useRef, useState, type ReactNode, type TouchEvent } from 'react';

interface SwipeActionConfig {
  label: string;
  icon: ReactNode;
  toneClass: string;
  onTrigger: () => void;
}

interface SwipeableCardProps {
  children: ReactNode;
  disabled?: boolean;
  /** Revealed when user swipes finger to the right (+X) */
  swipeRightAction?: SwipeActionConfig;
  /** Revealed when user swipes finger to the left (-X) */
  swipeLeftAction?: SwipeActionConfig;
  className?: string;
}

const ACTIVATION_THRESHOLD = 66;
const MAX_OFFSET = 92;

/**
 * Lightweight touch-only horizontal swipe wrapper for mobile cards.
 * - Never blocks vertical page scroll or desktop HTML5 drag-and-drop.
 * - Uses transform & opacity only for 60fps mobile feel.
 */
export function SwipeableCard({
  children,
  disabled = false,
  swipeRightAction,
  swipeLeftAction,
  className = '',
}: SwipeableCardProps) {
  const [offsetX, setOffsetX] = useState(0);
  const [swiping, setSwiping] = useState(false);
  const startRef = useRef<{ x: number; y: number; locked: 'h' | 'v' | null }>({
    x: 0,
    y: 0,
    locked: null,
  });

  if (disabled || (!swipeRightAction && !swipeLeftAction)) {
    return <div className={className}>{children}</div>;
  }

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    // Ignore swipes starting directly on form controls
    const target = e.target as HTMLElement | null;
    if (target && target.closest('select, input, textarea')) return;

    startRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      locked: null,
    };
  };

  const handleTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - startRef.current.x;
    const dy = e.touches[0].clientY - startRef.current.y;

    if (startRef.current.locked === null) {
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) {
        startRef.current.locked = 'v';
        return;
      }
      if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.35) {
        startRef.current.locked = 'h';
        setSwiping(true);
      } else {
        return;
      }
    }

    if (startRef.current.locked !== 'h') return;

    let clamped = dx;
    if (clamped > 0 && !swipeRightAction) clamped = 0;
    if (clamped < 0 && !swipeLeftAction) clamped = 0;
    clamped = Math.max(-MAX_OFFSET, Math.min(MAX_OFFSET, clamped));
    setOffsetX(clamped);
  };

  const handleTouchEnd = () => {
    if (startRef.current.locked === 'h') {
      if (offsetX >= ACTIVATION_THRESHOLD && swipeRightAction) {
        swipeRightAction.onTrigger();
      } else if (offsetX <= -ACTIVATION_THRESHOLD && swipeLeftAction) {
        swipeLeftAction.onTrigger();
      }
    }
    startRef.current.locked = null;
    setSwiping(false);
    setOffsetX(0);
  };

  const rightRatio = Math.min(1, Math.max(0, offsetX / ACTIVATION_THRESHOLD));
  const leftRatio = Math.min(1, Math.max(0, -offsetX / ACTIVATION_THRESHOLD));

  return (
    <div
      className={`relative overflow-hidden rounded-2xl ${className}`}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
    >
      {/* Background swipe action indicators (only mounted/visible while dragging) */}
      {offsetX !== 0 && (
        <div
          className="absolute inset-0 flex items-center justify-between pointer-events-none select-none"
          aria-hidden="true"
        >
          {/* Visually on left side of screen when swiping right (+X) */}
          <div
            className={`h-full px-4 flex items-center gap-1.5 text-xs font-bold transition-opacity ${
              swipeRightAction ? swipeRightAction.toneClass : ''
            }`}
            style={{
              opacity: rightRatio,
              position: 'absolute',
              left: 0,
              top: 0,
              bottom: 0,
            }}
          >
            {swipeRightAction?.icon}
            <span>{swipeRightAction?.label}</span>
          </div>

          {/* Visually on right side of screen when swiping left (-X) */}
          <div
            className={`h-full px-4 flex items-center gap-1.5 text-xs font-bold transition-opacity ${
              swipeLeftAction ? swipeLeftAction.toneClass : ''
            }`}
            style={{
              opacity: leftRatio,
              position: 'absolute',
              right: 0,
              top: 0,
              bottom: 0,
            }}
          >
            {swipeLeftAction?.icon}
            <span>{swipeLeftAction?.label}</span>
          </div>
        </div>
      )}

      {/* Foreground Card */}
      <div
        style={{
          transform: `translate3d(${offsetX}px, 0, 0)`,
          transition: swiping ? 'none' : 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        {children}
      </div>
    </div>
  );
}
