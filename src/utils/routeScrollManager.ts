import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppView } from '../types';

const SCROLL_STORAGE_KEY = 'rui-route-scroll-positions-v1';
const MAX_STORED_ENTRIES = 60;

const KNOWN_ROUTE_SECTIONS = new Set([
  'work',
  'laboratory',
  'collection',
  'study',
  'entry',
  'archive',
  'about',
  'admin',
]);

interface RuiHistoryState {
  ruiNavKey?: string;
  ruiNavIndex?: number;
  [key: string]: unknown;
}

export interface ParsedHashRoute {
  view: AppView;
  anchorId: string | null;
  /** True when the hash targets an element on the current page (e.g. #about-practice) rather than an SPA route */
  isBareAnchor: boolean;
}

type PendingScrollAction =
  | { type: 'top' }
  | { type: 'restore'; targetY: number }
  | { type: 'anchor'; anchorId: string }
  | { type: 'none' };

function createNavKey(): string {
  return `nav-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function isAdminView(view: AppView): boolean {
  return view.page === 'admin';
}

export function viewToHash(view: AppView): string {
  switch (view.page) {
    case 'home':
      return '#/';
    case 'work':
      return `#/entry/${view.slug}`;
    case 'laboratory':
      return view.filterThreadId ? `#/laboratory/${view.filterThreadId}` : '#/laboratory';
    case 'collection':
      return `#/collection/${view.slug}`;
    case 'study':
      return `#/study/${view.slug}`;
    case 'entry':
      return `#/entry/${view.slug}`;
    case 'archive':
      return view.initialThread ? `#/archive/${view.initialThread}` : '#/archive';
    case 'about':
      return '#/about';
    case 'admin':
      return view.subTab ? `#/admin/${view.subTab}` : '#/admin';
    default:
      return '#/';
  }
}

export function parseHashRoute(rawHash: string): ParsedHashRoute {
  if (!rawHash || rawHash === '#' || rawHash === '#/') {
    return { view: { page: 'home' }, anchorId: null, isBareAnchor: false };
  }

  // Strip leading '#'
  const withoutLeadingHash = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash;

  // Support optional secondary in-page anchor suffix like #/about#about-practice
  const secondaryHashIndex = withoutLeadingHash.indexOf('#');
  const routeSegmentRaw =
    secondaryHashIndex >= 0
      ? withoutLeadingHash.slice(0, secondaryHashIndex)
      : withoutLeadingHash;
  const explicitAnchor =
    secondaryHashIndex >= 0
      ? decodeURIComponent(withoutLeadingHash.slice(secondaryHashIndex + 1)) || null
      : null;

  // Detect bare in-page anchor links like #about-practice or #curated-works-section
  // (no leading '/' and first segment is not a known SPA route section)
  if (!routeSegmentRaw.startsWith('/')) {
    const firstPart = routeSegmentRaw.split('/')[0];
    if (firstPart && !KNOWN_ROUTE_SECTIONS.has(firstPart)) {
      return {
        view: { page: 'home' },
        anchorId: decodeURIComponent(routeSegmentRaw),
        isBareAnchor: true,
      };
    }
  }

  const clean = routeSegmentRaw.replace(/^\/+/, '');
  if (!clean) {
    return { view: { page: 'home' }, anchorId: explicitAnchor, isBareAnchor: false };
  }

  const parts = clean.split('/');
  const section = parts[0];
  const slug = parts[1];

  let view: AppView;
  switch (section) {
    case 'work':
      view = slug ? { page: 'entry', slug } : { page: 'home' };
      break;
    case 'laboratory':
      view = { page: 'laboratory', filterThreadId: slug };
      break;
    case 'collection':
      view = slug ? { page: 'collection', slug } : { page: 'laboratory' };
      break;
    case 'study':
      view = slug ? { page: 'study', slug } : { page: 'laboratory' };
      break;
    case 'entry':
      view = slug ? { page: 'entry', slug } : { page: 'laboratory' };
      break;
    case 'archive':
      view = { page: 'archive', initialThread: slug };
      break;
    case 'about':
      view = { page: 'about' };
      break;
    case 'admin':
      view = { page: 'admin', subTab: slug as AppView extends { page: 'admin'; subTab?: infer S } ? S : never };
      break;
    default:
      view = { page: 'home' };
      break;
  }

  return { view, anchorId: explicitAnchor, isBareAnchor: false };
}

