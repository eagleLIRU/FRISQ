# FRISQ design system: Windows 95

The whole app is drawn as a Windows 95 desktop. Behaviour, API calls and scanning are unchanged; only the look moved.

## Where things live

| What | File |
| --- | --- |
| Tokens (colours, fonts, type scale), base styles, form controls, scrollbars | `src/index.css` |
| Desktop, windows, title bars, menus, toolbar, taskbar, Blog | `src/styles/win95.css` |
| Tabs, progress bars, tags, dialogs, option buttons, MS-DOS prompt, tables | `src/styles/win95-app.css` |
| Pixel icons (16x16, sixteen-colour palette) | `src/components/win95/PixelIcon.tsx` |
| Drop-in icon names used across the app | `src/components/win95/icons.tsx` |
| Window, menu bar, taskbar, Start menu, clock | `src/components/win95/Chrome.tsx` |
| Typewriter heading, panel title bar | `src/components/win95/TypedHeading.tsx` |
| Typewriter timing, reduced-motion handling | `src/lib/useTypewriter.ts` |

## Rules

- **Tokens first.** Existing Tailwind classes (`bg-panel`, `text-dim`, `border-line`, `text-ok`) keep working because the token names now point at the Windows 95 palette. Prefer a token to a hex value.
- **No modern effects.** No radii (a global rule zeroes them), no gradients, no blur, no soft shadows. Title bars are solid navy.
- **Bevels, not borders.** Raised = white top/left, dark bottom/right. Sunken is the reverse. Use `.panel`, `.w95-raised`, `.w95-sunk`, `.w95-btn`.
- **Type.** UI text is *Pixelated MS Sans Serif* at its native 11px (2x/3x/4x for big headings). Monospace text uses Fixedsys, then Lucida Console, then Courier New. Page titles are monospace and type themselves out (`TypedHeading`).
- **Icons.** Use `PixelIcon` or the names exported from `components/win95/icons.tsx`. Pixels drawn with `x` take the current text colour.
- **Status colours** are dark enough for 4.5:1 on silver and white. Inside `.w95-dos` (the terminal) they switch to the bright 16-colour palette.
- **Motion.** Only the typewriter, the blinking cursor, the hourglass flip and the terminal line reveal. All stop for `prefers-reduced-motion`.

## Attribution

`src/assets/fonts/ms_sans_serif*.woff2` come from the MIT-licensed [98.css](https://github.com/jdan/98.css) project; its licence is stored next to them.
