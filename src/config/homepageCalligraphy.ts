/**
 * Homepage Calligraphy Configuration
 *
 * Centralizes all visual placement, responsive breakpoint geometry, and
 * brushstroke reveal timing for the original RUI (睿) calligraphy artwork.
 *
 * Adjust any parameter below to tune size, position, rotation, layer ordering,
 * or brushstroke choreography without modifying component logic.
 */

import { CALLIGRAPHY_STROKE_CONTOURS } from './homepageCalligraphyContours';

export interface CalligraphyWidthStop {
  /** Normalized arc-length position along the stroke trajectory [0..1] */
  t: number;
  /** Local multiplier applied to tipWidth / bodyWidth / envelopeWidth (1.0 = uniform) */
  scale: number;
}

export interface CalligraphyStrokeSpec {
  id: string;
  /** Canonical calligraphic stroke number (1..14) preserving natural brush order */
  strokeIndex: number;
  label: string;
  /** SVG trajectory path in native 2000x2000 artwork coordinates following brush direction */
  d: string;
  /** Alpha-channel organic ink contour bounding this stroke phase strictly to its true edges */
  regionD: string;
  /** Leading core brush-tip width in artwork units (fine hairlines and delicate tips) */
  tipWidth: number;
  /** Intermediate pressure body width blooming smoothly behind the leading tip */
  bodyWidth: number;
  /** Tight outer envelope width filling full pressure bellies inside regionD */
  envelopeWidth: number;
  /** Optional local reveal width multiplier curve along normalized arc length [0..1] */
  widthProfile?: CalligraphyWidthStop[];
  /** Normalized start progress [0..1] of total animation duration */
  start: number;
  /** Normalized end progress [0..1] of total animation duration */
  end: number;
  /** CSS easing curve expressing brush acceleration and deceleration */
  easing: string;
}

export interface CalligraphyBreakpointPlacement {
  /** Rendered width of the calligraphic mark (preserves exact original aspect ratio) */
  width: string;
  /** Horizontal offset from the right edge of the homepage editorial frame (e.g. '12%', '16px') */
  right: string;
  /** Vertical offset from the top of the homepage composition (below header) */
  top: string;
  /** Subtle angular rotation in degrees (0 for strictly upright) */
  rotationDeg: number;
}

export const CALLIGRAPHY_ASSET_PATH = '/assets/brand/rui-calligraphy.png';

/**
 * Intrinsic dimensions of the untouched original transparent PNG and the
 * tight SVG viewBox framing the ink bounding box ([413..1159] x [289..1076])
 * with breathing room so the original file remains unaltered while display
 * sizing maps cleanly to the visible mark.
 */
export const CALLIGRAPHY_ARTWORK_BOUNDS = {
  naturalWidth: 2000,
  naturalHeight: 2000,
  viewBox: '390 270 795 830',
  aspectRatio: 795 / 830,
} as const;