export function readWindowScrollY(): number {
  if (typeof window === 'undefined') return 0;
  const y =
    window.scrollY ??
    window.pageYOffset ??
    document.documentElement?.scrollTop ??
    document.body?.scrollTop ??
    0;
  return Number.isFinite(y) ? Math.max(0, Math.round(y)) : 0;
}

/**
 * Performs an immediate, non-animated scroll across desktop/mobile Chromium
 * and desktop/mobile Safari (WebKit), overriding any smooth scroll-behavior.
 */
export function applyInstantScrollY(targetY: number): void {
  if (typeof window === 'undefined') return;
  const clampedY = Math.max(0, Math.round(targetY));
  const html = document.documentElement;
  const prevScrollBehavior = html ? html.style.scrollBehavior : '';

  if (html) {
    html.style.scrollBehavior = 'auto';
  }

  // Two-argument window.scrollTo is strictly instantaneous across all WebKit/Safari & Blink engines
  window.scrollTo(0, clampedY);

  if (html && html.scrollTop !== clampedY) {
    html.scrollTop = clampedY;
  }
  if (document.body && document.body.scrollTop !== clampedY) {
    document.body.scrollTop = clampedY;
  }

  if (html) {
    html.style.scrollBehavior = prevScrollBehavior;
  }
}

function scrollToAnchorElement(anchorId: string, instant: boolean): boolean {
  if (typeof document === 'undefined' || !anchorId) return false;
  const target = document.getElementById(anchorId);
  if (!target) return false;
  target.scrollIntoView({ behavior: instant ? 'auto' : 'smooth', block: 'start' });
  return true;
}

function loadScrollPositionMap(): Map<string, number> {
  const map = new Map<string, number>();
  if (typeof window === 'undefined') return map;
  try {
    const raw = window.sessionStorage.getItem(SCROLL_STORAGE_KEY);
    if (!raw) return map;
    const parsed = JSON.parse(raw) as Array<[string, number]>;
    if (!Array.isArray(parsed)) return map;
    for (const entry of parsed) {
      if (
        Array.isArray(entry) &&
        typeof entry[0] === 'string' &&
        typeof entry[1] === 'number' &&
        Number.isFinite(entry[1])
      ) {
        map.set(entry[0], Math.max(0, Math.round(entry[1])));
      }
    }
  } catch {
    // sessionStorage unavailable (e.g., restricted privacy mode)
  }
  return map;
}

