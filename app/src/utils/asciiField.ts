/**
 * The ASCII glow field: a pool of accent-coloured glyphs that falls off from
 * just past the top-right corner of a page, shaped by value noise so its edge
 * reads as texture rather than a gradient.
 *
 * Clean-room implementation of the algorithm described in
 * `docs/plans/ui-rework/03-website.md` §7.5 (geometry from
 * `01-design-tokens.md` §5.3). Everything here is pure: the same seed and
 * column count always produce the same rows, so the field is generated once
 * per column count and a resize that keeps the count costs nothing.
 */

/** Darkest to brightest. Index 0 is a space, so the pool fades to nothing. */
const RAMP = " .:-=+*#%@";
/** A monospace cell's width over its height. Distances are measured in row
 * units, scaled by this, so the glow is round rather than a tall ellipse. */
const CELL_ASPECT = 0.43;
/** Glow centre in field units: just past the top-right corner. */
const ORIGIN_X = 1.02;
const ORIGIN_Y = -0.04;
/** Glow radius as a fraction of the column count. */
const REACH = 0.62;
const GLOW_POWER = 1.1;
/** Gain on the glyph index so the core reaches the dense end of the ramp. */
const LEVEL_GAIN = 1.35;
const NOISE_GRID_COLS = 14;

export const ASCII_ROWS = 40;
export const ASCII_MIN_COLS = 24;
export const ASCII_MAX_COLS = 104;
/** Share of the host's width the field may cover. */
export const ASCII_WIDTH_SHARE = 0.42;

/** 11px glyphs on a 1.4 line. */
export const ASCII_FONT_SIZE = 11;
export const ASCII_LINE_HEIGHT = 15.4;
/** A monospace advance at 11px, used until the real font can be measured. */
export const ASCII_FALLBACK_CELL_WIDTH = ASCII_FONT_SIZE * 0.6;

/** Strongest row alpha. Low on purpose: this sits behind body text. */
export const ASCII_BASE_ALPHA = 0.24;

/** The one-shot sweep on mount and on theme change. Rows slide in from the
 * right, top row first: each row travels for `SWEEP_ROW_MS`, and the start
 * times are spread over `SWEEP_STAGGER_MS`, so the whole field lands in
 * `SWEEP_TOTAL_MS`. */
export const SWEEP_ROW_MS = 234;
export const SWEEP_STAGGER_MS = 286;
export const SWEEP_TOTAL_MS = SWEEP_ROW_MS + SWEEP_STAGGER_MS;
export const SWEEP_TRAVEL_PX = 220;

/** A 32-bit mulberry-style generator: small, fast and deterministic. */
function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

/** How many columns fit the host: 42% of its width, within the field's
 * bounds. */
export function asciiColumnsFor(hostWidth: number, cellWidth: number): number {
  const fit = Math.floor((hostWidth * ASCII_WIDTH_SHARE) / cellWidth);
  return Math.min(ASCII_MAX_COLS, Math.max(ASCII_MIN_COLS, fit));
}

const rowsCache = new Map<string, readonly string[]>();

/**
 * The field's rows for one seed and column count, top row first, each
 * right-trimmed. Memoised: the inputs fully determine the output.
 */
export function buildAsciiRows(seed: number, cols: number): readonly string[] {
  const key = `${seed}:${cols}`;
  const cached = rowsCache.get(key);
  if (cached !== undefined) return cached;

  const rows = ASCII_ROWS;
  const random = createRandom(seed);

  // The lattice is drawn from the stream first, so the per-cell jitter below
  // continues the same sequence.
  const gridCols = NOISE_GRID_COLS;
  const gridRows = Math.max(2, Math.round((gridCols * rows) / (cols * CELL_ASPECT)));
  const lattice: number[][] = [];
  for (let gy = 0; gy < gridRows + 2; gy += 1) {
    const line: number[] = [];
    for (let gx = 0; gx < gridCols + 2; gx += 1) line.push(random());
    lattice.push(line);
  }
  const at = (gx: number, gy: number): number => lattice[gy]?.[gx] ?? 0;
  const noise = (x: number, y: number): number => {
    const fx = (x / cols) * gridCols;
    const fy = (y / rows) * gridRows;
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const tx = smoothstep(fx - ix);
    const ty = smoothstep(fy - iy);
    const top = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * tx;
    const bottom = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * tx;
    return top + (bottom - top) * ty;
  };

  const ox = ORIGIN_X * cols;
  const oy = ORIGIN_Y * rows;
  const radius = REACH * cols * CELL_ASPECT;

  const lines: string[] = [];
  for (let y = 0; y < rows; y += 1) {
    let line = "";
    for (let x = 0; x < cols; x += 1) {
      const distance = Math.hypot((x - ox) * CELL_ASPECT, y - oy) / radius;
      const glow = Math.max(0, 1 - distance) ** GLOW_POWER;
      const level = glow * (0.6 + 0.4 * noise(x, y)) + (random() - 0.5) * 0.06;
      const index = Math.min(RAMP.length - 1, Math.floor(level * RAMP.length * LEVEL_GAIN));
      line += index > 0 ? RAMP[index] : " ";
    }
    lines.push(line.replace(/\s+$/, ""));
  }

  rowsCache.set(key, lines);
  return lines;
}

/** A row's alpha: full strength down to the middle, then easing out to
 * nothing at the bottom row so the field never ends on a hard edge. */
export function asciiRowAlpha(row: number): number {
  const middle = (ASCII_ROWS - 1) / 2;
  if (row <= middle) return ASCII_BASE_ALPHA;
  const fade = 1 - (row - middle) / (ASCII_ROWS - 1 - middle);
  return ASCII_BASE_ALPHA * smoothstep(Math.max(0, fade));
}

/** How far through its own slide a row is, 0 to 1, `elapsed` ms into the
 * sweep, on a decelerating curve (cubic ease-out). */
export function asciiRowSweep(row: number, elapsed: number): number {
  const delay = (row / (ASCII_ROWS - 1)) * SWEEP_STAGGER_MS;
  const t = Math.min(1, Math.max(0, (elapsed - delay) / SWEEP_ROW_MS));
  return 1 - (1 - t) ** 3;
}
