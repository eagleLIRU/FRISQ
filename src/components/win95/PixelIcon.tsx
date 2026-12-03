import type { SVGProps } from 'react';

/**
 * Pixel icons drawn on a 16x16 grid in the Windows 95 sixteen-colour palette.
 * "x" pixels use the surrounding text colour, so arrows, ticks and crosses follow the text they sit next to.
 */
const PALETTE: Record<string, string> = {
  k: '#000000', // black
  m: '#800000', // maroon
  g: '#008000', // green
  o: '#808000', // olive ("dark yellow")
  n: '#000080', // navy
  p: '#800080', // purple
  t: '#008080', // teal
  s: '#c0c0c0', // silver
  d: '#808080', // dark grey
  r: '#ff0000', // red
  l: '#00ff00', // lime
  y: '#ffff00', // yellow
  u: '#0000ff', // blue
  f: '#ff00ff', // fuchsia
  a: '#00ffff', // aqua
  w: '#ffffff', // white
  x: 'currentColor',
};

type Grid = string[];
const SIZE = 16;
const blank = (): string[][] => Array.from({ length: SIZE }, () => Array<string>(SIZE).fill('.'));
const pad = (rows: string[]): Grid => [...rows, ...Array<string>(SIZE - rows.length).fill('.'.repeat(SIZE))].map((r) => r.padEnd(SIZE, '.'));

/** Overlay `top` on `base`: every non-dot pixel of `top` replaces the pixel below it. */
const overlay = (base: Grid, top: Grid, recolour?: string): Grid =>
  base.map((row, y) => [...row].map((c, x) => ((top[y]?.[x] ?? '.') !== '.' ? (recolour ?? (top[y] as string)[x]) : c)).join(''));

const rotate = (g: Grid): Grid => g.map((_, y) => [...g[y] as string].map((__, x) => (g[SIZE - 1 - x] as string)[y]).join(''));

function shape(inside: (x: number, y: number) => boolean, fill: string, edge = 'k'): Grid {
  const m = blank();
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) if (inside(x, y)) (m[y] as string[])[x] = fill;
  const out = m.map((r) => [...r]);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if ((m[y] as string[])[x] === '.') continue;
      const open = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => (m[y + (dy as number)]?.[x + (dx as number)] ?? '.') === '.');
      if (open) (out[y] as string[])[x] = edge;
    }
  }
  return out.map((r) => r.join(''));
}
const discAt = (x: number, y: number): boolean => (x - 7.5) ** 2 + (y - 7.5) ** 2 <= 6.3 ** 2;
const disc = (fill: string): Grid => shape(discAt, fill);
const octagon = (fill: string): Grid => shape((x, y) => x >= 2 && x <= 13 && y >= 2 && y <= 13 && x + y >= 6 && x + y <= 22 && x - y <= 8 && y - x <= 8, fill);
const triangle = (fill: string): Grid => shape((x, y) => y >= 1 && y <= 14 && Math.abs(x - 7.5) <= 0.5 + (y - 1) * 0.54, fill);

const TICK: Grid = pad(['', '', '', '', '', '...........w....', '..........ww....', '...w.....ww.....', '...ww...ww......', '....ww.ww.......', '.....www........', '......w.........']);
const CROSS: Grid = pad(['', '', '', '', '', '....w......w....', '.....w....w.....', '......w..w......', '.......ww.......', '.......ww.......', '......w..w......', '.....w....w.....', '....w......w....']);
const BANG: Grid = pad(['', '', '', '', '.......ww.......', '.......ww.......', '.......ww.......', '.......ww.......', '.......ww.......', '................', '.......ww.......', '.......ww.......']);
const LETTER_I: Grid = pad(['', '', '', '', '.......ww.......', '.......ww.......', '................', '.......ww.......', '.......ww.......', '.......ww.......', '.......ww.......', '.......ww.......']);