function persistScrollPositionMap(map: Map<string, number>): void {
  if (typeof window === 'undefined') return;
  try {
    const entries = Array.from(map.entries()).slice(-MAX_STORED_ENTRIES);
    window.sessionStorage.setItem(SCROLL_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // ignore storage quota / privacy errors
  }
}

function buildHashUrl(hash: string): string {
  return `${window.location.pathname}${window.location.search}${hash}`;
}

/**
 * Centralized hash-based SPA router + history-entry scroll restoration manager.
 *
 * Guarantees:
 * - Forward navigation to a new public page/article resets scroll instantaneously
 *   to y = 0 synchronously in useLayoutEffect (before browser paint), with an
 *   iOS Safari momentum-scroll guard that never fights intentional user input.
 * - Browser Back/Forward restores the previous history entry's recorded scrollY.
 * - Ordinary rerenders, async archive hydration, and image loading never reset scroll.
 * - Intentional in-page anchor links and Admin Dashboard editing/scrolling remain untouched.
 */
export function useHashRouterWithScrollRestoration() {
  const initialParsed = useRef<ParsedHashRoute | null>(null);
  if (initialParsed.current === null) {
    initialParsed.current =
      typeof window !== 'undefined'
        ? parseHashRoute(window.location.hash)
        : { view: { page: 'home' }, anchorId: null, isBareAnchor: false };
  }

  const [currentView, setCurrentView] = useState<AppView>(() => initialParsed.current!.view);
  const [navigationSeq, setNavigationSeq] = useState<number>(0);

  const currentViewRef = useRef<AppView>(currentView);
  currentViewRef.current = currentView;

  const scrollByNavKeyRef = useRef<Map<string, number> | null>(null);
  if (scrollByNavKeyRef.current === null) {
    scrollByNavKeyRef.current = loadScrollPositionMap();
  }

  const scrollByHashFallbackRef = useRef<Map<string, number>>(new Map());
  const activeNavKeyRef = useRef<string>('');
  const activeNavIndexRef = useRef<number>(0);
  const lastHandledHashRef = useRef<string>(
    typeof window !== 'undefined' ? window.location.hash || '#/' : '#/'
  );
  const pendingScrollActionRef = useRef<PendingScrollAction | null>(
    initialParsed.current!.anchorId
      ? { type: 'anchor', anchorId: initialParsed.current!.anchorId }
      : null
  );
  const isApplyingScrollRef = useRef<boolean>(false);

  const recordScrollPosition = useCallback((navKey: string, routeHash: string, y: number) => {
    const safeY = Math.max(0, Math.round(y));
    if (navKey && scrollByNavKeyRef.current) {
      // Refresh key order in Map so LRU cap keeps active history entries
      scrollByNavKeyRef.current.delete(navKey);
      scrollByNavKeyRef.current.set(navKey, safeY);
      if (scrollByNavKeyRef.current.size > MAX_STORED_ENTRIES) {
        const oldestKey = scrollByNavKeyRef.current.keys().next().value;
        if (oldestKey !== undefined) {
          scrollByNavKeyRef.current.delete(oldestKey);
        }
      }
      persistScrollPositionMap(scrollByNavKeyRef.current);
    }
    if (routeHash) {
      scrollByHashFallbackRef.current.set(routeHash, safeY);
    }
  }, []);

  // Configure manual history scroll restoration and initialize history.state key
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const prevRestoration =
      'scrollRestoration' in window.history ? window.history.scrollRestoration : undefined;
    if ('scrollRestoration' in window.history) {
      window.history.scrollRestoration = 'manual';
    }

    const existingState = (window.history.state || {}) as RuiHistoryState;
    const navKey =
      typeof existingState.ruiNavKey === 'string' && existingState.ruiNavKey
        ? existingState.ruiNavKey
        : createNavKey();
    const navIndex =
      typeof existingState.ruiNavIndex === 'number' && Number.isFinite(existingState.ruiNavIndex)
        ? existingState.ruiNavIndex
        : 0;

    activeNavKeyRef.current = navKey;
    activeNavIndexRef.current = navIndex;
    lastHandledHashRef.current = window.location.hash || '#/';

    if (existingState.ruiNavKey !== navKey || existingState.ruiNavIndex !== navIndex) {
      try {
        window.history.replaceState(
          { ...existingState, ruiNavKey: navKey, ruiNavIndex: navIndex },
          '',
          window.location.href
        );
      } catch {
        // ignore history.replaceState restriction in opaque origins
      }
    }

    // Handle initial explicit anchor in URL once if present (e.g. #/about#about-practice)
    if (pendingScrollActionRef.current?.type === 'anchor') {
      const anchorId = pendingScrollActionRef.current.anchorId;
      pendingScrollActionRef.current = null;
      window.requestAnimationFrame(() => {
        scrollToAnchorElement(anchorId, true);
      });
    }

    // Passively record latest scroll position for active history entry so browser Back always knows where we were.
    // Update the in-memory Map synchronously on scroll and throttle sessionStorage serialization via rAF.
    let persistRafId: number | null = null;
    const handleScroll = () => {
      if (isApplyingScrollRef.current) return;
      const y = readWindowScrollY();
      const navKey = activeNavKeyRef.current;
      const hash = viewToHash(currentViewRef.current);
      if (navKey && scrollByNavKeyRef.current) {
        scrollByNavKeyRef.current.set(navKey, y);
      }
      if (hash) {
        scrollByHashFallbackRef.current.set(hash, y);
      }
      if (persistRafId === null) {
        persistRafId = window.requestAnimationFrame(() => {
          persistRafId = null;
          if (scrollByNavKeyRef.current) {
            persistScrollPositionMap(scrollByNavKeyRef.current);
          }
        });
      }
    };

    const handleHistoryTraversal = (source: 'popstate' | 'hashchange', eventState?: RuiHistoryState | null) => {
      const rawHash = window.location.hash || '#/';

      // Deduplicate hashchange firing right after popstate for the same history transition
      if (source === 'hashchange' && rawHash === lastHandledHashRef.current) {
        return;
      }

      const parsed = parseHashRoute(rawHash);

      // Preserve intentional in-page anchor navigation (e.g. #about-practice)
      if (parsed.isBareAnchor && parsed.anchorId) {
        if (scrollToAnchorElement(parsed.anchorId, false)) {
          lastHandledHashRef.current = rawHash;
          return;
        }
      }

      const prevView = currentViewRef.current;
      const prevHash = viewToHash(prevView);

      // Save outgoing position on hashchange (for popstate, passive scroll listener already recorded it,
      // and the browser may already have shifted/clamped scrollY, so avoid overwriting with 0 during popstate)
      if (source === 'hashchange' && !isApplyingScrollRef.current) {
        recordScrollPosition(activeNavKeyRef.current, prevHash, readWindowScrollY());
      }

      const state = (eventState ?? window.history.state ?? {}) as RuiHistoryState;
      let targetNavKey = typeof state.ruiNavKey === 'string' && state.ruiNavKey ? state.ruiNavKey : '';
      let targetNavIndex =
        typeof state.ruiNavIndex === 'number' && Number.isFinite(state.ruiNavIndex)
          ? state.ruiNavIndex
          : activeNavIndexRef.current;

      if (!targetNavKey) {
        targetNavKey = createNavKey();
        targetNavIndex = activeNavIndexRef.current + 1;
        try {
          window.history.replaceState(
            { ...state, ruiNavKey: targetNavKey, ruiNavIndex: targetNavIndex },
            '',
            window.location.href
          );
        } catch {
          // ignore
        }
      }

      const targetView = parsed.view;
      const targetHash = viewToHash(targetView);

      // Never interfere with internal Admin Dashboard tab/edit scroll behavior
      if (isAdminView(prevView) && isAdminView(targetView)) {
        activeNavKeyRef.current = targetNavKey;
        activeNavIndexRef.current = targetNavIndex;
        lastHandledHashRef.current = rawHash;
        pendingScrollActionRef.current = { type: 'none' };
        setCurrentView(targetView);
        return;
      }

      // Determine scroll action:
      // - popstate with recorded scroll position -> restore exact saved scroll position
      // - explicit anchor in route hash -> scroll to anchor
      // - otherwise -> instant reset to top
      let action: PendingScrollAction;
      if (source === 'popstate') {
        const savedByKey = scrollByNavKeyRef.current?.get(targetNavKey);
        const savedByHash = scrollByHashFallbackRef.current.get(targetHash);
        const restoredY = savedByKey ?? savedByHash;

        if (restoredY !== undefined) {
          action = { type: 'restore', targetY: restoredY };
        } else if (parsed.anchorId) {
          action = { type: 'anchor', anchorId: parsed.anchorId };
        } else {
          action = { type: 'top' };
        }
      } else if (parsed.anchorId) {
        action = { type: 'anchor', anchorId: parsed.anchorId };
      } else {
        action = { type: 'top' };
      }

      activeNavKeyRef.current = targetNavKey;
      activeNavIndexRef.current = targetNavIndex;
      lastHandledHashRef.current = rawHash;
      pendingScrollActionRef.current = action;
      isApplyingScrollRef.current = true;

      setCurrentView(targetView);
      setNavigationSeq((seq) => seq + 1);
    };

    const onPopState = (event: PopStateEvent) => {
      handleHistoryTraversal('popstate', (event.state ?? null) as RuiHistoryState | null);
    };

    const onHashChange = () => {
      handleHistoryTraversal('hashchange', (window.history.state ?? null) as RuiHistoryState | null);
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('popstate', onPopState);
    window.addEventListener('hashchange', onHashChange);

    return () => {
      if (persistRafId !== null) {
        window.cancelAnimationFrame(persistRafId);
      }
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('hashchange', onHashChange);
      if (prevRestoration && 'scrollRestoration' in window.history) {
        window.history.scrollRestoration = prevRestoration;
      }
    };
  }, [recordScrollPosition]);

  // Execute route-level scroll reset or restoration synchronously BEFORE browser paint
  useLayoutEffect(() => {
    const action = pendingScrollActionRef.current;
    if (!action) return;
    pendingScrollActionRef.current = null;

    if (action.type === 'none') {
      isApplyingScrollRef.current = false;
      return;
    }

    let cancelled = false;
    let userInteracted = false;
    let raf1: number | null = null;
    let raf2: number | null = null;

    const markUserInteracted = () => {
      userInteracted = true;
    };

    const interactionEvents: Array<keyof WindowEventMap> = [
      'touchstart',
      'wheel',
      'pointerdown',
      'keydown',
    ];
    for (const evt of interactionEvents) {
      window.addEventListener(evt, markUserInteracted, { passive: true });
    }

    const cleanup = () => {
      cancelled = true;
      if (raf1 !== null) window.cancelAnimationFrame(raf1);
      if (raf2 !== null) window.cancelAnimationFrame(raf2);
      for (const evt of interactionEvents) {
        window.removeEventListener(evt, markUserInteracted);
      }
      isApplyingScrollRef.current = false;
    };

    if (action.type === 'anchor') {
      isApplyingScrollRef.current = true;
      if (!scrollToAnchorElement(action.anchorId, true)) {
        applyInstantScrollY(0);
      }
      raf1 = window.requestAnimationFrame(() => {
        if (!cancelled) cleanup();
      });
      return cleanup;
    }

    const targetY = action.type === 'top' ? 0 : action.targetY;
    isApplyingScrollRef.current = true;

    // 1. Synchronous pre-paint instant scroll application
    applyInstantScrollY(targetY);

    // 2. Two-frame post-commit verification strictly guarding against:
    //    - iOS Safari touch-momentum inertia nudging scrollY after DOM swap (for targetY = 0)
    //    - First-frame layout/Suspense settling on backward restoration (for targetY > 0)
    //    Never fights the user if they start touching/scrolling.
    raf1 = window.requestAnimationFrame(() => {
      if (cancelled) return;
      if (!userInteracted && Math.abs(readWindowScrollY() - targetY) > 1) {
        applyInstantScrollY(targetY);
      }
      raf2 = window.requestAnimationFrame(() => {
        if (cancelled) return;
        if (!userInteracted && Math.abs(readWindowScrollY() - targetY) > 1) {
          applyInstantScrollY(targetY);
        }
        cleanup();
      });
    });

    return cleanup;
  }, [navigationSeq]);

  const navigate = useCallback(
    (nextView: AppView) => {
      const prevView = currentViewRef.current;
      const prevHash = viewToHash(prevView);
      const nextHash = viewToHash(nextView);

      // Persist the outgoing route's exact scroll offset synchronously before switching views
      if (typeof window !== 'undefined' && !isApplyingScrollRef.current) {
        recordScrollPosition(activeNavKeyRef.current, prevHash, readWindowScrollY());
      }

      // Never interfere with internal Admin Dashboard editing or scrolling
      if (isAdminView(prevView) && isAdminView(nextView)) {
        if (nextHash !== prevHash && typeof window !== 'undefined') {
          const nextKey = createNavKey();
          const nextIndex = activeNavIndexRef.current + 1;
          try {
            window.history.pushState(
              { ruiNavKey: nextKey, ruiNavIndex: nextIndex },
              '',
              buildHashUrl(nextHash)
            );
          } catch {
            window.location.hash = nextHash;
          }
          activeNavKeyRef.current = nextKey;
          activeNavIndexRef.current = nextIndex;
          lastHandledHashRef.current = nextHash;
          pendingScrollActionRef.current = { type: 'none' };
          setCurrentView(nextView);
        }
        return;
      }

      // Clicking a navigation link for the already-active public route:
      // avoid pushing duplicate history entries and snap cleanly to top
      if (nextHash === prevHash) {
        if (typeof window !== 'undefined') {
          applyInstantScrollY(0);
          recordScrollPosition(activeNavKeyRef.current, nextHash, 0);
        }
        return;
      }

      // Forward navigation to a new route
      const nextKey = createNavKey();
      const nextIndex = activeNavIndexRef.current + 1;

      if (typeof window !== 'undefined') {
        try {
          window.history.pushState(
            { ruiNavKey: nextKey, ruiNavIndex: nextIndex },
            '',
            buildHashUrl(nextHash)
          );
        } catch {
          window.location.hash = nextHash;
        }
      }

      activeNavKeyRef.current = nextKey;
      activeNavIndexRef.current = nextIndex;
      lastHandledHashRef.current = nextHash;
      pendingScrollActionRef.current = { type: 'top' };
      isApplyingScrollRef.current = true;

      setCurrentView(nextView);
      setNavigationSeq((seq) => seq + 1);
    },
    [recordScrollPosition]
  );

  return { currentView, navigate };
}