export const CALLIGRAPHY_ANIMATION_CONFIG = {
  /** Total brushstroke reveal duration in milliseconds (~2.65s) */
  durationMs: 2650,
  /** Brief initial pause after homepage load before first ink touches paper */
  delayMs: 200,
  /**
   * 14-stroke calligraphic reveal sequence (with self-folding turns cleanly
   * bounded into continuous sub-phases) following the exact alpha-channel ink
   * contours, variable pressure widths, natural trajectories, and inter-radical
   * cadence of the supplied 睿 (Ruì) artwork.
   */
  strokeRevealSequence: [
    // Opening radical: 卜 (top vertical spine + short right horizontal)
    {
      id: 'stroke-01-top-shu',
      strokeIndex: 1,
      label: 'Top vertical spine (卜 竖)',
      d: 'M 776 284 Q 792 365 786 472',
      regionD: CALLIGRAPHY_STROKE_CONTOURS['stroke-01-top-shu'],
      tipWidth: 16,
      bodyWidth: 27,
      envelopeWidth: 58,
      start: 0.0,
      end: 0.068,
      easing: 'cubic-bezier(0.22, 0.61, 0.36, 1)',
    },
    {
      id: 'stroke-02-top-heng',
      strokeIndex: 2,
      label: 'Top right horizontal tick (卜 横)',
      d: 'M 786 385 Q 842 380 898 386',
      regionD: CALLIGRAPHY_STROKE_CONTOURS['stroke-02-top-heng'],
      tipWidth: 14,
      bodyWidth: 23,
      envelopeWidth: 44,
      start: 0.065,
      end: 0.115,
      easing: 'cubic-bezier(0.25, 0.46, 0.45, 0.94)',
    },
    // Subtle natural pause (0.115 -> 0.140) as brush lifts to left shoulder
    // Crown radical: 冖 (left drop + broad roof horizontal & inward hook)
    {
      id: 'stroke-03-crown-left',
      strokeIndex: 3,
      label: 'Crown left slant drop (冖 左点)',
      d: 'M 700 430 Q 624 466 586 544',
      regionD: CALLIGRAPHY_STROKE_CONTOURS['stroke-03-crown-left'],
      tipWidth: 16,
      bodyWidth: 26,
      envelopeWidth: 66,
      start: 0.14,
      end: 0.195,
      easing: 'cubic-bezier(0.2, 0.55, 0.3, 1)',
    },
    {
      id: 'stroke-04a-crown-roof',
      strokeIndex: 4,
      label: 'Crown roof horizontal (冖 横)',
      d: 'M 610 494 Q 795 458 986 474 L 1018 492',
      regionD: CALLIGRAPHY_STROKE_CONTOURS['stroke-04a-crown-roof'],
      tipWidth: 15,
      bodyWidth: 24,
      envelopeWidth: 59,
      widthProfile: [
        { t: 0.08, scale: 1.79 },
        { t: 0.3, scale: 1 },
        { t: 0.5, scale: 1 },
        { t: 0.72, scale: 1 },
        { t: 0.92, scale: 1 },
      ],
      start: 0.2,
      end: 0.28,
      easing: 'cubic-bezier(0.26, 0.12, 0.35, 1)',
    },
    {
      id: 'stroke-04b-crown-hook',
      strokeIndex: 4,
      label: 'Crown roof inward hook (冖 钩)',
      d: 'M 1002 490 Q 974 514 938 548',
      regionD: CALLIGRAPHY_STROKE_CONTOURS['stroke-04b-crown-hook'],
      tipWidth: 14,
      bodyWidth: 22,
      envelopeWidth: 56,
      start: 0.278,
      end: 0.305,
      easing: 'cubic-bezier(0.18, 0.55, 0.3, 1)',
    },
    // Subtle pause (0.305 -> 0.330)
    // Upper inner structure: horizontal-turn-sweep + twin flanking dots
    {
      id: 'stroke-05a-upper-inner-bar',
      strokeIndex: 5,
      label: 'Upper inner horizontal (横撇·横)',
      d: 'M 704 530 L 692 556 Q 805 544 916 542',
      regionD: CALLIGRAPHY_STROKE_CONTOURS['stroke-05a-upper-inner-bar'],
      tipWidth: 16,
      bodyWidth: 27,
      envelopeWidth: 49,
      start: 0.33,
      end: 0.386,
      easing: 'cubic-bezier(0.26, 0.14, 0.32, 1)',
    },
    {
      id: 'stroke-05b-upper-inner-pull',
      strokeIndex: 5,
      label: 'Upper inner diagonal pull (横撇·撇)',
      d: 'M 910 542 L 818 620',
      regionD: CALLIGRAPHY_STROKE_CONTOURS['stroke-05b-upper-inner-pull'],
      tipWidth: 10,
      bodyWidth: 21,
      envelopeWidth: 53,
      start: 0.384,
      end: 0.415,
      easing: 'cubic-bezier(0.2, 0.55, 0.3, 1)',
    },
    {
      id: 'stroke-06a-mid-left-drop',
      strokeIndex: 6,
      label: 'Left flanking brush tick entry',
      d: 'M 676 596 L 616 650',
      regionD: CALLIGRAPHY_STROKE_CONTOURS['stroke-06a-mid-left-drop'],
      tipWidth: 16,
      bodyWidth: 25,
      envelopeWidth: 46,
      start: 0.425,
      end: 0.445,
      easing: 'cubic-bezier(0.2, 0.6, 0.35, 1)',
    },
    {
      id: 'stroke-06b-mid-left-flick',
      strokeIndex: 6,
      label: 'Left flanking brush tick return',
      d: 'M 622 646 L 710 615',
      regionD: CALLIGRAPHY_STROKE_CONTOURS['stroke-06b-mid-left-flick'],
      tipWidth: 10,
      bodyWidth: 15,
      envelopeWidth: 31,
      start: 0.443,
      end: 0.462,
      easing: 'cubic-bezier(0.18, 0.65, 0.32, 1)',
    },
    {
      id: 'stroke-07a-mid-right-press',
      strokeIndex: 7,
      label: 'Right flanking brush tick press',
      d: 'M 872 584 Q 928 614 974 629',
      regionD: CALLIGRAPHY_STROKE_CONTOURS['stroke-07a-mid-right-press'],
      tipWidth: 14,
      bodyWidth: 22,
      envelopeWidth: 41,
      start: 0.47,
      end: 0.493,
      easing: 'cubic-bezier(0.2, 0.6, 0.35, 1)',
    },
    {
      id: 'stroke-07b-mid-right-flick',
      strokeIndex: 7,
      label: 'Right flanking brush tick return',
      d: 'M 968 628 L 848 657',
      regionD: CALLIGRAPHY_STROKE_CONTOURS['stroke-07b-mid-right-flick'],
      tipWidth: 10,
      bodyWidth: 18,
      envelopeWidth: 45,
      start: 0.491,
      end: 0.512,
      easing: 'cubic-bezier(0.18, 0.65, 0.32, 1)',
    },
    // Deliberate pause (0.512 -> 0.542) before the two sweeping calligraphic wings
    {
      id: 'stroke-08-grand-pie',
      strokeIndex: 8,
      label: 'Grand sweeping left crescent (撇)',
      d: 'M 786 564 C 782 632 745 696 676 752 C 606 806 508 844 452 842 C 430 840 418 828 415 812',
      regionD: CALLIGRAPHY_STROKE_CONTOURS['stroke-08-grand-pie'],
      tipWidth: 15,
      bodyWidth: 24,
      envelopeWidth: 53,
      start: 0.542,
      end: 0.652,
      easing: 'cubic-bezier(0.22, 0.05, 0.2, 1)',
    },
    {
      id: 'stroke-09-grand-na',
      strokeIndex: 9,
      label: 'Grand sweeping right wing (捺)',
      d: 'M 772 632 C 824 676 896 728 972 752 C 1034 768 1100 760 1164 756',
      regionD: CALLIGRAPHY_STROKE_CONTOURS['stroke-09-grand-na'],
      tipWidth: 16,
      bodyWidth: 32,
      envelopeWidth: 59,
      start: 0.648,
      end: 0.735,
      easing: 'cubic-bezier(0.22, 0.08, 0.25, 1)',
    },
    // Brief breath (0.735 -> 0.760) entering lower eye radical 目
    {
      id: 'stroke-10-mu-left-shu',
      strokeIndex: 10,
      label: 'Lower radical left vertical spine (目 竖)',
      d: 'M 720 726 C 714 820 704 915 700 1018',
      regionD: CALLIGRAPHY_STROKE_CONTOURS['stroke-10-mu-left-shu'],
      tipWidth: 16,
      bodyWidth: 28,
      envelopeWidth: 49,
      start: 0.76,
      end: 0.818,
      easing: 'cubic-bezier(0.25, 0.45, 0.35, 1)',
    },
    {
      id: 'stroke-11a-mu-arch-wall',
      strokeIndex: 11,
      label: 'Lower radical top arch and right spine (目 横折)',
      d: 'M 724 754 Q 796 710 868 716 C 854 795 840 905 844 1032 C 846 1058 840 1072 828 1064',
      regionD: CALLIGRAPHY_STROKE_CONTOURS['stroke-11a-mu-arch-wall'],
      tipWidth: 16,
      bodyWidth: 25,
      envelopeWidth: 51,
      start: 0.822,
      end: 0.892,
      easing: 'cubic-bezier(0.25, 0.12, 0.3, 1)',
    },
    {
      id: 'stroke-11b-mu-hook',
      strokeIndex: 11,
      label: 'Lower radical terminal hook (目 钩)',
      d: 'M 832 1064 L 796 1000',
      regionD: CALLIGRAPHY_STROKE_CONTOURS['stroke-11b-mu-hook'],
      tipWidth: 13,
      bodyWidth: 21,
      envelopeWidth: 39,
      start: 0.89,
      end: 0.905,
      easing: 'cubic-bezier(0.2, 0.6, 0.35, 1)',
    },
    {
      id: 'stroke-12a-mu-inner-1-drop',
      strokeIndex: 12,
      label: 'Lower radical upper inner hairline',
      d: 'M 754 754 Q 740 802 742 836',
      regionD: CALLIGRAPHY_STROKE_CONTOURS['stroke-12a-mu-inner-1-drop'],
      tipWidth: 10,
      bodyWidth: 14,
      envelopeWidth: 32,
      start: 0.908,
      end: 0.922,
      easing: 'cubic-bezier(0.25, 0.45, 0.35, 1)',
    },
    {
      id: 'stroke-12b-mu-inner-1-bar',
      strokeIndex: 12,
      label: 'Lower radical upper inner horizontal (目 内横一)',
      d: 'M 740 836 Q 778 838 824 826',
      regionD: CALLIGRAPHY_STROKE_CONTOURS['stroke-12b-mu-inner-1-bar'],
      tipWidth: 14,
      bodyWidth: 23,
      envelopeWidth: 38,
      start: 0.92,
      end: 0.938,
      easing: 'cubic-bezier(0.22, 0.55, 0.36, 1)',
    },
    {
      id: 'stroke-13a-mu-inner-2-diag1',
      strokeIndex: 13,
      label: 'Lower radical cursive upper hairline',
      d: 'M 816 830 L 736 908',
      regionD: CALLIGRAPHY_STROKE_CONTOURS['stroke-13a-mu-inner-2-diag1'],
      tipWidth: 10,
      bodyWidth: 16,
      envelopeWidth: 38,
      start: 0.936,
      end: 0.949,
      easing: 'cubic-bezier(0.25, 0.45, 0.35, 1)',
    },
    {
      id: 'stroke-13b-mu-inner-2-bar',
      strokeIndex: 13,
      label: 'Lower radical cursive middle press (目 内横二)',
      d: 'M 736 906 Q 782 908 822 898',
      regionD: CALLIGRAPHY_STROKE_CONTOURS['stroke-13b-mu-inner-2-bar'],
      tipWidth: 14,
      bodyWidth: 23,
      envelopeWidth: 41,
      start: 0.947,
      end: 0.959,
      easing: 'cubic-bezier(0.22, 0.5, 0.35, 1)',
    },
    {
      id: 'stroke-13c-mu-inner-2-diag2',
      strokeIndex: 13,
      label: 'Lower radical cursive lower hairline',
      d: 'M 820 898 L 724 990',
      regionD: CALLIGRAPHY_STROKE_CONTOURS['stroke-13c-mu-inner-2-diag2'],
      tipWidth: 10,
      bodyWidth: 16,
      envelopeWidth: 39,
      start: 0.957,
      end: 0.972,
      easing: 'cubic-bezier(0.2, 0.55, 0.35, 1)',
    },
    {
      id: 'stroke-14-mu-bottom',
      strokeIndex: 14,
      label: 'Lower radical base closing bar (目 底横)',
      d: 'M 698 1008 Q 762 1004 828 1010',
      regionD: CALLIGRAPHY_STROKE_CONTOURS['stroke-14-mu-bottom'],
      tipWidth: 10,
      bodyWidth: 17,
      envelopeWidth: 31,
      start: 0.972,
      end: 1.0,
      easing: 'cubic-bezier(0.2, 0.6, 0.3, 1)',
    },
  ] as CalligraphyStrokeSpec[],
} as const;

