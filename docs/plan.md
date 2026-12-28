# Portfolio: design and build plan (version 2, AI engineering)

Whose site: Sujal Thakuri, AI engineer in India, using it to apply for AI-first roles. The reader is a hiring manager or senior engineer with two minutes. They should leave knowing: he runs open-weight models on company hardware (vLLM, KV cache), specialises closed models through Databricks, builds RAG and agents.

Concept: **one question travels through an on-prem AI server.** Hero shows the closed server. In Ask, a question is typed, splits into tokens, and the tokens go in. In Inside the server lifts open and the tokens pass through four layers: agents, retrieval, serving, hardware. In Answer it closes and the answer streams out with its sources. Then the work, a playground, experience, contact.

## Honesty rules (binding)
- All copy comes from `src/lib/content.ts`. Do not invent facts, employers, clients, metrics, percentages or user counts about Sujal or his projects, in text, charts or labels.
- Anything with `example: true` shows `<Tag />` (src/components/Tag.astro) beside it.
- Illustrations are illustrations: no fake benchmark numbers. Anything simulated says so in plain words.
- Never show a railway or company logo, or imply an official site.

## Look
- Fog #e4e8e4 (light page), Cloud #f8faf7, Ink #0c2b24 (deep locomotive green, text and dark scenes), Slate #43564f, Enamel #1b5e4b (the server), Amber #ffb000 (tokens, light and attention: wherever amber appears, it is a token or live work), Red #b3261e (stop signals only). Tokens in `src/styles/global.css`; add no hues. Never amber text on a light background.
- Visual vocabulary: enamelled metal, signal lamps, track diagrams and interlocking panels from railway control rooms, applied to AI. Not: glowing brains, neural-net node clouds, robots, sparkles, purple gradients, matrix rain, chat-bubble clip art, terminal windows.
- One family, Archivo, with its width axis (`font-stretch` 62%-125%) as the expressive tool. Sentence case. Plain words; explain a term the first time.
- Avoid: eyebrow labels, all caps, middle-dot meta strings, arrows on links, monospace labels, 01/02/03 numbering, one highlighted word in a headline, identical rounded cards, soft grey shadows, gradient washes, glass blur panels, generic fade-and-slide-up entrances.
- Lots of empty space. One idea on screen at a time.

## Motion
- Slow, Apple-like, tied to scroll: scrubbed timelines and pinned or sticky scenes, not one-shot pop-ins. Prefer `position: sticky` in a tall wrapper over ScrollTrigger `pin`.
- Each section moves in a way that means something for its content.
- Animate transform, opacity, clip-path, `font-stretch` on short headlines only. Use `scrub: 0.6` or so.
- Default CSS state is the finished, readable state. JS sets the start states, so with no JS everything is visible.
- Reduced motion: no scrubbing, pinning or tall scroll wrappers; a composed static layout with all content.

## Contracts
- `lib/motion.ts`: always use `motion('#id', ({ root, mobile, reduced }) => {...})`; import gsap and ScrollTrigger from there only. It turns off GSAP's lazy rendering: without that, start states get lost on the full page. Test timelines on `/`, not only on a preview page. Return a cleanup for canvas loops and listeners.
- Pose `y` points DOWN, as in CSS (negative = higher on screen).
- `lib/stage-state.ts`: the 3D server is one fixed, transparent canvas behind `main` (z-index 0). Hero, Ask, Inside, Answer, Contact are `data-stage` sections with transparent backgrounds. Each tweens its OWN copy of a pose (fromTo, `immediateRender: false`, `onUpdate: sync`) and registers it with `drive()`; see Hero.astro for the pattern. Hero owns hero to ask. Ask owns ask to insideStart. Inside owns insideStart to insideOpen to insideEnd. Answer owns insideEnd to answer. Answer also carries the server off the top as its section leaves. Contact owns contactStart to contact. Scroll ranges must not overlap. `flow` (token position) and `load` are part of the pose. `focus` 0 to 3 lights a layer; -1 and 4 both mean none, so leaving the last layer never lights the others again. To put HTML on a point of the server use `project()`; the camera's `FOV` and mouse `LEAN` live beside it. Shadows are redrawn only when the pose changes. With reduced motion, `still()` makes the server scroll with its section.
- `data-tone="light|dark"` on a section sets the page tone while it is mid-viewport. Assistant, Railway, Agent, Lab, Experience cover the canvas with their own opaque background and `position: relative`.
- Keep section ids, `data-tone` and `data-stage` attributes. Styles go in the component's scoped `<style>`.
- Own canvases: cap devicePixelRatio at 2, draw only when on screen and when something changed.
- Heading order: h1 in Hero only, h2 per section, h3 inside. `Assistant`, `Railway`, `Agent` use h2 for the project name.
- Decorative canvas or svg is `aria-hidden`; anything interactive works by keyboard and touch, with targets of at least 44px.

## Two windows (branch `two-windows`)
The idea: open the site in a second window and it becomes a second machine in the cluster. Tokens fly across the real gap between the windows, aimed at the other window's true position on the screen. Drag the windows and everything follows. Close one and its work comes home. Letters typed in one window come out in the other. A visitor should wonder how it is possible.

How it works (all local, no backend, nothing leaves the browser):
- **One shared space.** Everything between machines lives in screen pixels. Each window draws only the part of that space it can see, so an object leaving one window's edge enters the other exactly where the eye expects it. A flight is a pure function of the shared clock and the two live positions: every window computes the same picture.
- **Exact window origin.** `screenX/Y` plus a guess for the browser's toolbar is off by several pixels; the first pointer event gives the truth (`e.screenX - e.clientX`). Start with the guess, correct with the pointer, re-correct when the window's size or zoom changes. Windows moving fire no event: compare `screenX/Y` each frame.
- **BroadcastChannel** carries positions (only when changed; the others use them as they come, so tracks meet even while a window is dragged) and flights (once each). Validate every message.
- **Web Locks** detect death: each machine holds a lock named after itself, the others wait for it, and get it the moment that window closes or crashes. No heartbeat timers, which browsers throttle in background tabs.
- Work is simulated and the page says so in plain words; the windows talking to each other is real.
- With storage blocked, locks exist but every request is refused: `able()` in `lib/cluster.ts` is the one test for whether a browser can do this. If not, or if the main pointer is touch, the section shows an illustration.
- The site keeps the handles of the windows it opens (no `noopener`): a click in the section brings back those it would have buried, and a blocked popup shows at once. They share one process, still at 60 frames a second with four.
- Trains are drawn behind the 3D server with their rails; letters and rescues fly in front of it. Text over the track sits on the page colour (`.words`). Reduced motion: no flights, only track, lamps and letters.
- Sections are sized in `svh`, so while the section is live it keeps its scroll progress through a resize (`hold()` in Cluster.astro). `onTabIn()` in `lib/motion.ts` tells tabbing in from focus coming back with the window.
- "Docked" means edge to edge, within 24px; overlapping windows keep the curved track.
- Only a machine on screen counts: join when the section is in view (on /machine once its server shows), leave when it is not or the tab is hidden. At most 4 machines.

Files: `lib/cluster.ts` membership, geometry, work, flights. `lib/wire.ts` draws flights and the track in this window. `sections/Cluster.astro` the section on the page and the "Add a machine" button. `pages/machine.astro` the bare second window. `components/Typing.astro` typed letters. `components/Tab.astro` tab icon and title. The hero links to the section where there is a mouse and a window at least 1100px wide.
`scripts/windows.mjs` opens real separate windows in one headless Chrome and photographs them composed as one desktop: use it for everything here. Never run headed browsers: they pop up on the owner's screen.
