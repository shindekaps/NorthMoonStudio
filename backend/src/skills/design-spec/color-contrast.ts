export interface DesignPaletteInput {
  paperLight: string;
  paperDark: string;
  surfaceLight?: string;
  surfaceDark?: string;
  inkLight: string;
  inkDark: string;
  accentLight: string;
  accentDark: string;
  secondaryLight?: string;
  secondaryDark?: string;
  successLight?: string;
  successDark?: string;
  warningLight?: string;
  warningDark?: string;
  dangerLight?: string;
  dangerDark?: string;
  infoLight?: string;
  infoDark?: string;
}

export interface ColorTokenRow {
  token: string;
  light: string;
  dark: string;
  usedFor: string;
}

export interface ContrastCheckRow {
  pair: string;
  tokens: string;
  lightRatio: number;
  darkRatio: number;
  minRequired: number;
  aaPass: boolean;
}

export interface DerivedColorSystem {
  tokens: ColorTokenRow[];
  contrastChecks: ContrastCheckRow[];
  swatchStripHtml: string;
  colorTokensTableHtml: string;
  contrastTableHtml: string;
  implementationTokensCss: string;
  documentThemeCss: string;
}

const DEFAULT_HEX = '#1B6F75';

/** Normalizes a 3- or 6-digit hex color to `#RRGGBB` uppercase. */
export function normalizeHex(hex: string, fallback = DEFAULT_HEX): string {
  const cleaned = (hex || '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(cleaned)) {
    const expanded = cleaned
      .split('')
      .map((ch) => ch + ch)
      .join('');
    return `#${expanded.toUpperCase()}`;
  }
  if (/^[0-9a-f]{6}$/i.test(cleaned)) {
    return `#${cleaned.toUpperCase()}`;
  }
  return fallback.toUpperCase();
}

