/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';

const SINGLE_PRESS_FILL = 0.02;
const HOLD_DELAY_MS = 180;
const FILL_RATE_PER_SECOND = 0.18;
const DELETE_DELAY_MS = 650;
const TURN_TIMEOUT_MS = 5000;
const TOP_EPSILON = 0.9999;

type FillColorKey = 'amber' | 'blue' | 'red' | 'green';
type EliminationReason = 'top' | 'timeout';

// Screen layout: amber (top-left) -> blue (bottom-left) -> green (bottom-right) -> red (top-right)
const COUNTERCLOCKWISE_ORDER: FillColorKey[] = ['amber', 'blue', 'green', 'red'];

const COLOR_META: Record<FillColorKey, { hex: string; bgClass: string; label: string }> = {
  amber: { hex: '#FFBF00', bgClass: 'bg-[#FFBF00]', label: 'Amber' },
  blue: { hex: '#0067A5', bgClass: 'bg-[#0067A5]', label: 'Blue' },
  red: { hex: '#F04923', bgClass: 'bg-[#F04923]', label: 'Red' },
  green: { hex: '#00A86B', bgClass: 'bg-[#00A86B]', label: 'Green' },
};

const ORDINALS = ['1st', '2nd', '3rd'];

interface FillSegment {
  id: number;
  color: FillColorKey;
  amount: number;
}

const getNextTurnColor = (
  fromColor: FillColorKey,
  eliminated: FillColorKey[],
): FillColorKey | null => {
  const startIdx = COUNTERCLOCKWISE_ORDER.indexOf(fromColor);
  for (let offset = 1; offset <= COUNTERCLOCKWISE_ORDER.length; offset += 1) {
    const candidate = COUNTERCLOCKWISE_ORDER[(startIdx + offset) % COUNTERCLOCKWISE_ORDER.length];
    if (!eliminated.includes(candidate)) {
      return candidate;
    }
  }
  return null;
};

