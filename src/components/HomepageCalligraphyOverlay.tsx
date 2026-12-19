import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  CALLIGRAPHY_ANIMATION_CONFIG,
  CALLIGRAPHY_ARTWORK_BOUNDS,
  CALLIGRAPHY_ASSET_PATH,
  CALLIGRAPHY_LAYOUT_CONFIG,
} from '../config/homepageCalligraphy';
import {
  buildVariableWidthRibbonPath,
  hasCustomWidthProfile,
  sampleArcLengthTrajectory,
} from '../utils/calligraphyVariableWidth';

/**
 * Module-scoped session flag ensuring the brushstroke reveal plays once on the
 * initial homepage visit and never replays during ordinary React re-renders,
 * archive hydration, or in-app route returns.
 */
let hasCompletedCalligraphyReveal = false;

function prefersReducedMotionNow(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export interface CalligraphyOverlayBreakpointOverride {
  width: string;
  right: string;
  top: string;
  rotationDeg: number;
  opacity?: number;
}

export interface CalligraphyOverlayLayoutOverride {
  zIndex: number;
  opacity: number;
  breakpoints: {
    mobile: CalligraphyOverlayBreakpointOverride;
    tablet: CalligraphyOverlayBreakpointOverride;
    desktop: CalligraphyOverlayBreakpointOverride;
    wideDesktop: CalligraphyOverlayBreakpointOverride;
  };
}

export interface HomepageCalligraphyOverlayProps {
  /** Dev-only live layout override (unused in production) */
  devLayoutOverride?: CalligraphyOverlayLayoutOverride | null;
  /** Dev-only toggle to display completed artwork by default while positioning */
  devShowCompletedByDefault?: boolean;
  /** Dev-only replay counter; incrementing replays the exact approved reveal in-place */
  devReplayToken?: number;
  /** Dev-only notification when reveal state transitions */
  onDevRevealStateChange?: (state: 'loading' | 'animating' | 'complete') => void;
  /** Dev-only direct-manipulation handles rendered inside the same max-w-7xl frame */
  devRenderInteractiveLayer?: (params: {
    layoutVars: React.CSSProperties;
    containerRef: React.RefObject<HTMLDivElement | null>;
    markRef: React.RefObject<HTMLDivElement | null>;
  }) => React.ReactNode;
}

export const HomepageCalligraphyOverlay: React.FC<HomepageCalligraphyOverlayProps> = ({
  devLayoutOverride = null,
  devShowCompletedByDefault = false,
  devReplayToken = 0,
  onDevRevealStateChange,
  devRenderInteractiveLayer,
}) => {
  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const maskId = `rui-calligraphy-mask-${safeId}-${devReplayToken}`;
  const clipPrefix = `rui-calligraphy-clip-${safeId}`;

  const [isFullyRevealed, setIsFullyRevealed] = useState<boolean>(
    () =>
      devShowCompletedByDefault ||
      hasCompletedCalligraphyReveal ||
      prefersReducedMotionNow()
  );
  const [imageReady, setImageReady] = useState<boolean>(() => isFullyRevealed);
  const timerRef = useRef<number | null>(null);
  const lastReplayTokenRef = useRef<number>(devReplayToken);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const markRef = useRef<HTMLDivElement | null>(null);

  // When dev composition editor turns on default-completed mode (and no replay is active), settle immediately
  useEffect(() => {
    if (devShowCompletedByDefault && devReplayToken === lastReplayTokenRef.current) {
      setIsFullyRevealed(true);
      setImageReady(true);
    }
  }, [devShowCompletedByDefault, devReplayToken]);

  // Dev-only in-place replay trigger: replays the exact approved stroke reveal in the same box
  useEffect(() => {
    if (devReplayToken <= 0 || devReplayToken === lastReplayTokenRef.current) return;
    lastReplayTokenRef.current = devReplayToken;

    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    if (prefersReducedMotionNow()) {
      setImageReady(true);
      setIsFullyRevealed(true);
      return;
    }

    setImageReady(true);
    setIsFullyRevealed(false);
  }, [devReplayToken]);

  // Preload the original transparent PNG before starting the stroke reveal so
  // initial strokes are never missed while the asset downloads on cold loads.
  useEffect(() => {
    if (isFullyRevealed) return;

    let cancelled = false;
    const preloader = new Image();
    const markReady = () => {
      if (!cancelled) {
        setImageReady(true);
      }
    };

    preloader.onload = markReady;
    preloader.onerror = markReady;
    preloader.src = CALLIGRAPHY_ASSET_PATH;
    if (preloader.complete && preloader.naturalWidth > 0) {
      markReady();
    }

    return () => {
      cancelled = true;
    };
  }, [isFullyRevealed]);

  // Listen for live prefers-reduced-motion changes
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handleChange = () => {
      if (mq.matches) {
        hasCompletedCalligraphyReveal = true;
        setIsFullyRevealed(true);
      }
    };
    mq.addEventListener?.('change', handleChange);
    return () => mq.removeEventListener?.('change', handleChange);
  }, []);

  // Transition seamlessly to the unmasked original image once all strokes finish
  // (mask covers 100.00% of ink pixels at t = 1.0 so there is zero visual shift).
  useEffect(() => {
    if (isFullyRevealed || !imageReady) return;

    const totalMs =
      CALLIGRAPHY_ANIMATION_CONFIG.delayMs + CALLIGRAPHY_ANIMATION_CONFIG.durationMs + 140;

    timerRef.current = window.setTimeout(() => {
      hasCompletedCalligraphyReveal = true;
      setIsFullyRevealed(true);
    }, totalMs);

    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [isFullyRevealed, imageReady, devReplayToken]);

  const revealState: 'loading' | 'animating' | 'complete' = isFullyRevealed
    ? 'complete'
    : imageReady
    ? 'animating'
    : 'loading';

  useEffect(() => {
    onDevRevealStateChange?.(revealState);
  }, [revealState, onDevRevealStateChange]);

  const activeLayout = devLayoutOverride ?? CALLIGRAPHY_LAYOUT_CONFIG;
  const { breakpoints, zIndex, opacity } = activeLayout;
  const { durationMs, delayMs, strokeRevealSequence } = CALLIGRAPHY_ANIMATION_CONFIG;

  // Precompute variable-width ribbon clip geometry strictly for strokes that define a custom widthProfile
  const widthProfileRibbons = useMemo(() => {
    const map = new Map<
      string,
      { tipRibbon: string; bodyRibbon: string; envRibbon: string; maxScale: number }
    >();
    for (const stroke of strokeRevealSequence) {
      if (!hasCustomWidthProfile(stroke.widthProfile) || !stroke.widthProfile) continue;
      const samples = sampleArcLengthTrajectory(stroke.d, 4);
      const maxScale = Math.max(1, ...stroke.widthProfile.map((s) => s.scale));
      map.set(stroke.id, {
        tipRibbon: buildVariableWidthRibbonPath(samples, stroke.tipWidth, stroke.widthProfile, 1),
        bodyRibbon: buildVariableWidthRibbonPath(samples, stroke.bodyWidth, stroke.widthProfile, 1),
        envRibbon: buildVariableWidthRibbonPath(
          samples,
          stroke.envelopeWidth,
          stroke.widthProfile,
          1
        ),
        maxScale,
      });
    }
    return map;
  }, [strokeRevealSequence]);

  const mobileBp = breakpoints.mobile as CalligraphyOverlayBreakpointOverride;
  const tabletBp = breakpoints.tablet as CalligraphyOverlayBreakpointOverride;
  const desktopBp = breakpoints.desktop as CalligraphyOverlayBreakpointOverride;
  const wideBp = breakpoints.wideDesktop as CalligraphyOverlayBreakpointOverride;

  // Bind breakpoint layout parameters to CSS custom properties for pure-CSS responsiveness
  const layoutVars = {
    '--cal-z': String(zIndex),
    '--cal-opacity': String(opacity),
    '--cal-w-mobile': mobileBp.width,
    '--cal-right-mobile': mobileBp.right,
    '--cal-top-mobile': mobileBp.top,
    '--cal-rot-mobile': `${mobileBp.rotationDeg}deg`,
    '--cal-opacity-mobile': String(mobileBp.opacity ?? opacity),
    '--cal-w-tablet': tabletBp.width,
    '--cal-right-tablet': tabletBp.right,
    '--cal-top-tablet': tabletBp.top,
    '--cal-rot-tablet': `${tabletBp.rotationDeg}deg`,
    '--cal-opacity-tablet': String(tabletBp.opacity ?? opacity),
    '--cal-w-desktop': desktopBp.width,
    '--cal-right-desktop': desktopBp.right,
    '--cal-top-desktop': desktopBp.top,
    '--cal-rot-desktop': `${desktopBp.rotationDeg}deg`,
    '--cal-opacity-desktop': String(desktopBp.opacity ?? opacity),
    '--cal-w-wide': wideBp.width,
    '--cal-right-wide': wideBp.right,
    '--cal-top-wide': wideBp.top,
    '--cal-rot-wide': `${wideBp.rotationDeg}deg`,
    '--cal-opacity-wide': String(wideBp.opacity ?? opacity),
  } as React.CSSProperties;

  const shouldRunStrokeAnimation = !isFullyRevealed && imageReady;

  return (
    <div
      id="homepage-calligraphy-layer"
      className="pointer-events-none select-none absolute inset-x-0 top-0"
      style={{ zIndex }}
      aria-hidden={devRenderInteractiveLayer ? undefined : true}
    >
      {/* Anchor to the same max-w-7xl editorial frame as RuiHero and CuratedEditorialGrid */}
      <div
        ref={containerRef}
        className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8"
      >
        <div
          ref={markRef}
          className="rui-calligraphy-mark"
          style={layoutVars}
          data-reveal-state={revealState}
        >
          <svg
            key={`cal-svg-${devReplayToken}`}
            viewBox={CALLIGRAPHY_ARTWORK_BOUNDS.viewBox}
            className="block w-full h-auto overflow-visible"
            role="presentation"
            focusable="false"
          >
            {!isFullyRevealed && (
              <defs>
                {/* Individually bounded organic alpha-contour clip regions for each stroke phase */}
                {strokeRevealSequence.map((stroke) => {
                  const ribbon = widthProfileRibbons.get(stroke.id);
                  return (
                    <React.Fragment key={`clip-group-${stroke.id}`}>
                      <clipPath id={`${clipPrefix}-${stroke.id}`} clipPathUnits="userSpaceOnUse">
                        <path d={stroke.regionD} clipRule="evenodd" />
                      </clipPath>
                      {ribbon && (
                        <>
                          <clipPath
                            id={`${clipPrefix}-${stroke.id}-tip`}
                            clipPathUnits="userSpaceOnUse"
                          >
                            <path d={ribbon.tipRibbon} />
                          </clipPath>
                          <clipPath
                            id={`${clipPrefix}-${stroke.id}-body`}
                            clipPathUnits="userSpaceOnUse"
                          >
                            <path d={ribbon.bodyRibbon} />
                          </clipPath>
                          <clipPath
                            id={`${clipPrefix}-${stroke.id}-env`}
                            clipPathUnits="userSpaceOnUse"
                          >
                            <path d={ribbon.envRibbon} />
                          </clipPath>
                        </>
                      )}
                    </React.Fragment>
                  );
                })}

                <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="2000" height="2000">
                  <rect x="0" y="0" width="2000" height="2000" fill="#000000" />
                  {shouldRunStrokeAnimation &&
                    strokeRevealSequence.map((stroke) => {
                      const strokeDelayMs = Math.round(delayMs + stroke.start * durationMs);
                      const strokeDurationMs = Math.max(
                        45,
                        Math.round((stroke.end - stroke.start) * durationMs)
                      );
                      // Concentric tapered wet-brush leading front:
                      // narrow core brush tip leads first, mid pressure body blooms right behind,
                      // and outer envelope fills full pressure bellies strictly within regionD.
                      const layerDurationMs = Math.max(40, Math.round(strokeDurationMs * 0.94));
                      const bodyLagMs = Math.round(strokeDurationMs * 0.03);
                      const envLagMs = Math.round(strokeDurationMs * 0.06);
                      const ribbon = widthProfileRibbons.get(stroke.id);
                      const scaleBoost = ribbon ? ribbon.maxScale : 1;

                      const tipPath = (
                        <path
                          d={stroke.d}
                          fill="none"
                          stroke="#ffffff"
                          strokeWidth={Math.ceil(stroke.tipWidth * scaleBoost)}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          pathLength={1}
                          className="rui-calligraphy-mask-stroke"
                          style={{
                            animationDuration: `${layerDurationMs}ms`,
                            animationDelay: `${strokeDelayMs}ms`,
                            animationTimingFunction: stroke.easing,
                          }}
                        />
                      );
                      const bodyPath = (
                        <path
                          d={stroke.d}
                          fill="none"
                          stroke="#ffffff"
                          strokeWidth={Math.ceil(stroke.bodyWidth * scaleBoost)}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          pathLength={1}
                          className="rui-calligraphy-mask-stroke"
                          style={{
                            animationDuration: `${layerDurationMs}ms`,
                            animationDelay: `${strokeDelayMs + bodyLagMs}ms`,
                            animationTimingFunction: stroke.easing,
                          }}
                        />
                      );
                      const envPath = (
                        <path
                          d={stroke.d}
                          fill="none"
                          stroke="#ffffff"
                          strokeWidth={Math.ceil(stroke.envelopeWidth * scaleBoost)}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          pathLength={1}
                          className="rui-calligraphy-mask-stroke"
                          style={{
                            animationDuration: `${layerDurationMs}ms`,
                            animationDelay: `${strokeDelayMs + envLagMs}ms`,
                            animationTimingFunction: stroke.easing,
                          }}
                        />
                      );

                      return (
                        <g
                          key={stroke.id}
                          clipPath={`url(#${clipPrefix}-${stroke.id})`}
                          data-stroke-id={stroke.id}
                        >
                          {ribbon ? (
                            <>
                              <g clipPath={`url(#${clipPrefix}-${stroke.id}-tip)`}>{tipPath}</g>
                              <g clipPath={`url(#${clipPrefix}-${stroke.id}-body)`}>{bodyPath}</g>
                              <g clipPath={`url(#${clipPrefix}-${stroke.id}-env)`}>{envPath}</g>
                            </>
                          ) : (
                            <>
                              {tipPath}
                              {bodyPath}
                              {envPath}
                            </>
                          )}
                        </g>
                      );
                    })}
                </mask>
              </defs>
            )}

            {/* Original untouched transparent calligraphy PNG rendered at exact 2000x2000 native proportions */}
            <image
              href={CALLIGRAPHY_ASSET_PATH}
              x={0}
              y={0}
              width={CALLIGRAPHY_ARTWORK_BOUNDS.naturalWidth}
              height={CALLIGRAPHY_ARTWORK_BOUNDS.naturalHeight}
              preserveAspectRatio="xMidYMid meet"
              mask={isFullyRevealed ? undefined : `url(#${maskId})`}
              style={{
                opacity: isFullyRevealed || imageReady ? 1 : 0,
              }}
            />
          </svg>
        </div>
        {devRenderInteractiveLayer?.({ layoutVars, containerRef, markRef })}
      </div>
    </div>
  );
};