/**
 * Independent responsive composition controls.
 *
 * Layer ordering (`zIndex: 20`) places the calligraphy expressively above
 * section divider rules and hero canvas while remaining beneath the sticky
 * navigation bar (`z-40`) and modals (`z-50`). Pointer events are disabled.
 */
export const CALLIGRAPHY_LAYOUT_CONFIG: {
  zIndex: number;
  opacity: number;
  breakpoints: {
    mobile: CalligraphyBreakpointPlacement;
    tablet: CalligraphyBreakpointPlacement;
    desktop: CalligraphyBreakpointPlacement;
    wideDesktop: CalligraphyBreakpointPlacement;
  };
} = {
  zIndex: 20,
  opacity: 1,
  breakpoints: {
    // < 768px: Positioned cleanly along the right flank bridging the subtitle,
    // hero divider, and the negative space beside "Curated Works / 01 — Essays"
    mobile: {
      width: '176px',
      right: '14px',
      top: '272px',
      rotationDeg: -1.5,
    },
    // 768px..1023px: Oversized editorial mark on the open right half of the hero,
    // clearing the top coordinate metadata while crossing the hero bottom divider
    tablet: {
      width: '288px',
      right: '20px',
      top: '82px',
      rotationDeg: -1.5,
    },
    // 1024px..1279px: Monumental asymmetric intervention starting cleanly below the
    // top coordinate line and crossing the hero bottom divider into the open corridor
    desktop: {
      width: '324px',
      right: '11%',
      top: '76px',
      rotationDeg: -1.5,
    },
    // >= 1280px: Expressive oversized artist's mark crossing both the top register
    // rule (in the open gap left of coordinates) and the main hero divider below
    wideDesktop: {
      width: '395px',
      right: '42.99%',
      top: '25px',
      rotationDeg: -1.5,
    },
  },
};