const ARROW_RIGHT: Grid = pad(['', '', '', '', '.........x......', '.........xx.....', '.........xxx....', '..xxxxxxxxxxx...', '..xxxxxxxxxxxx..', '..xxxxxxxxxxx...', '.........xxx....', '.........xx.....', '.........x......']);
const CHEV_RIGHT: Grid = pad(['', '', '', '', '......xx........', '.......xx.......', '........xx......', '.........xx.....', '........xx......', '.......xx.......', '......xx........']);

const GRIDS: Record<string, Grid> = {
  arrowRight: ARROW_RIGHT,
  arrowDown: rotate(ARROW_RIGHT),
  arrowLeft: rotate(rotate(ARROW_RIGHT)),
  arrowUp: rotate(rotate(rotate(ARROW_RIGHT))),
  chevRight: CHEV_RIGHT,
  chevDown: rotate(CHEV_RIGHT),
  /** The FRISQ mark: a navy tile, a white magnifier lens with a cyan scan line across it, and a yellow handle. */
  frisk: [
    'uuuuuuuuuuuuuuuk',
    'unnnnnnnnnnnnnnk',
    'unnnnwwwwwnnnnnk',
    'unnnwwnnnwwnnnnk',
    'unnwwnnnnnwwnnnk',
    'unnwnnnnnnnwnnnk',
    'unnwaaaaaaawnnnk',
    'unnwnnnnnnnwnnnk',
    'unnwwnnnnnwwnnnk',
    'unnnwwnnnwwnnnnk',
    'unnnnwwwwwynnnnk',
    'unnnnnnnnnnyynnk',
    'unnnnnnnnnnnyynk',
    'unnnnnnnnnnnnyyk',
    'unnnnnnnnnnnnnnk',
    'kkkkkkkkkkkkkkkk',
  ],
  check: pad(['', '', '', '', '', '', '............xx..', '...........xx...', '..........xx....', '.x.......xx.....', '.xx.....xx......', '..xx...xx.......', '...xx.xx........', '....xxx.........', '.....x..........']),
  x: pad(['', '', '', '', '...xx......xx...', '....xx....xx....', '.....xx..xx.....', '......xxxx......', '.......xx.......', '......xxxx......', '.....xx..xx.....', '....xx....xx....', '...xx......xx...']),
  minus: pad(['', '', '', '', '', '', '', '...xxxxxxxxxx...', '...xxxxxxxxxx...']),
  equal: pad(['', '', '', '', '', '...xxxxxxxxxx...', '...xxxxxxxxxx...', '', '', '...xxxxxxxxxx...', '...xxxxxxxxxx...']),
  play: pad(['', '', '', '....x...........', '....xx..........', '....xxx.........', '....xxxx........', '....xxxxx.......', '....xxxxxx......', '....xxxxx.......', '....xxxx........', '....xxx.........', '....xx..........', '....x...........']),
  pause: pad(['', '', '', '....xxx..xxx....', '....xxx..xxx....', '....xxx..xxx....', '....xxx..xxx....', '....xxx..xxx....', '....xxx..xxx....', '....xxx..xxx....', '....xxx..xxx....', '....xxx..xxx....', '....xxx..xxx....']),
  ok: overlay(disc('g'), TICK),
  err: overlay(disc('r'), CROSS),
  info: overlay(disc('u'), LETTER_I),
  alert: overlay(disc('y'), BANG, 'k'),
  stop: overlay(octagon('r'), BANG),
  warn: overlay(triangle('y'), pad(['', '', '', '', '', '', '.......kk.......', '.......kk.......', '.......kk.......', '.......kk.......', '', '.......kk.......'])),
  ban: shape(discAt, 'w', 'r').map((row, y) => [...row].map((c, x) => (c !== '.' && Math.abs(x - y) <= 1 ? 'r' : c)).join('')),
  dashed: shape(discAt, 'w', 'd').map((row, y) => [...row].map((c, x) => (c === 'd' && (x + y) % 2 === 0 ? 'd' : '.')).join('')),
  hourglass: pad(['', '..kkkkkkkkkkkk..', '...kyyyyyyyyk...', '....kyyyyyyk....', '.....kyyyyk.....', '......kyyk......', '.......kk.......', '.......kk.......', '......kwwk......', '.....kwwwwk.....', '....kwwwwwwk....', '...kwwwyywwwk...', '..kwwyyyyyywwk..', '..kkkkkkkkkkkk..']),
  clock: overlay(disc('w'), pad(['', '', '', '', '', '.......kk.......', '.......kk.......', '.......kk.......', '.......kkkkk....', '.......kk.......'])),
  eye: pad(['', '', '', '', '.....kkkkkk.....', '...kkwwwwwwkk...', '..kwwwkkkkwwwk..', '.kwwwkkuukkwwwk.', '.kwwwkkuukkwwwk.', '..kwwwkkkkwwwk..', '...kkwwwwwwkk...', '.....kkkkkk.....']),
  copy: pad(['', '..kkkkkkk.......', '..kwwwwwk.......', '..kwkkkwk.......', '..kwwwwwkkkkkkk.', '..kwkkkwkwwwwwk.', '..kwwwwwkwkkkwk.', '..kkkkkkkwwwwwk.', '......kwkkkwwwk.', '......kwwwwwwwk.', '......kkkkkkkkk.']),
  download: pad(['', '', '.......xx.......', '.......xx.......', '.......xx.......', '.......xx.......', '...xx..xx..xx...', '....xxxxxxxx....', '.....xxxxxx.....', '......xxxx......', '.......xx.......', '', '..xxxxxxxxxxxx..', '..xxxxxxxxxxxx..']),
  downToLine: pad(['', '', '.......xx.......', '.......xx.......', '.......xx.......', '.......xx.......', '...xx..xx..xx...', '....xxxxxxxx....', '.....xxxxxx.....', '......xxxx......', '.......xx.......', '', '..xxxxxxxxxxxx..']),
  filter: pad(['', '', '..kkkkkkkkkkkk..', '..kuuuuuuuuuuk..', '...kuuuuuuuuk...', '....kuuuuuuk....', '.....kuuuuk.....', '......kuuk......', '......kuuk......', '......kuuk......', '......kuuk......', '.......kk.......']),
  speech: pad(['', '', '.kkkkkkkkkkkkkk.', '.kwwwwwwwwwwwwk.', '.kwkkkkkkkkkkwk.', '.kwwwwwwwwwwwwk.', '.kwkkkkkkkkwwwk.', '.kwwwwwwwwwwwwk.', '.kkkkkkwwkkkkkk.', '.....kwwk.......', '......kk........']),
  pointer: pad(['', '.k..............', '.kk.............', '.kwk............', '.kwwk...........', '.kwwwk..........', '.kwwwwk.........', '.kwwwwwk........', '.kwwwwwwk.......', '.kwwwwwwwk......', '.kwwwwwkkkk.....', '.kwwkwwk........', '.kwk.kwwk.......', '.kk..kwwk.......', '.k....kwwk......', '......kkk.......']),
  refresh: pad(['', '', '....xxxxxxxx....', '...xxxxxxxxxx...', '..xx........xx..', '..xx......xxxxxx', '..xx.......xxxx.', '..xx........xx..', '..xx............', '..xx........xx..', '...xx......xx...', '....xxxxxxxx....']),
  key: pad(['', '', '...kkkk.........', '..kyyyyk........', '.kyykkyyk.......', '.kyk..kyk.......', '.kyk..kyk.......', '.kyykkyykkkkkkk.', '..kyyyyyyyyyyyk.', '...kkkk.kkk.kyk.', '.........kk.kyk.', '..............kk']),
  lock: pad(['', '', '.....kkkkkk.....', '....kddddddk....', '....kd....dk....', '....kd....dk....', '...kkkkkkkkkk...', '...kyyyyyyyyk...', '...kyyyyyyyyk...', '...kyyyykyyyk...', '...kyyyykyyyk...', '...kyyyyyyyyk...', '...kkkkkkkkkk...']),
  eyeOff: pad(['', '', '', '', '.....kkkkkk..r..', '...kkwwwwwwkkr..', '..kwwwkkkkwwrk..', '.kwwwkkuukrkwwk.', '.kwwwkkuurkkwwk.', '..kwwwkkrkwwwk..', '...kkwwrwwwkk...', '.....kkrkkk.....', '.......r........']),
  star: pad(['', '.......yy.......', '.......yy.......', '......yyyy......', '.yyyyyyyyyyyyyy.', '..yyyyyyyyyyyy..', '....yyyyyyyy....', '.....yyyyyy.....', '....yyyyyyyy....', '...yyyy..yyyy...', '...yy......yy...']),
  wand: pad(['', '.......y...y....', '......yyy..y....', '.....yyyyy......', '......yyy.....y.', '.......y.....yyy', '.......kk.....y.', '......kk........', '.....kk.........', '....kk..........', '...kk...........', '..kk............']),
  bolt: pad(['', '.......yyyy.....', '......yyyy......', '.....yyyy.......', '....yyyyyyy.....', '......yyyy......', '.....yyyy.......', '....yyy.........', '...yy...........', '...y............']),
  compass: overlay(disc('w'), pad(['', '', '', '', '.........rr.....', '........rrr.....', '.......rrrr.....', '......kkkk......', '.....uuu........', '....uuu.........', '...uu...........'])),
  compare: pad(['', '', '', '..xxxxxxxxx.....', '..xxxxxxxxxx....', '...........xx...', '..........xx....', '', '....xx..........', '...xx...........', '.xxxxxxxxxx.....', '.xxxxxxxxx......']),
  book: pad(['', '', '..kkkkkkkkkkkk..', '.kuuuuukwwwwwwk.', '.kuwwwukwkkkkwk.', '.kuuuuukwwwwwwk.', '.kuwwwukwkkkkwk.', '.kuuuuukwwwwwwk.', '.kuwwwukwkkkkwk.', '.kuuuuukwwwwwwk.', '..kkkkkkkkkkkk..']),
  fileSearch: pad(['', '..kkkkkkkk......', '..kwwwwwwkk.....', '..kwkkkkwwkk....', '..kwwwwwwwwk....', '..kwkkkkkkkk....', '..kwwwkkkkaak...', '..kwwwkaaaaaak..', '..kwwwkaaaaaak..', '..kwwwwkaaaakk..', '..kwwwwwkkkkkkk.', '..kkkkkkkk....kk']),
  window: pad(['', '.kkkkkkkkkkkkkk.', '.knnnnnnnnnnnnk.', '.kwwwwwwwwwwwwk.', '.kwsssssswwwwwk.', '.kwsssssswwwwwk.', '.kwsssssswkkkkk.', '.kwwwwwwwwkwwwk.', '.kwwwwwwwwkwwwk.', '.kwwwwwwwwkkkkk.', '.kkkkkkkkkkkkkk.']),
  terminal: pad(['', '.kkkkkkkkkkkkkk.', '.knnnnnnnnnnnnk.', '.kkkkkkkkkkkkkk.', '.kkslkkkkkkkkkk.', '.kkkslkkkkkkkkk.', '.kkslkkkkkkkkkk.', '.kkkkkkslllkkkk.', '.kkkkkkkkkkkkkk.', '.kkkkkkkkkkkkkk.', '.kkkkkkkkkkkkkk.']),
  history: overlay(disc('w'), pad(['', '', '', '', '', '.......kk.......', '.......kk.......', '.......kk.......', '.......kkkkk....', '.......kk.......'])),
};

