/**
 * Structured visual design specification JSON produced by the LLM.
 * Every color, font, screen, component, and rule is chosen dynamically per prompt.
 */
export interface VisualDesignSpecJson {
  appName: string;
  subtitle: string;
  version?: string;
  platforms?: string;
  brief: {
    product: string;
    audience: string;
    primaryJob: string;
    designIdea: string;
    principles: Array<{ title: string; detail: string }>;
    avoided: string;
  };
  palette: Array<{
    token: string;
    lightHex: string;
    darkHex: string;
    usedFor: string;
  }>;
  alternativePalettes?: Array<{
    name: string;
    mood: string;
    colors: Array<{ label: string; hex: string }>;
  }>;
  typography: {
    interfaceFont: string;
    readingFont: string;
    monoFont: string;
    rules: string[];
  };
  screens: Array<{
    name: string;
    purpose: string;
    keyElements: string[];
  }>;
  components: Array<{
    name: string;
    anatomy: string;
    colors: string;
    behavior: string;
  }>;
  interactions: Array<{
    moment: string;
    duration: string;
    behavior: string;
  }>;
  accessibility: string[];
}

function esc(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function validHex(hex: string | undefined): string | null {
  const cleaned = (hex || '').trim();
  return /^#[0-9a-fA-F]{3,8}$/.test(cleaned) ? cleaned : null;
}

function pickPaletteColor(
  palette: VisualDesignSpecJson['palette'],
  pattern: RegExp,
  fallbackIndex: number,
  mode: 'light' | 'dark' = 'light',
): string {
  const found = palette.find((p) => pattern.test(`${p.token} ${p.usedFor}`));
  const item = found || palette[fallbackIndex % Math.max(1, palette.length)];
  const raw = mode === 'dark' ? item?.darkHex : item?.lightHex;
  return validHex(raw) || '#334155';
}

function renderDetailedPhoneSvg(
  screen: { name: string; purpose: string; keyElements: string[] },
  colors: {
    paper: string;
    surface: string;
    primary: string;
    accent: string;
    ink: string;
    muted: string;
    border: string;
  },
): string {
  const elements = (screen.keyElements || []).slice(0, 5);
  const chipLabels = elements.slice(0, 3).map((e) => (e.length > 12 ? `${e.slice(0, 11)}…` : e));
  const chipsSvg = chipLabels
    .map((label, idx) => {
      const x = 14 + idx * 54;
      const fill = idx === 0 ? colors.primary : colors.surface;
      const textCol = idx === 0 ? '#FFFFFF' : colors.ink;
      const stroke = idx === 0 ? colors.primary : colors.border;
      return `
        <rect x="${x}" y="80" width="50" height="18" rx="9" fill="${fill}" stroke="${stroke}" stroke-width="1"/>
        <text x="${x + 25}" y="92" text-anchor="middle" font-family="sans-serif" font-size="7" font-weight="600" fill="${textCol}">${esc(label)}</text>
      `;
    })
    .join('');

  const cardsSvg = elements
    .slice(0, 4)
    .map((el, i) => {
      const y = 108 + i * 40;
      const title = el.length > 24 ? `${el.slice(0, 23)}…` : el;
      return `
        <rect x="14" y="${y}" width="164" height="34" rx="8" fill="${colors.surface}" stroke="${colors.border}" stroke-width="1"/>
        <rect x="20" y="${y + 6}" width="22" height="22" rx="5" fill="${colors.accent}" fill-opacity="0.22" stroke="${colors.accent}" stroke-width="1"/>
        <circle cx="31" cy="${y + 17}" r="4" fill="${colors.primary}"/>
        <text x="48" y="${y + 15}" font-family="sans-serif" font-size="8" font-weight="600" fill="${colors.ink}">${esc(title)}</text>
        <rect x="48" y="${y + 21}" width="84" height="4" rx="2" fill="${colors.border}"/>
        <rect x="146" y="${y + 11}" width="24" height="12" rx="6" fill="${colors.accent}"/>
      `;
    })
    .join('');

  return `
    <div class="wireframe-card">
      <svg viewBox="0 0 192 310" width="192" height="310" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(screen.name)} wireframe">
        <rect x="2" y="2" width="188" height="306" rx="22" fill="${colors.paper}" stroke="${colors.ink}" stroke-width="2"/>
        <!-- Top App Bar -->
        <rect x="2" y="2" width="188" height="40" rx="22" fill="${colors.primary}"/>
        <rect x="2" y="24" width="188" height="18" fill="${colors.primary}"/>
        <line x1="16" y1="20" x2="26" y2="20" stroke="#FFFFFF" stroke-width="1.6" stroke-linecap="round"/>
        <line x1="16" y1="24" x2="26" y2="24" stroke="#FFFFFF" stroke-width="1.6" stroke-linecap="round"/>
        <line x1="16" y1="28" x2="26" y2="28" stroke="#FFFFFF" stroke-width="1.6" stroke-linecap="round"/>
        <text x="34" y="27" font-family="sans-serif" font-size="10" font-weight="600" fill="#FFFFFF">${esc(screen.name.slice(0, 20))}</text>
        <circle cx="172" cy="24" r="6" fill="#FFFFFF" fill-opacity="0.25"/>
        <!-- Search Bar -->
        <rect x="14" y="50" width="164" height="22" rx="7" fill="${colors.surface}" stroke="${colors.border}" stroke-width="1.2"/>
        <circle cx="24" cy="61" r="3.5" fill="none" stroke="${colors.muted}" stroke-width="1.2"/>
        <line x1="26.5" y1="63.5" x2="29" y2="66" stroke="${colors.muted}" stroke-width="1.2"/>
        <text x="34" y="64" font-family="sans-serif" font-size="7.5" fill="${colors.muted}">Search ${esc(screen.name.toLowerCase().slice(0, 14))}…</text>
        <!-- Filter Chips -->
        ${chipsSvg}
        <!-- Content Cards -->
        ${cardsSvg}
        <!-- Bottom Nav Bar -->
        <rect x="2" y="274" width="188" height="34" rx="18" fill="${colors.surface}" stroke="${colors.border}" stroke-width="1"/>
        <rect x="2" y="274" width="188" height="14" fill="${colors.surface}"/>
        <circle cx="38" cy="291" r="5" fill="${colors.primary}"/>
        <circle cx="96" cy="291" r="5" fill="${colors.border}"/>
        <circle cx="154" cy="291" r="5" fill="${colors.border}"/>
      </svg>
      <div class="wireframe-caption">
        <strong>${esc(screen.name)}</strong>
        <span>${esc(screen.purpose)}</span>
      </div>
    </div>
  `;
}

/**
 * Compiles an LLM-generated `VisualDesignSpecJson` into a publication-grade HTML/CSS/SVG
 * specification document where every color and layout element is driven dynamically by the
 * LLM's palette and screen definitions.
 */
export function renderDesignSpecHtml(spec: VisualDesignSpecJson): string {
  const palette = Array.isArray(spec.palette) ? spec.palette : [];
  const colors = {
    paper: pickPaletteColor(palette, /paper|background|bg|canvas/i, 0, 'light'),
    surface: pickPaletteColor(palette, /surface|card|white/i, 1, 'light'),
    primary: pickPaletteColor(palette, /primary|brand|main|tide/i, 2, 'light'),
    accent: pickPaletteColor(palette, /accent|highlight|secondary|yellow|saffron|gold/i, 3, 'light'),
    ink: pickPaletteColor(palette, /ink|text|dark|heading/i, 4, 'light'),
    muted: pickPaletteColor(palette, /muted|secondary.*text|caption/i, 5, 'light'),
    border: pickPaletteColor(palette, /border|divider|outline/i, 6, 'light'),
    coverBg: pickPaletteColor(palette, /ink|dark|paper/i, 0, 'dark'),
  };

  const coverSwatches = palette
    .slice(0, 6)
    .map((c) => {
      const hex = validHex(c.lightHex) || colors.primary;
      return `
        <div class="cover-swatch">
          <div class="cover-swatch-box" style="background:${hex};"></div>
          <div class="cover-swatch-hex">${esc(hex)}</div>
          <div class="cover-swatch-name">${esc(c.token)}</div>
        </div>
      `;
    })
    .join('');

  const paletteRows = palette
    .map((p) => {
      const lHex = validHex(p.lightHex) || colors.surface;
      const dHex = validHex(p.darkHex) || colors.coverBg;
      return `
        <tr>
          <td><span class="swatch-cell" style="background:${lHex};"></span></td>
          <td><span class="swatch-cell" style="background:${dHex};"></span></td>
          <td><code>${esc(p.token)}</code></td>
          <td><code>${esc(lHex)}</code></td>
          <td><code>${esc(dHex)}</code></td>
          <td>${esc(p.usedFor)}</td>
        </tr>
      `;
    })
    .join('');

  const wireframesHtml = (spec.screens || [])
    .map((s) => renderDetailedPhoneSvg(s, colors))
    .join('');

  const screenRows = (spec.screens || [])
    .map(
      (s) => `
      <tr>
        <td><strong>${esc(s.name)}</strong></td>
        <td>${esc(s.purpose)}</td>
        <td>${esc((s.keyElements || []).join(', '))}</td>
      </tr>
    `,
    )
    .join('');

  const componentRows = (spec.components || [])
    .map(
      (c) => `
      <tr>
        <td><strong>${esc(c.name)}</strong></td>
        <td>${esc(c.anatomy)}</td>
        <td>${esc(c.colors)}</td>
        <td>${esc(c.behavior)}</td>
      </tr>
    `,
    )
    .join('');

  const interactionRows = (spec.interactions || [])
    .map(
      (i) => `
      <tr>
        <td><strong>${esc(i.moment)}</strong></td>
        <td><code>${esc(i.duration)}</code></td>
        <td>${esc(i.behavior)}</td>
      </tr>
    `,
    )
    .join('');

  const cssTokensBlock = palette
    .map(
      (p) =>
        `  ${p.token}: light-dark(${validHex(p.lightHex) || colors.surface}, ${validHex(p.darkHex) || colors.coverBg});`,
    )
    .join('\n');

  const altPalettesHtml =
    Array.isArray(spec.alternativePalettes) && spec.alternativePalettes.length > 0
      ? `
      <h3>Alternative color scheme options</h3>
      <div class="alt-palettes-grid">
        ${spec.alternativePalettes
          .map(
            (opt) => `
            <div class="alt-palette-card">
              <div class="alt-palette-title"><strong>${esc(opt.name)}</strong><span>${esc(opt.mood)}</span></div>
              <div class="alt-palette-swatches">
                ${(opt.colors || [])
                  .slice(0, 6)
                  .map((c) => {
                    const hex = validHex(c.hex) || colors.primary;
                    return `<div class="alt-swatch"><div class="alt-swatch-box" style="background:${hex};"></div><span>${esc(c.label)}</span><code>${esc(hex)}</code></div>`;
                  })
                  .join('')}
              </div>
            </div>
          `,
          )
          .join('')}
      </div>
    `
      : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${esc(spec.appName)} — Visual Design Specification</title>
  <style>
    @page { size: A4; margin: 16mm 14mm; }
    @page :first { margin: 0; }
    * { box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
      font-size: 10.5pt;
      line-height: 1.55;
      color: ${colors.ink};
      margin: 0;
      padding: 0;
    }
    .cover {
      width: 210mm;
      height: 297mm;
      background: ${colors.coverBg};
      color: #F8FAFC;
      padding: 36mm 22mm 26mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      page-break-after: always;
    }
    .cover-bar { width: 56px; height: 5px; background: ${colors.accent}; margin-bottom: 18px; }
    .cover h1 {
      font-family: Georgia, "Times New Roman", serif;
      font-size: 34pt;
      margin: 0 0 10px;
      color: #FFFFFF;
      line-height: 1.15;
    }
    .cover-subtitle { font-size: 15pt; color: #E2E8F0; margin: 0 0 18px; }
    .cover-meta { font-size: 10pt; color: #94A3B8; margin-top: 12px; }
    .cover-swatches {
      display: grid;
      grid-template-columns: repeat(6, 1fr);
      gap: 0;
      margin-top: 24px;
    }
    .cover-swatch-box { height: 54px; width: 100%; border: 1px solid rgba(255,255,255,0.12); }
    .cover-swatch-hex {
      font-family: ui-monospace, Consolas, monospace;
      font-size: 8.5pt;
      color: #E2E8F0;
      padding-top: 6px;
    }
    .cover-swatch-name { font-size: 7pt; color: #94A3B8; }
    h2 {
      font-family: Georgia, "Times New Roman", serif;
      font-size: 17pt;
      color: ${colors.ink};
      border-bottom: 2px solid ${colors.primary};
      padding-bottom: 4px;
      margin: 1.4em 0 0.6em;
      page-break-after: avoid;
    }
    h3 { font-size: 12pt; color: ${colors.primary}; margin: 1em 0 0.4em; page-break-after: avoid; }
    p { margin: 0 0 0.7em; }
    ul { margin: 0.3em 0 0.8em; padding-left: 1.4em; }
    li { margin-bottom: 0.3em; }
    table {
      width: 100%;
      border-collapse: collapse;
      margin: 0.8em 0 1.2em;
      font-size: 9.5pt;
    }
    th, td {
      border: 1px solid ${colors.border};
      padding: 6px 8px;
      text-align: left;
      vertical-align: top;
    }
    th { background: ${colors.primary}; color: #FFFFFF; font-weight: 600; }
    tr:nth-child(even) td { background: ${colors.paper}; }
    .swatch-cell {
      display: inline-block;
      width: 24px;
      height: 16px;
      border: 1px solid ${colors.border};
      border-radius: 3px;
    }
    code {
      font-family: ui-monospace, Consolas, monospace;
      font-size: 8.5pt;
      background: ${colors.paper};
      padding: 1px 4px;
      border-radius: 3px;
    }
    pre {
      background: ${colors.coverBg};
      color: #E2E8F0;
      padding: 12px 14px;
      border-radius: 8px;
      font-family: ui-monospace, Consolas, monospace;
      font-size: 8.5pt;
      line-height: 1.45;
      white-space: pre-wrap;
      page-break-inside: avoid;
    }
    .wireframes-grid {
      display: flex;
      flex-wrap: wrap;
      gap: 16px;
      margin: 1em 0;
    }
    .wireframe-card {
      width: 194px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      page-break-inside: avoid;
    }
    .wireframe-caption {
      font-size: 8.5pt;
      color: ${colors.muted};
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .wireframe-caption strong { color: ${colors.ink}; font-size: 9.5pt; }
    .alt-palettes-grid { display: flex; flex-direction: column; gap: 10px; margin: 0.8em 0 1.2em; }
    .alt-palette-card { border: 1px solid ${colors.border}; border-radius: 8px; padding: 10px 12px; page-break-inside: avoid; background: ${colors.paper}; }
    .alt-palette-title { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 8px; font-size: 9.5pt; }
    .alt-palette-title span { color: ${colors.muted}; font-size: 8.5pt; }
    .alt-palette-swatches { display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; }
    .alt-swatch { display: flex; flex-direction: column; gap: 3px; font-size: 7.5pt; }
    .alt-swatch-box { height: 28px; border-radius: 4px; border: 1px solid ${colors.border}; }
  </style>
</head>
<body>
  <section class="cover">
    <div>
      <div class="cover-bar"></div>
      <h1>${esc(spec.appName)}</h1>
      <p class="cover-subtitle">${esc(spec.subtitle || 'Visual design specification')}</p>
      <div class="cover-meta">
        ${esc(spec.version || 'Version 1.0')} &nbsp;|&nbsp; Light and dark themes &nbsp;|&nbsp; ${esc(spec.platforms || 'iOS & Android')}
      </div>
    </div>
    <div>
      <div class="cover-swatches">${coverSwatches}</div>
      <div class="cover-meta">Generated by NorthMoon Studio</div>
    </div>
  </section>

  <h2>1. Design brief and direction</h2>
  <p><strong>Product.</strong> ${esc(spec.brief?.product)}</p>
  <p><strong>Audience.</strong> ${esc(spec.brief?.audience)}</p>
  <p><strong>Primary job.</strong> ${esc(spec.brief?.primaryJob)}</p>
  <h3>Design idea</h3>
  <p>${esc(spec.brief?.designIdea)}</p>
  <h3>Principles</h3>
  <ul>
    ${(spec.brief?.principles || []).map((p) => `<li><strong>${esc(p.title)}.</strong> ${esc(p.detail)}</li>`).join('')}
  </ul>
  <h3>Deliberately avoided</h3>
  <p>${esc(spec.brief?.avoided)}</p>

  <h2>2. Color system</h2>
  <p>Each color is one semantic token with light and dark values generated specifically for ${esc(spec.appName)}.</p>
  <table>
    <thead>
      <tr>
        <th>Light</th>
        <th>Dark</th>
        <th>Token</th>
        <th>Light hex</th>
        <th>Dark hex</th>
        <th>Used for</th>
      </tr>
    </thead>
    <tbody>${paletteRows}</tbody>
  </table>
  ${altPalettesHtml}

  <h2>3. Typography</h2>
  <table>
    <thead>
      <tr><th>Role</th><th>Typeface</th></tr>
    </thead>
    <tbody>
      <tr><td>Interface</td><td>${esc(spec.typography?.interfaceFont || 'System Sans')}</td></tr>
      <tr><td>Reading</td><td>${esc(spec.typography?.readingFont || 'System Serif')}</td></tr>
      <tr><td>Code / Data</td><td>${esc(spec.typography?.monoFont || 'Monospace')}</td></tr>
    </tbody>
  </table>
  <ul>
    ${(spec.typography?.rules || []).map((r) => `<li>${esc(r)}</li>`).join('')}
  </ul>

  <h2>4. Screen wireframes and inventory</h2>
  <div class="wireframes-grid">${wireframesHtml}</div>
  <table>
    <thead>
      <tr><th>Screen</th><th>Purpose</th><th>Key elements</th></tr>
    </thead>
    <tbody>${screenRows}</tbody>
  </table>

  <h2>5. Component specification</h2>
  <table>
    <thead>
      <tr><th>Component</th><th>Anatomy &amp; size</th><th>Colors</th><th>States &amp; behavior</th></tr>
    </thead>
    <tbody>${componentRows}</tbody>
  </table>

  <h2>6. Interaction &amp; motion</h2>
  <table>
    <thead>
      <tr><th>Moment</th><th>Duration</th><th>Behavior</th></tr>
    </thead>
    <tbody>${interactionRows}</tbody>
  </table>

  <h2>7. Accessibility &amp; implementation tokens</h2>
  <ul>
    ${(spec.accessibility || []).map((a) => `<li>${esc(a)}</li>`).join('')}
  </ul>
  <pre>:root {
  color-scheme: light dark;
${cssTokensBlock}
}</pre>
</body>
</html>`;
}
