import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);
ScrollTrigger.config({ ignoreMobileResize: true });
// Lazy start states get lost when a ScrollTrigger refresh comes first, which left Answer finished before it began.
gsap.defaults({ lazy: false });

export { gsap, ScrollTrigger };
export interface MotionContext { reduced: boolean; mobile: boolean; root: HTMLElement }

/** Runs `setup` for the section, and reverts + reruns it when the breakpoint, orientation or motion preference changes. */
export function motion(selector: string, setup: (c: MotionContext) => void | (() => void)) {
  const root = document.querySelector<HTMLElement>(selector);
  if (!root) return;
  gsap.matchMedia().add(
    { any: 'all', landscape: '(orientation: landscape)', mobile: '(max-width: 767px)', reduced: '(prefers-reduced-motion: reduce)' },
    (ctx) => setup({ root, mobile: !!ctx.conditions?.mobile, reduced: !!ctx.conditions?.reduced }),
    root,
  );
}