/** Objects drawn as filled rectangles [x, y, w, h, colour]. */
const RECTS: Record<string, ReadonlyArray<readonly [number, number, number, number, string]>> = {
  computer: [[1, 1, 14, 11, 's'], [1, 1, 14, 1, 'w'], [1, 1, 1, 11, 'w'], [14, 1, 1, 11, 'd'], [1, 11, 14, 1, 'd'], [3, 3, 10, 7, 'k'], [4, 4, 8, 5, 'n'], [4, 7, 2, 1, 'a'], [6, 5, 1, 3, 'a'], [7, 7, 1, 1, 'a'], [8, 6, 1, 2, 'a'], [9, 6, 3, 1, 'a'], [5, 12, 6, 2, 's'], [3, 14, 10, 1, 'd']],
  folder: [[1, 3, 6, 2, 'o'], [1, 5, 14, 9, 'o'], [2, 6, 12, 7, 'y'], [2, 6, 12, 1, 'w']],
  folderOpen: [[1, 3, 6, 2, 'o'], [1, 5, 11, 8, 'o'], [2, 6, 9, 6, 's'], [3, 8, 12, 6, 'o'], [4, 9, 10, 4, 'y']],
  update: [[1, 3, 6, 2, 'o'], [1, 5, 14, 9, 'o'], [2, 6, 12, 7, 'y'], [7, 7, 3, 3, 'g'], [5, 10, 7, 1, 'g'], [6, 11, 5, 1, 'g'], [7, 12, 3, 1, 'g']],
  globe: [[4, 2, 8, 12, 'u'], [2, 4, 12, 8, 'u'], [3, 3, 10, 10, 'u'], [5, 4, 3, 3, 'g'], [8, 8, 3, 3, 'g'], [4, 9, 2, 2, 'g'], [3, 3, 10, 1, 'a'], [2, 4, 1, 8, 'k'], [13, 4, 1, 8, 'k']],
  trash: [[6, 1, 4, 1, 'd'], [3, 2, 10, 2, 'd'], [4, 4, 8, 10, 's'], [4, 4, 1, 10, 'w'], [11, 4, 1, 10, 'd'], [4, 13, 8, 1, 'd'], [6, 6, 4, 1, 'g'], [6, 6, 1, 4, 'g'], [9, 6, 1, 3, 'g'], [7, 9, 3, 1, 'g']],
  doc: [[3, 1, 10, 14, 'w'], [3, 1, 10, 1, 'k'], [3, 14, 10, 1, 'k'], [3, 1, 1, 14, 'k'], [12, 1, 1, 14, 'k'], [9, 1, 3, 3, 's'], [5, 5, 6, 1, 'u'], [5, 7, 6, 1, 'u'], [5, 9, 6, 1, 'u'], [5, 11, 4, 1, 'u']],
  home: [[7, 1, 2, 1, 'm'], [5, 2, 6, 1, 'm'], [3, 3, 10, 1, 'm'], [2, 4, 12, 1, 'm'], [4, 5, 8, 8, 'y'], [4, 5, 1, 8, 'o'], [11, 5, 1, 8, 'o'], [4, 12, 8, 1, 'o'], [7, 8, 2, 5, 'n'], [5, 7, 2, 2, 'a']],
  search: [[3, 1, 7, 1, 'k'], [3, 9, 7, 1, 'k'], [2, 2, 1, 7, 'k'], [10, 2, 1, 7, 'k'], [3, 2, 7, 7, 'a'], [4, 3, 2, 1, 'w'], [10, 10, 2, 2, 'k'], [12, 12, 2, 2, 'k'], [13, 13, 2, 2, 'o']],
  gear: [[6, 1, 4, 14, 'd'], [1, 6, 14, 4, 'd'], [3, 3, 10, 10, 'd'], [3, 3, 10, 1, 's'], [3, 3, 1, 10, 's'], [6, 6, 4, 4, 'k'], [7, 7, 2, 2, 's']],
  robot: [[7, 1, 2, 3, 'd'], [6, 1, 4, 1, 'r'], [1, 6, 2, 4, 'd'], [13, 6, 2, 4, 'd'], [3, 4, 10, 8, 'u'], [3, 4, 10, 1, 'a'], [3, 11, 10, 1, 'n'], [5, 6, 2, 2, 'w'], [9, 6, 2, 2, 'w'], [6, 7, 1, 1, 'k'], [10, 7, 1, 1, 'k'], [5, 10, 6, 1, 'w'], [4, 12, 8, 3, 'd']],
  code: [[1, 2, 14, 12, 'k'], [1, 2, 14, 2, 'n'], [2, 5, 12, 8, 'k'], [4, 7, 1, 1, 'l'], [3, 8, 1, 1, 'l'], [4, 9, 1, 1, 'l'], [9, 6, 1, 2, 'l'], [8, 8, 1, 2, 'l'], [11, 7, 1, 1, 'l'], [12, 8, 1, 1, 'l'], [11, 9, 1, 1, 'l']],
  chart: [[1, 1, 1, 14, 'k'], [1, 14, 14, 1, 'k'], [3, 8, 3, 6, 'u'], [7, 5, 3, 9, 'r'], [11, 2, 3, 12, 'r']],
  wrench: [[10, 2, 4, 2, 'd'], [9, 4, 2, 3, 'd'], [13, 4, 1, 3, 'd'], [10, 7, 4, 1, 'd'], [8, 7, 2, 2, 'd'], [6, 9, 2, 2, 'd'], [4, 11, 2, 2, 'd'], [2, 12, 3, 3, 'd'], [3, 13, 1, 1, 's']],
  mail: [[1, 3, 14, 10, 'w'], [1, 3, 14, 1, 'k'], [1, 12, 14, 1, 'k'], [1, 3, 1, 10, 'k'], [14, 3, 1, 10, 'k'], [2, 4, 1, 1, 'k'], [3, 5, 1, 1, 'k'], [4, 6, 1, 1, 'k'], [5, 7, 2, 1, 'k'], [7, 8, 2, 1, 'k'], [9, 7, 2, 1, 'k'], [11, 6, 1, 1, 'k'], [12, 5, 1, 1, 'k'], [13, 4, 1, 1, 'k']],
  speaker: [[2, 6, 3, 4, 'k'], [5, 4, 2, 8, 'k'], [7, 3, 1, 10, 'k'], [10, 6, 1, 4, 'k'], [12, 4, 1, 8, 'k']],
  flag: [[2, 2, 5, 5, 'r'], [8, 2, 5, 5, 'g'], [2, 8, 5, 5, 'u'], [8, 8, 5, 5, 'y']],
};

