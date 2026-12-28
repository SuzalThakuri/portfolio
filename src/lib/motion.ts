import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);
ScrollTrigger.config({ ignoreMobileResize: true });
// Lazy start states get lost when a ScrollTrigger refresh comes first, which left Answer finished before it began.
gsap.defaults({ lazy: false });

export { gsap, ScrollTrigger };
export interface MotionContext { reduced: boolean; mobile: boolean; root: HTMLElement }

/** Runs `setup` for the section, and reverts + reruns it when the breakpoint, orientation, shortness or motion preference changes. */
export function motion(selector: string, setup: (c: MotionContext) => void | (() => void)) {
  const root = document.querySelector<HTMLElement>(selector);
  if (!root) return;
  gsap.matchMedia().add(
    { any: 'all', landscape: '(orientation: landscape)', mobile: '(max-width: 767px)', short: '(min-width: 768px) and (max-height: 560px)', reduced: '(prefers-reduced-motion: reduce)' },
    (ctx) => setup({ root, mobile: !!ctx.conditions?.mobile, reduced: !!ctx.conditions?.reduced }),
    root,
  );
}

/** Calls back when the keyboard moves focus into `root`. Not when the browser hands focus back on returning to this window. */
export function onTabIn(root: HTMLElement, cb: (e: FocusEvent) => void) {
  let away: Element | null = null;
  const onBlur = () => void (away = document.activeElement);
  const onFocus = (e: FocusEvent) => {
    const back = e.target === away;
    away = null;
    if (!back && (e.target as Element).matches(':focus-visible')) cb(e);
  };
  addEventListener('blur', onBlur);
  root.addEventListener('focusin', onFocus);
  return () => { removeEventListener('blur', onBlur); root.removeEventListener('focusin', onFocus); };
}