function hexToRgb(hex: string): [number, number, number] {
  const norm = normalizeHex(hex);
  const parts = norm.slice(1).match(/\w\w/g) ?? ['00', '00', '00'];
  return [
    parseInt(parts[0], 16),
    parseInt(parts[1], 16),
    parseInt(parts[2], 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  ];
}

function lin(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/**
 * Computes WCAG 2.x contrast ratio between two hex colors (1 to 21).
 * AA requires >= 4.5 for body text and >= 3.0 for large text / UI components.
 */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort(
    (x, y) => y - x,
  );
  return +((hi + 0.05) / (lo + 0.05)).toFixed(2);
}

/**
 * Adjusts foreground lightness until `contrast(fg, bg) >= minRatio` while preserving hue.
 */
export function adjustLightnessForContrast(
  fgHex: string,
  bgHex: string,
  minRatio = 4.5,
): string {
  const fg = normalizeHex(fgHex);
  const bg = normalizeHex(bgHex);
  if (contrast(fg, bg) >= minRatio) return fg;

  const [r, g, b] = hexToRgb(fg);
  const [h, s, startL] = rgbToHsl(r, g, b);
  const bgLum = relativeLuminance(bg);
  // Move darker on light backgrounds, lighter on dark backgrounds
  const direction = bgLum > 0.35 ? -0.02 : 0.02;

  let l = startL;
  for (let i = 0; i < 60; i++) {
    l = Math.max(0, Math.min(1, l + direction));
    const [nr, ng, nb] = hslToRgb(h, s, l);
    const candidate = rgbToHex(nr, ng, nb);
    if (contrast(candidate, bg) >= minRatio) {
      return candidate;
    }
    if (l <= 0 || l >= 1) break;
  }

  return bgLum > 0.35 ? '#111827' : '#F9FAFB';
}

export function blendHex(hexA: string, hexB: string, ratioA: number): string {
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  const t = Math.max(0, Math.min(1, ratioA));
  return rgbToHex(
    r1 * t + r2 * (1 - t),
    g1 * t + g2 * (1 - t),
    b1 * t + b2 * (1 - t),
  );
}

function shiftLightness(hex: string, delta: number): string {
  const [r, g, b] = hexToRgb(hex);
  const [h, s, l] = rgbToHsl(r, g, b);
  const [nr, ng, nb] = hslToRgb(h, s, Math.max(0, Math.min(1, l + delta)));
  return rgbToHex(nr, ng, nb);
}

export function pickAccessibleOnColor(bgHex: string): string {
  const darkOn = '#111827';
  const lightOn = '#FFFFFF';
  return contrast(lightOn, bgHex) >= contrast(darkOn, bgHex)
    ? lightOn
    : darkOn;
}

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Takes LLM-supplied base hues and deterministically derives AA-compliant
 * light/dark tokens, hover/soft variants, contrast verification rows, and CSS.
 */
export function deriveColorSystem(input: DesignPaletteInput): DerivedColorSystem {
  const paperLight = normalizeHex(input.paperLight, '#F7F8FA');
  const paperDark = normalizeHex(input.paperDark, '#0E141B');
  const surfaceLight = normalizeHex(
    input.surfaceLight ?? shiftLightness(paperLight, 0.03),
    '#FFFFFF',
  );
  const surfaceDark = normalizeHex(
    input.surfaceDark ?? shiftLightness(paperDark, 0.04),
    '#161E29',
  );
  const sunkenLight = blendHex(paperLight, '#000000', 0.94);
  const sunkenDark = blendHex(paperDark, '#000000', 0.85);

  const inkLight = adjustLightnessForContrast(input.inkLight, surfaceLight, 7.0);
  const inkDark = adjustLightnessForContrast(input.inkDark, surfaceDark, 7.0);
  const mutedLight = adjustLightnessForContrast(
    blendHex(inkLight, surfaceLight, 0.65),
    surfaceLight,
    4.6,
  );
  const mutedDark = adjustLightnessForContrast(
    blendHex(inkDark, surfaceDark, 0.65),
    surfaceDark,
    4.6,
  );
  const borderLight = blendHex(inkLight, paperLight, 0.16);
  const borderDark = blendHex(inkDark, paperDark, 0.18);
  const borderStrongLight = adjustLightnessForContrast(
    blendHex(inkLight, paperLight, 0.45),
    surfaceLight,
    3.0,
  );
  const borderStrongDark = adjustLightnessForContrast(
    blendHex(inkDark, paperDark, 0.45),
    surfaceDark,
    3.0,
  );

  const accentLight = adjustLightnessForContrast(input.accentLight, surfaceLight, 4.5);
  const accentDark = adjustLightnessForContrast(input.accentDark, surfaceDark, 4.5);
  const accentHoverLight = shiftLightness(accentLight, -0.07);
  const accentHoverDark = shiftLightness(accentDark, 0.07);
  const accentSoftLight = blendHex(accentLight, surfaceLight, 0.14);
  const accentSoftDark = blendHex(accentDark, surfaceDark, 0.22);
  const onAccentLight = pickAccessibleOnColor(accentLight);
  const onAccentDark = pickAccessibleOnColor(accentDark);

  const secondaryLight = adjustLightnessForContrast(
    input.secondaryLight ?? shiftLightness(accentLight, 0.05),
    surfaceLight,
    3.2,
  );
  const secondaryDark = adjustLightnessForContrast(
    input.secondaryDark ?? shiftLightness(accentDark, 0.05),
    surfaceDark,
    3.2,
  );

  const successLight = adjustLightnessForContrast(input.successLight ?? '#15803D', surfaceLight, 4.5);
  const successDark = adjustLightnessForContrast(input.successDark ?? '#4ADE80', surfaceDark, 4.5);
  const warningLight = adjustLightnessForContrast(input.warningLight ?? '#B45309', surfaceLight, 4.5);
  const warningDark = adjustLightnessForContrast(input.warningDark ?? '#FBBF24', surfaceDark, 4.5);
  const dangerLight = adjustLightnessForContrast(input.dangerLight ?? '#B91C1C', surfaceLight, 4.5);
  const dangerDark = adjustLightnessForContrast(input.dangerDark ?? '#F87171', surfaceDark, 4.5);
  const infoLight = adjustLightnessForContrast(input.infoLight ?? '#1D4ED8', surfaceLight, 4.5);
  const infoDark = adjustLightnessForContrast(input.infoDark ?? '#60A5FA', surfaceDark, 4.5);

  const tokens: ColorTokenRow[] = [
    { token: '--color-paper', light: paperLight, dark: paperDark, usedFor: 'App shell & page canvas' },
    { token: '--color-surface', light: surfaceLight, dark: surfaceDark, usedFor: 'Cards, sheets, elevated panels' },
    { token: '--color-sunken', light: sunkenLight, dark: sunkenDark, usedFor: 'Inputs, sidebars, recessed wells' },
    { token: '--color-border', light: borderLight, dark: borderDark, usedFor: 'Subtle dividers and card hairlines' },
    { token: '--color-border-strong', light: borderStrongLight, dark: borderStrongDark, usedFor: 'Interactive input borders (>= 3:1)' },
    { token: '--color-ink', light: inkLight, dark: inkDark, usedFor: 'Primary headings and body copy' },
    { token: '--color-muted', light: mutedLight, dark: mutedDark, usedFor: 'Secondary labels, captions, metadata' },
    { token: '--color-accent', light: accentLight, dark: accentDark, usedFor: 'Primary CTA, active nav, focus rings' },
    { token: '--color-accent-hover', light: accentHoverLight, dark: accentHoverDark, usedFor: 'Primary button & link hover state' },
    { token: '--color-accent-soft', light: accentSoftLight, dark: accentSoftDark, usedFor: 'Active nav pills, tint badges' },
    { token: '--color-on-accent', light: onAccentLight, dark: onAccentDark, usedFor: 'Text and icons inside accent fills' },
    { token: '--color-secondary', light: secondaryLight, dark: secondaryDark, usedFor: 'Secondary highlights and charts' },
    { token: '--color-success', light: successLight, dark: successDark, usedFor: 'Positive confirmations and pass states' },
    { token: '--color-warning', light: warningLight, dark: warningDark, usedFor: 'Caution banners and pending states' },
    { token: '--color-danger', light: dangerLight, dark: dangerDark, usedFor: 'Destructive actions and errors' },
    { token: '--color-info', light: infoLight, dark: infoDark, usedFor: 'Neutral notices and informational badges' },
  ];

  const contrastChecks: ContrastCheckRow[] = [
    {
      pair: 'Primary body text on surface',
      tokens: '--color-ink / --color-surface',
      lightRatio: contrast(inkLight, surfaceLight),
      darkRatio: contrast(inkDark, surfaceDark),
      minRequired: 4.5,
      aaPass:
        contrast(inkLight, surfaceLight) >= 4.5 &&
        contrast(inkDark, surfaceDark) >= 4.5,
    },
    {
      pair: 'Muted caption text on surface',
      tokens: '--color-muted / --color-surface',
      lightRatio: contrast(mutedLight, surfaceLight),
      darkRatio: contrast(mutedDark, surfaceDark),
      minRequired: 4.5,
      aaPass:
        contrast(mutedLight, surfaceLight) >= 4.5 &&
        contrast(mutedDark, surfaceDark) >= 4.5,
    },
    {
      pair: 'Text on primary accent button',
      tokens: '--color-on-accent / --color-accent',
      lightRatio: contrast(onAccentLight, accentLight),
      darkRatio: contrast(onAccentDark, accentDark),
      minRequired: 4.5,
      aaPass:
        contrast(onAccentLight, accentLight) >= 4.5 &&
        contrast(onAccentDark, accentDark) >= 4.5,
    },
    {
      pair: 'Accent link / icon on surface',
      tokens: '--color-accent / --color-surface',
      lightRatio: contrast(accentLight, surfaceLight),
      darkRatio: contrast(accentDark, surfaceDark),
      minRequired: 4.5,
      aaPass:
        contrast(accentLight, surfaceLight) >= 4.5 &&
        contrast(accentDark, surfaceDark) >= 4.5,
    },
    {
      pair: 'Input border on surface (UI >= 3:1)',
      tokens: '--color-border-strong / --color-surface',
      lightRatio: contrast(borderStrongLight, surfaceLight),
      darkRatio: contrast(borderStrongDark, surfaceDark),
      minRequired: 3.0,
      aaPass:
        contrast(borderStrongLight, surfaceLight) >= 3.0 &&
        contrast(borderStrongDark, surfaceDark) >= 3.0,
    },
    {
      pair: 'Danger text on surface',
      tokens: '--color-danger / --color-surface',
      lightRatio: contrast(dangerLight, surfaceLight),
      darkRatio: contrast(dangerDark, surfaceDark),
      minRequired: 4.5,
      aaPass:
        contrast(dangerLight, surfaceLight) >= 4.5 &&
        contrast(dangerDark, surfaceDark) >= 4.5,
    },
  ];

  const swatches = [
    { hex: paperLight, label: 'Paper' },
    { hex: surfaceLight, label: 'Surface', border: borderLight },
    { hex: inkLight, label: 'Ink' },
    { hex: accentLight, label: 'Accent' },
    { hex: accentSoftLight, label: 'Soft Tint', border: borderLight },
    { hex: dangerLight, label: 'Danger' },
  ];

  const swatchStripHtml = [
    '<div class="swatch-row">',
    ...swatches.map(
      (s) =>
        `  <div class="swatch"><span class="swatch-chip" style="background:${s.hex};${s.border ? `border:1px solid ${s.border};` : ''}"></span><code>${s.hex}</code><small>${esc(s.label)}</small></div>`,
    ),
    '</div>',
  ].join('\n');

  const colorTokensTableHtml = [
    '<table class="spec-table">',
    '  <thead><tr><th>Token</th><th>Light hex</th><th>Dark hex</th><th>Used for</th></tr></thead>',
    '  <tbody>',
    ...tokens.map(
      (t) =>
        `    <tr><td><code>${esc(t.token)}</code></td><td><code>${t.light}</code></td><td><code>${t.dark}</code></td><td>${esc(t.usedFor)}</td></tr>`,
    ),
    '  </tbody>',
    '</table>',
  ].join('\n');

  const contrastTableHtml = [
    '<table class="spec-table">',
    '  <thead><tr><th>Pair</th><th>Tokens</th><th>Light</th><th>Dark</th><th>AA Pass</th></tr></thead>',
    '  <tbody>',
    ...contrastChecks.map(
      (c) =>
        `    <tr><td>${esc(c.pair)}</td><td><code>${esc(c.tokens)}</code></td><td>${c.lightRatio}:1</td><td>${c.darkRatio}:1</td><td>${c.aaPass ? 'Pass' : 'Fail'} (&ge; ${c.minRequired}:1)</td></tr>`,
    ),
    '  </tbody>',
    '</table>',
  ].join('\n');

  const implementationTokensCss = [
    ':root {',
    '  color-scheme: light dark;',
    ...tokens.map(
      (t) => `  ${t.token}: light-dark(${t.light}, ${t.dark});`,
    ),
    '}',
  ].join('\n');

  const documentThemeCss = `:root {
  --spec-bg: ${surfaceLight};
  --spec-surface: ${paperLight};
  --spec-surface-alt: ${sunkenLight};
  --spec-ink: ${inkLight};
  --spec-muted: ${mutedLight};
  --spec-border: ${borderLight};
  --spec-border-strong: ${borderStrongLight};
  --spec-accent: ${accentLight};
  --spec-accent-soft: ${accentSoftLight};
  --spec-accent-on: ${onAccentLight};
  --spec-warning: ${warningLight};
}`;

  return {
    tokens,
    contrastChecks,
    swatchStripHtml,
    colorTokensTableHtml,
    contrastTableHtml,
    implementationTokensCss,
    documentThemeCss,
  };
}

/** Deterministic Section 4.1 Spacing & Section 4.5 Z-index scale HTML. */
export function renderSpacingAndZIndexSection(): string {
  return `<section class="spec-section">
  <h2>4. Spacing, shape, elevation</h2>
  <h3>4.1 Spacing scale (4 px base)</h3>
  <table class="spec-table">
    <thead><tr><th>Token</th><th>Value</th><th>Usage</th></tr></thead>
    <tbody>
      <tr><td><code>--space-1</code></td><td>4 px</td><td>Icon-to-label gap, tight chip padding</td></tr>
      <tr><td><code>--space-2</code></td><td>8 px</td><td>Inline control gap, compact list rows</td></tr>
      <tr><td><code>--space-3</code></td><td>12 px</td><td>Button vertical/horizontal padding, form field gap</td></tr>
      <tr><td><code>--space-4</code></td><td>16 px</td><td>Card padding, standard grid gutter</td></tr>
      <tr><td><code>--space-6</code></td><td>24 px</td><td>Section spacing, modal padding</td></tr>
      <tr><td><code>--space-8</code></td><td>32 px</td><td>Page-level grouping and top-level gutters</td></tr>
    </tbody>
  </table>
  <h3>4.5 Z-index scale</h3>
  <table class="spec-table">
    <thead><tr><th>Token</th><th>Layer</th><th>Value</th></tr></thead>
    <tbody>
      <tr><td><code>--z-base</code></td><td>Page content</td><td>0</td></tr>
      <tr><td><code>--z-sticky</code></td><td>Sticky headers &amp; toolbars</td><td>100</td></tr>
      <tr><td><code>--z-dropdown</code></td><td>Menus, popovers, autocomplete</td><td>200</td></tr>
      <tr><td><code>--z-modal</code></td><td>Backdrop &amp; dialogs</td><td>300</td></tr>
      <tr><td><code>--z-toast</code></td><td>Status toasts &amp; alerts</td><td>400</td></tr>
    </tbody>
  </table>
</section>`;
}

/** Deterministic Section 8 Motion defaults HTML. */
export function renderMotionDefaultsSection(): string {
  return `<section class="spec-section">
  <h2>8. Motion</h2>
  <table class="spec-table">
    <thead><tr><th>Moment</th><th>Duration</th><th>Easing</th><th>What moves</th></tr></thead>
    <tbody>
      <tr><td>Hover / press feedback</td><td>120 ms</td><td><code>cubic-bezier(0.2, 0, 0, 1)</code></td><td>Background, border, subtle 0.98 scale</td></tr>
      <tr><td>Popover / dropdown</td><td>160 ms</td><td><code>cubic-bezier(0.16, 1, 0.3, 1)</code></td><td>Opacity and 4 px vertical slide</td></tr>
      <tr><td>Modal / drawer</td><td>220 ms</td><td><code>cubic-bezier(0.16, 1, 0.3, 1)</code></td><td>Backdrop fade and panel translate</td></tr>
      <tr><td>Skeleton shimmer</td><td>1400 ms</td><td><code>linear</code></td><td>Background gradient sweep</td></tr>
    </tbody>
  </table>
  <pre class="code-block"><code>@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}</code></pre>
</section>`;
}

/** Deterministic Type Scale skeleton derived from a base size (px) and scale ratio. */
export function renderTypeScaleSkeleton(
  basePx = 15,
  ratio = 1.2,
  displayFamily = 'Display',
  bodyFamily = 'Sans',
): string {
  const step = (exp: number) => Math.round(basePx * ratio ** exp);
  const rows = [
    { token: '--text-xs', size: step(-2), lh: '1.35', weight: '500', fam: bodyFamily, use: 'Captions, badges, table metadata' },
    { token: '--text-sm', size: step(-1), lh: '1.45', weight: '500', fam: bodyFamily, use: 'Secondary labels, inputs, nav items' },
    { token: '--text-base', size: basePx, lh: '1.55', weight: '400', fam: bodyFamily, use: 'Default body copy and list items' },
    { token: '--text-lg', size: step(1), lh: '1.35', weight: '600', fam: bodyFamily, use: 'Card titles and panel headers' },
    { token: '--text-xl', size: step(2), lh: '1.25', weight: '700', fam: displayFamily, use: 'Section headings' },
    { token: '--text-2xl', size: step(3), lh: '1.15', weight: '700', fam: displayFamily, use: 'Page hero and screen titles' },
  ];
  return [
    '<table class="spec-table">',
    '  <thead><tr><th>Token</th><th>Size</th><th>Line height</th><th>Weight</th><th>Family</th><th>Use</th></tr></thead>',
    '  <tbody>',
    ...rows.map(
      (r) =>
        `    <tr><td><code>${r.token}</code></td><td>${r.size} px</td><td>${r.lh}</td><td>${r.weight}</td><td>${esc(r.fam)}</td><td>${esc(r.use)}</td></tr>`,
    ),
    '  </tbody>',
    '</table>',
  ].join('\n');
}