function toRects(g: Grid): Array<readonly [number, number, number, number, string]> {
  const out: Array<[number, number, number, number, string]> = [];
  g.forEach((row, y) => {
    let x = 0;
    while (x < SIZE) {
      const c = row[x] as string;
      if (c === '.') {
        x++;
        continue;
      }
      let w = 1;
      while (x + w < SIZE && row[x + w] === c) w++;
      out.push([x, y, w, 1, c]);
      x += w;
    }
  });
  return out;
}

const SPRITES: Record<string, ReadonlyArray<readonly [number, number, number, number, string]>> = { ...RECTS, ...Object.fromEntries(Object.entries(GRIDS).map(([k, g]) => [k, toRects(g)])) };

export type IconName = keyof typeof SPRITES & string;
export const ICON_NAMES = Object.keys(SPRITES) as IconName[];

export interface PixelIconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  name: IconName;
  size?: number;
}

export function PixelIcon({ name, size = 16, className, ...rest }: PixelIconProps) {
  const rects = SPRITES[name] ?? [];
  const decorative = rest['aria-label'] === undefined && rest.role === undefined;
  return (
    <svg
      className={`w95-pixel ${className ?? ''}`}
      viewBox="0 0 16 16"
      width={size}
      height={size}
      shapeRendering="crispEdges"
      aria-hidden={decorative ? true : undefined}
      focusable="false"
      {...rest}
    >
      {rects.map(([x, y, w, h, c], i) => (
        <rect key={i} x={x} y={y} width={w} height={h} fill={PALETTE[c] ?? 'currentColor'} />
      ))}
    </svg>
  );
}