export default function App() {
  const [segments, setSegments] = useState<FillSegment[]>([]);
  const [holdingColor, setHoldingColor] = useState<FillColorKey | null>(null);
  const [currentTurn, setCurrentTurn] = useState<FillColorKey | null>(null);
  const [turnRemainingMs, setTurnRemainingMs] = useState<number | null>(null);
  const [eliminatedOrder, setEliminatedOrder] = useState<FillColorKey[]>([]);
  const [pendingDeleteColor, setPendingDeleteColor] = useState<FillColorKey | null>(null);
  const [lastEliminated, setLastEliminated] = useState<FillColorKey | null>(null);
  const [lastEliminationReason, setLastEliminationReason] = useState<EliminationReason | null>(
    null,
  );

  const segmentsRef = useRef<FillSegment[]>([]);
  const currentTurnRef = useRef<FillColorKey | null>(null);
  const eliminatedRef = useRef<FillColorKey[]>([]);
  const pendingDeleteRef = useRef<FillColorKey | null>(null);
  const pendingDeleteSegmentIdRef = useRef<number | null>(null);
  const nextIdRef = useRef<number>(1);
  const pressingColorRef = useRef<FillColorKey | null>(null);
  const activeSegmentIdRef = useRef<number | null>(null);
  const maxForActiveRef = useRef<number>(1);
  const holdBaseAmountRef = useRef<number>(0);
  const holdStartTimeRef = useRef<number>(0);
  const holdTimerRef = useRef<number | null>(null);
  const deleteTimerRef = useRef<number | null>(null);
  const turnIntervalRef = useRef<number | null>(null);
  const turnDeadlineRef = useRef<number>(0);
  const rafRef = useRef<number | null>(null);
  const triggerTimeoutEliminationRef = useRef<(color: FillColorKey) => void>(() => {});
  const handledByPointerOrKeyRef = useRef<Record<FillColorKey, boolean>>({
    amber: false,
    blue: false,
    red: false,
    green: false,
  });

  const cancelPressTimers = useCallback(() => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const cancelDeleteTimer = useCallback(() => {
    if (deleteTimerRef.current !== null) {
      window.clearTimeout(deleteTimerRef.current);
      deleteTimerRef.current = null;
    }
  }, []);

  const cancelTurnTimer = useCallback(() => {
    if (turnIntervalRef.current !== null) {
      window.clearInterval(turnIntervalRef.current);
      turnIntervalRef.current = null;
    }
    setTurnRemainingMs(null);
  }, []);

  const startTurnCountdown = useCallback(
    (expectedTurnColor: FillColorKey) => {
      cancelTurnTimer();
      if (
        eliminatedRef.current.length >= COUNTERCLOCKWISE_ORDER.length - 1 ||
        currentTurnRef.current !== expectedTurnColor ||
        pressingColorRef.current !== null
      ) {
        return;
      }

      turnDeadlineRef.current = performance.now() + TURN_TIMEOUT_MS;
      setTurnRemainingMs(TURN_TIMEOUT_MS);

      turnIntervalRef.current = window.setInterval(() => {
        if (
          pressingColorRef.current !== null ||
          currentTurnRef.current !== expectedTurnColor ||
          eliminatedRef.current.length >= COUNTERCLOCKWISE_ORDER.length - 1
        ) {
          cancelTurnTimer();
          return;
        }

        const remaining = Math.max(0, turnDeadlineRef.current - performance.now());
        setTurnRemainingMs(remaining);

        if (remaining <= 0) {
          cancelTurnTimer();
          triggerTimeoutEliminationRef.current(expectedTurnColor);
        }
      }, 50);
    },
    [cancelTurnTimer],
  );

  const advanceTurnFrom = useCallback(
    (fromColor: FillColorKey, eliminated: FillColorKey[], startTimerImmediately: boolean) => {
      if (eliminated.length >= COUNTERCLOCKWISE_ORDER.length - 1) {
        cancelTurnTimer();
        return null;
      }
      const nextColor = getNextTurnColor(fromColor, eliminated);
      if (nextColor) {
        currentTurnRef.current = nextColor;
        setCurrentTurn(nextColor);
        if (startTimerImmediately) {
          startTurnCountdown(nextColor);
        }
      }
      return nextColor;
    },
    [cancelTurnTimer, startTurnCountdown],
  );

  const finalizeColorDeletion = useCallback(
    (shouldStartTurnTimer: boolean) => {
      const segmentIdToDelete = pendingDeleteSegmentIdRef.current;
      if (segmentIdToDelete !== null) {
        const remainingSegments = segmentsRef.current.filter((seg) => seg.id !== segmentIdToDelete);
        segmentsRef.current = remainingSegments;
        setSegments(remainingSegments);
      }
      pendingDeleteSegmentIdRef.current = null;
      pendingDeleteRef.current = null;
      setPendingDeleteColor(null);

      if (
        shouldStartTurnTimer &&
        currentTurnRef.current !== null &&
        pressingColorRef.current === null &&
        eliminatedRef.current.length < COUNTERCLOCKWISE_ORDER.length - 1
      ) {
        startTurnCountdown(currentTurnRef.current);
      }
    },
    [startTurnCountdown],
  );

  const eliminateColor = useCallback(
    (color: FillColorKey, reason: EliminationReason, segmentId: number | null) => {
      cancelPressTimers();
      cancelTurnTimer();
      pressingColorRef.current = null;
      activeSegmentIdRef.current = null;
      setHoldingColor(null);

      if (eliminatedRef.current.includes(color)) {
        return;
      }

      const nextEliminated = [...eliminatedRef.current, color];
      eliminatedRef.current = nextEliminated;
      setEliminatedOrder(nextEliminated);
      setLastEliminated(color);
      setLastEliminationReason(reason);

      pendingDeleteRef.current = color;
      pendingDeleteSegmentIdRef.current = segmentId;
      setPendingDeleteColor(color);
      cancelDeleteTimer();

      advanceTurnFrom(color, nextEliminated, false);

      deleteTimerRef.current = window.setTimeout(() => {
        deleteTimerRef.current = null;
        finalizeColorDeletion(true);
      }, DELETE_DELAY_MS);
    },
    [advanceTurnFrom, cancelDeleteTimer, cancelPressTimers, cancelTurnTimer, finalizeColorDeletion],
  );

  useEffect(() => {
    triggerTimeoutEliminationRef.current = (color: FillColorKey) => {
      eliminateColor(color, 'timeout', null);
    };
  }, [eliminateColor]);

  const updateActiveSegmentAmount = useCallback((segmentId: number, nextAmount: number) => {
    const updated = segmentsRef.current.map((seg) =>
      seg.id === segmentId ? { ...seg, amount: nextAmount } : seg,
    );
    segmentsRef.current = updated;
    setSegments(updated);
  }, []);

  const stepSegment = useCallback(
    (color: FillColorKey, increment: number) => {
      if (
        (currentTurnRef.current !== null && color !== currentTurnRef.current) ||
        eliminatedRef.current.includes(color) ||
        eliminatedRef.current.length >= COUNTERCLOCKWISE_ORDER.length - 1
      ) {
        return null;
      }

      if (currentTurnRef.current === null) {
        currentTurnRef.current = color;
        setCurrentTurn(color);
      }

      // Pressing the active square stops its 5-second countdown
      cancelTurnTimer();

      // If a previous color is awaiting deletion, finalize its deletion immediately
      if (pendingDeleteRef.current !== null) {
        cancelDeleteTimer();
        finalizeColorDeletion(false);
      }

      const current = segmentsRef.current;
      const total = current.reduce((sum, seg) => sum + seg.amount, 0);
      if (total >= TOP_EPSILON) {
        return null;
      }

      const last = current[current.length - 1];
      if (last && last.color === color) {
        const otherTotal = total - last.amount;
        const maxAmount = Math.max(0, 1 - otherTotal);
        const nextAmount = Math.min(maxAmount, last.amount + increment);
        const updated = current.map((seg, idx) =>
          idx === current.length - 1 ? { ...seg, amount: nextAmount } : seg,
        );
        segmentsRef.current = updated;
        setSegments(updated);

        if (nextAmount >= maxAmount * TOP_EPSILON && maxAmount > 0) {
          eliminateColor(color, 'top', last.id);
          return null;
        }
        return { segmentId: last.id, amount: nextAmount, maxAmount };
      }

      const maxAmount = Math.max(0, 1 - total);
      const nextAmount = Math.min(maxAmount, increment);
      const newSegment: FillSegment = {
        id: nextIdRef.current++,
        color,
        amount: nextAmount,
      };
      const updated = [...current, newSegment];
      segmentsRef.current = updated;
      setSegments(updated);

      if (nextAmount >= maxAmount * TOP_EPSILON && maxAmount > 0) {
        eliminateColor(color, 'top', newSegment.id);
        return null;
      }
      return { segmentId: newSegment.id, amount: nextAmount, maxAmount };
    },
    [cancelDeleteTimer, cancelTurnTimer, eliminateColor, finalizeColorDeletion],
  );

  const tick = useCallback(
    (now: number) => {
      const activeColor = pressingColorRef.current;
      const activeId = activeSegmentIdRef.current;
      if (activeColor === null || activeId === null) {
        return;
      }
      const elapsedSeconds = (now - holdStartTimeRef.current) / 1000;
      const nextAmount = Math.min(
        maxForActiveRef.current,
        holdBaseAmountRef.current + elapsedSeconds * FILL_RATE_PER_SECOND,
      );
      updateActiveSegmentAmount(activeId, nextAmount);

      if (nextAmount >= maxForActiveRef.current * TOP_EPSILON) {
        updateActiveSegmentAmount(activeId, maxForActiveRef.current);
        eliminateColor(activeColor, 'top', activeId);
        return;
      }

      rafRef.current = window.requestAnimationFrame(tick);
    },
    [eliminateColor, updateActiveSegmentAmount],
  );

  const startFill = useCallback(
    (color: FillColorKey) => {
      if (
        (currentTurnRef.current !== null && color !== currentTurnRef.current) ||
        pressingColorRef.current !== null ||
        eliminatedRef.current.includes(color) ||
        eliminatedRef.current.length >= COUNTERCLOCKWISE_ORDER.length - 1
      ) {
        return;
      }
      pressingColorRef.current = color;
      setHoldingColor(null);
      cancelPressTimers();
      cancelTurnTimer();

      const result = stepSegment(color, SINGLE_PRESS_FILL);
      if (!result) {
        pressingColorRef.current = null;
        activeSegmentIdRef.current = null;
        return;
      }

      activeSegmentIdRef.current = result.segmentId;
      maxForActiveRef.current = result.maxAmount;

      holdTimerRef.current = window.setTimeout(() => {
        if (pressingColorRef.current !== color || activeSegmentIdRef.current !== result.segmentId) {
          return;
        }
        setHoldingColor(color);
        holdBaseAmountRef.current = result.amount;
        holdStartTimeRef.current = performance.now();
        rafRef.current = window.requestAnimationFrame(tick);
      }, HOLD_DELAY_MS);
    },
    [cancelPressTimers, cancelTurnTimer, stepSegment, tick],
  );

  const stopFill = useCallback(
    (expectedColor?: FillColorKey) => {
      const activeColor = pressingColorRef.current;
      if (!activeColor || (expectedColor && activeColor !== expectedColor)) {
        return;
      }
      pressingColorRef.current = null;
      activeSegmentIdRef.current = null;
      setHoldingColor(null);
      cancelPressTimers();
      advanceTurnFrom(activeColor, eliminatedRef.current, true);
    },
    [advanceTurnFrom, cancelPressTimers],
  );

  useEffect(() => {
    const handleGlobalPointerEnd = () => {
      stopFill();
    };
    window.addEventListener('pointerup', handleGlobalPointerEnd);
    window.addEventListener('pointercancel', handleGlobalPointerEnd);
    return () => {
      window.removeEventListener('pointerup', handleGlobalPointerEnd);
      window.removeEventListener('pointercancel', handleGlobalPointerEnd);
      cancelPressTimers();
      cancelDeleteTimer();
      cancelTurnTimer();
    };
  }, [cancelDeleteTimer, cancelPressTimers, cancelTurnTimer, stopFill]);

  const makePointerDownHandler =
    (color: FillColorKey) => (e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') {
        return;
      }
      handledByPointerOrKeyRef.current[color] = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unsupported in synthetic environments
      }
      startFill(color);
    };

  const makeKeyDownHandler =
    (color: FillColorKey) => (e: React.KeyboardEvent<HTMLButtonElement>) => {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        if (!e.repeat) {
          handledByPointerOrKeyRef.current[color] = true;
          startFill(color);
        }
      }
    };

  const makeKeyUpHandler =
    (color: FillColorKey) => (e: React.KeyboardEvent<HTMLButtonElement>) => {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        stopFill(color);
      }
    };

  const makeClickHandler = (color: FillColorKey) => () => {
    if (handledByPointerOrKeyRef.current[color]) {
      handledByPointerOrKeyRef.current[color] = false;
      return;
    }
    const result = stepSegment(color, SINGLE_PRESS_FILL);
    if (result) {
      advanceTurnFrom(color, eliminatedRef.current, true);
    }
  };

  const handleResetGame = () => {
    cancelPressTimers();
    cancelDeleteTimer();
    cancelTurnTimer();
    pressingColorRef.current = null;
    activeSegmentIdRef.current = null;
    pendingDeleteRef.current = null;
    pendingDeleteSegmentIdRef.current = null;
    eliminatedRef.current = [];
    segmentsRef.current = [];
    currentTurnRef.current = null;
    setHoldingColor(null);
    setPendingDeleteColor(null);
    setEliminatedOrder([]);
    setLastEliminated(null);
    setLastEliminationReason(null);
    setSegments([]);
    setCurrentTurn(null);
  };

  let runningTotal = 0;
  const cumulativeLayers = segments.map((seg) => {
    runningTotal = Math.min(1, runningTotal + seg.amount);
    return {
      ...seg,
      cumulativeTop: runningTotal,
    };
  });

  const isGameOver = eliminatedOrder.length >= COUNTERCLOCKWISE_ORDER.length - 1;
  const winnerColor = isGameOver
    ? COUNTERCLOCKWISE_ORDER.find((c) => !eliminatedOrder.includes(c)) ?? null
    : null;
  const winnerRevealed = isGameOver && pendingDeleteColor === null && winnerColor !== null;
  const transitionClass = holdingColor !== null ? '' : 'transition-transform duration-150 ease-out';
  const hasActivity = segments.length > 0 || eliminatedOrder.length > 0 || currentTurn !== null;

  const renderColorButton = (color: FillColorKey) => {
    const meta = COLOR_META[color];
    const isEliminated = eliminatedOrder.includes(color);
    const isPendingDelete = pendingDeleteColor === color;
    const isDeleted = (isEliminated && !isPendingDelete) || winnerRevealed;
    const isActiveTurn = !isGameOver && !isEliminated && (currentTurn === null || currentTurn === color);
    const isFreeStart = currentTurn === null;
    const isDisabled = isEliminated || isGameOver || !isActiveTurn;

    if (isDeleted) {
      return (
        <div
          key={color}
          aria-hidden="true"
          className="h-10 w-10 shrink-0 pointer-events-none invisible sm:h-16 sm:w-16"
        />
      );
    }

    return (
      <button
        key={color}
        type="button"
        disabled={isDisabled}
        onPointerDown={makePointerDownHandler(color)}
        onPointerUp={() => stopFill(color)}
        onPointerCancel={() => stopFill(color)}
        onKeyDown={makeKeyDownHandler(color)}
        onKeyUp={makeKeyUpHandler(color)}
        onBlur={() => stopFill(color)}
        onClick={makeClickHandler(color)}
        aria-label={
          isPendingDelete
            ? `${meta.label} — eliminated and being deleted`
            : isFreeStart
              ? `Start by filling center square with ${meta.label}`
              : isActiveTurn
                ? `Active turn: fill center square with ${meta.label}`
                : `${meta.label} — waiting for counterclockwise turn`
        }
        className={`relative h-10 w-10 shrink-0 border-0 p-0 transition-all duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:h-16 sm:w-16 ${
          isPendingDelete
            ? 'scale-75 opacity-0 pointer-events-none'
            : isGameOver
              ? 'cursor-default'
              : isFreeStart
                ? 'cursor-pointer opacity-100 active:scale-95'
                : isActiveTurn
                  ? 'cursor-pointer opacity-100 ring-2 ring-white ring-offset-4 ring-offset-black active:scale-95'
                  : 'cursor-not-allowed opacity-35'
        } ${meta.bgClass}`}
      />
    );
  };

  const formattedSeconds =
    turnRemainingMs !== null ? `${(turnRemainingMs / 1000).toFixed(1)}s` : null;
  const isUrgent = turnRemainingMs !== null && turnRemainingMs <= 2000;

  return (
    <main
      className="flex h-dvh w-screen flex-col items-center justify-center gap-6 bg-black px-4 select-none"
      aria-label="Color elimination game"
    >
      {/* Top status line with reserved height to prevent layout shift */}
      <div className="flex h-8 items-center justify-center">
        {winnerRevealed && winnerColor ? (
          <div className="flex items-center gap-2.5 text-base font-semibold text-white">
            <span>Winner</span>
            <span className="text-neutral-500" aria-hidden="true">
              ·
            </span>
            <span>{COLOR_META[winnerColor].label}</span>
          </div>
        ) : pendingDeleteColor && lastEliminated ? (
          <div className="flex items-center gap-2.5 text-sm font-medium text-neutral-200">
            <span
              className={`h-3.5 w-3.5 shrink-0 ${COLOR_META[lastEliminated].bgClass}`}
              aria-hidden="true"
            />
            <span>
              {COLOR_META[lastEliminated].label} eliminated{' '}
              {ORDINALS[eliminatedOrder.indexOf(lastEliminated)]}
              {lastEliminationReason === 'timeout' ? ' (time expired)' : ''}
            </span>
          </div>
        ) : currentTurn ? (
          <div className="flex items-center gap-2.5 text-xs font-medium text-neutral-300">
            <span
              className={`h-3 w-3 shrink-0 ${COLOR_META[currentTurn].bgClass}`}
              aria-hidden="true"
            />
            <span>Turn: {COLOR_META[currentTurn].label}</span>
            {formattedSeconds !== null && (
              <>
                <span className="text-neutral-600" aria-hidden="true">
                  ·
                </span>
                <span
                  className={`tabular-nums ${
                    isUrgent ? 'font-semibold text-[#F04923]' : 'text-neutral-300'
                  }`}
                >
                  {formattedSeconds}
                </span>
              </>
            )}
          </div>
        ) : null}
      </div>

      {/* Main game board */}
      <div className="flex items-center justify-center gap-4 sm:gap-10">
        <div className="flex flex-col gap-4 sm:gap-10">
          {renderColorButton('amber')}
          {renderColorButton('blue')}
        </div>

        <div
          className="relative flex h-56 w-48 shrink-0 items-center justify-center overflow-hidden bg-white sm:h-[352px] sm:w-80"
          aria-label={
            winnerRevealed && winnerColor
              ? `Centered square completely filled with winning color ${COLOR_META[winnerColor].label}`
              : `Centered white square, ${Math.round(runningTotal * 100)}% filled`
          }
        >
          {!hasActivity && (
            <p className="px-6 text-center text-lg font-bold text-neutral-800 [text-wrap:balance] sm:text-2xl">
              Press any color to start
            </p>
          )}
          {[...cumulativeLayers].reverse().map((layer) => (
            <div
              key={layer.id}
              aria-hidden="true"
              className={`absolute inset-0 origin-bottom ${COLOR_META[layer.color].bgClass} ${transitionClass}`}
              style={{ transform: `scaleY(${layer.cumulativeTop})` }}
            />
          ))}
          {winnerColor && (
            <div
              aria-hidden="true"
              className={`absolute inset-0 z-50 origin-bottom transition-transform duration-500 ease-out ${
                COLOR_META[winnerColor].bgClass
              } ${winnerRevealed ? 'scale-y-100' : 'scale-y-0'}`}
            />
          )}
          {winnerRevealed && (
            <button
              type="button"
              onClick={handleResetGame}
              className="relative z-[60] h-10 cursor-pointer rounded-md border border-white/25 bg-neutral-950/90 px-5 text-sm font-semibold text-white shadow-md transition-colors hover:bg-black focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white whitespace-nowrap shrink-0"
            >
              Play Again
            </button>
          )}
        </div>

        <div className="flex flex-col gap-4 sm:gap-10">
          {renderColorButton('red')}
          {renderColorButton('green')}
        </div>
      </div>

      {/* Symmetric bottom spacer matching top status slot */}
      <div className="h-8" aria-hidden="true" />
    </main>
  );
}
