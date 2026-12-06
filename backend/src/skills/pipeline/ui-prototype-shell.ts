import type { CompleteResult } from '../../ollama/ollama.types';
import { stripCodeFences } from '../handlers/output-validator';
import type { ScreenPlan, ScreenPlanItem } from './pipeline.types';

export const UI_PROTOTYPE_CLASS_LIST = [
  'btn',
  'btn-primary',
  'btn-ghost',
  'card',
  'grid',
  'grid-2',
  'grid-3',
  'table',
  'input',
  'badge',
  'tabs',
  'tab',
  'tab-panel',
  'modal',
  'modal-backdrop',
  'empty',
  'skeleton',
  'stack',
  'row',
  'muted',
] as const;

export const PLACEHOLDER_REGEX =
  /\[[A-Z][^\]]{2,}\]|\bLorem\b|\bDetail item \d+\b|\bTODO\b/i;

export interface ScreenValidationResult {
  valid: boolean;
  cleanedHtml: string;
  reasons: string[];
}

function escHtml(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Strips any external `<script src>`, `<link>`, or inline `<script>`/`<style>` from section markup. */
export function sanitizeUiSectionMarkup(raw: string): string {
  return stripCodeFences(raw)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<link\b[^>]*\/?>/gi, '')
    .trim();
}

/**
 * Validates one generated `<section data-screen="...">` unit against Sections 4.3 & 14.3.
 */
export function validateUiScreen(
  screen: ScreenPlanItem,
  rawHtml: string,
  completion?: Pick<CompleteResult, 'outputCut' | 'promptTruncated'>,
): ScreenValidationResult {
  const reasons: string[] = [];
  if (completion?.outputCut) reasons.push('output_cut');
  if (completion?.promptTruncated) reasons.push('prompt_truncated');

  const cleanedHtml = sanitizeUiSectionMarkup(rawHtml);
  const expectedAttr = `data-screen="${screen.id}"`;
  if (!cleanedHtml.includes(expectedAttr)) {
    reasons.push(`missing ${expectedAttr}`);
  }
  if (cleanedHtml.length < 300) {
    reasons.push(`length ${cleanedHtml.length} < 300`);
  }
  if (PLACEHOLDER_REGEX.test(cleanedHtml)) {
    reasons.push('placeholder_leaked');
  }

  return {
    valid: reasons.length === 0,
    cleanedHtml,
    reasons,
  };
}

/** Returns planned screens that fail validation in `htmlById` (Section 4.3). */
export function missingScreens(
  plan: ScreenPlan,
  htmlById: Record<string, string>,
): ScreenPlanItem[] {
  return plan.screens.filter((s) => {
    const h = htmlById[s.id] ?? '';
    return !validateUiScreen(s, h).valid;
  });
}

/**
 * Wraps validated per-screen `<section>` blocks in the static, self-contained
 * UI prototype HTML shell (tokens + component CSS + nav + ~40-line data-attribute router JS).
 */
export function assembleUiPrototypeShell(
  plan: ScreenPlan,
  screensById: Record<string, string>,
  tokensCss = '',
): string {
  const navLinks = plan.screens
    .map(
      (s, i) =>
        `<a class="nav-item${i === 0 ? ' is-active' : ''}" href="#screen-${escHtml(s.id)}" data-nav="${escHtml(s.id)}">${escHtml(s.title)}</a>`,
    )
    .join('\n        ');

  const sections = plan.screens
    .map((s, i) => {
      const raw = sanitizeUiSectionMarkup(screensById[s.id] ?? '');
      if (raw.includes(`data-screen="${s.id}"`)) {
        return i === 0
          ? raw.replace(/class="([^"]*)"/, 'class="$1 is-active"')
          : raw;
      }
      return `<section data-screen="${escHtml(s.id)}" class="screen${i === 0 ? ' is-active' : ''}">\n  <div class="empty"><h3>${escHtml(s.title)}</h3><p class="muted">${escHtml(s.purpose)}</p></div>\n</section>`;
    })
    .join('\n\n      ');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escHtml(plan.appName)}</title>
  <style id="tokens">
${tokensCss || `:root { --ui-bg:#F8FAFC; --ui-surface:#FFFFFF; --ui-surface-muted:#F1F5F9; --ui-ink:#0F172A; --ui-muted:#475569; --ui-border:#E2E8F0; --ui-accent:#2563EB; --ui-accent-hover:#1D4ED8; --ui-accent-soft:#DBEAFE; --ui-on-accent:#FFFFFF; --ui-radius:10px; --ui-font:system-ui,sans-serif; }`}
  </style>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: var(--ui-font); background: var(--ui-bg); color: var(--ui-ink); line-height: 1.5; }
    .app-shell { min-height: 100vh; display: flex; }
    .app-shell.nav-topbar { flex-direction: column; }
    .app-shell.nav-bottom-tabs { flex-direction: column; padding-bottom: 64px; }
    .app-nav { background: var(--ui-surface); border-right: 1px solid var(--ui-border); padding: 18px 14px; width: 230px; flex-shrink: 0; display: flex; flex-direction: column; gap: 6px; }
    .nav-topbar .app-nav { width: 100%; flex-direction: row; align-items: center; border-right: 0; border-bottom: 1px solid var(--ui-border); padding: 10px 20px; overflow-x: auto; }
    .nav-bottom-tabs .app-nav { position: fixed; bottom: 0; left: 0; right: 0; width: 100%; flex-direction: row; justify-content: space-around; border-right: 0; border-top: 1px solid var(--ui-border); z-index: 50; padding: 8px 12px; }
    .app-brand { font-weight: 700; font-size: 16px; padding: 6px 10px 12px; color: var(--ui-ink); }
    .nav-topbar .app-brand, .nav-bottom-tabs .app-brand { padding: 4px 12px 4px 0; }
    .nav-item { display: block; text-decoration: none; color: var(--ui-muted); padding: 9px 12px; border-radius: 8px; font-size: 14px; font-weight: 500; white-space: nowrap; }
    .nav-item:hover { background: var(--ui-surface-muted); color: var(--ui-ink); }
    .nav-item.is-active { background: var(--ui-accent-soft); color: var(--ui-accent); font-weight: 600; }
    .app-main { flex: 1; min-width: 0; padding: 24px; max-width: 1200px; width: 100%; margin: 0 auto; }
    .screen { display: none; }
    .screen.is-active { display: block; }
    .stack { display: flex; flex-direction: column; gap: 14px; }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 16px; margin-bottom: 18px; }
    .grid-2 { display: grid; grid-template-columns: 2fr 1fr; gap: 16px; margin-bottom: 18px; }
    .grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-bottom: 18px; }
    .card { background: var(--ui-surface); border: 1px solid var(--ui-border); border-radius: var(--ui-radius); padding: 16px; }
    .btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 40px; padding: 8px 14px; border-radius: 8px; border: 1px solid var(--ui-border); background: var(--ui-surface); color: var(--ui-ink); font-size: 14px; font-weight: 600; cursor: pointer; }
    .btn-primary { background: var(--ui-accent); color: var(--ui-on-accent); border-color: var(--ui-accent); }
    .btn-primary:hover { background: var(--ui-accent-hover); }
    .btn-ghost { background: transparent; border-color: transparent; color: var(--ui-muted); }
    .btn-ghost:hover { background: var(--ui-surface-muted); color: var(--ui-ink); }
    .input { width: 100%; min-height: 40px; padding: 8px 12px; border: 1px solid var(--ui-border); border-radius: 8px; font: inherit; font-size: 14px; background: var(--ui-surface); color: var(--ui-ink); }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; background: var(--ui-accent-soft); color: var(--ui-accent); }
    .muted { color: var(--ui-muted); font-size: 13px; }
    .table { width: 100%; border-collapse: collapse; font-size: 14px; }
    .table th, .table td { text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--ui-border); }
    .table th { font-size: 12px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--ui-muted); }
    .tabs { display: flex; gap: 8px; border-bottom: 1px solid var(--ui-border); margin-bottom: 14px; flex-wrap: wrap; }
    .tab { padding: 8px 12px; border: 0; background: transparent; color: var(--ui-muted); font: inherit; font-weight: 600; cursor: pointer; border-bottom: 2px solid transparent; }
    .tab.is-active { color: var(--ui-accent); border-bottom-color: var(--ui-accent); }
    .tab-panel { display: none; }
    .tab-panel.is-active { display: block; }
    .empty { text-align: center; padding: 28px 18px; border: 1px dashed var(--ui-border); border-radius: var(--ui-radius); background: var(--ui-surface-muted); }
    .skeleton { height: 18px; border-radius: 6px; background: linear-gradient(90deg, var(--ui-surface-muted) 25%, var(--ui-border) 50%, var(--ui-surface-muted) 75%); }
    .modal-backdrop { display: none; position: fixed; inset: 0; background: rgba(15, 23, 42, 0.45); align-items: center; justify-content: center; padding: 16px; z-index: 100; }
    .modal-backdrop.is-open { display: flex; }
    .modal { background: var(--ui-surface); border-radius: var(--ui-radius); padding: 20px; max-width: 440px; width: 100%; border: 1px solid var(--ui-border); }
    @media (max-width: 768px) {
      .app-shell { flex-direction: column; }
      .app-nav { width: 100%; flex-direction: row; overflow-x: auto; border-right: 0; border-bottom: 1px solid var(--ui-border); }
      .grid-2, .grid-3 { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <div class="app-shell nav-${escHtml(plan.navigation)}">
    <nav class="app-nav" aria-label="Primary navigation">
      <div class="app-brand">${escHtml(plan.appName)}</div>
      ${navLinks}
    </nav>
    <main class="app-main">
      ${sections}
    </main>
  </div>
  <script>
    (function () {
      var screens = Array.from(document.querySelectorAll('[data-screen]'));
      var navs = Array.from(document.querySelectorAll('[data-nav]'));
      function showScreen(id) {
        var target = screens.find(function (s) { return s.getAttribute('data-screen') === id; }) || screens[0];
        if (!target) return;
        var activeId = target.getAttribute('data-screen');
        screens.forEach(function (s) { s.classList.toggle('is-active', s === target); });
        navs.forEach(function (n) { n.classList.toggle('is-active', n.getAttribute('data-nav') === activeId); });
      }
      function syncHash() {
        var id = (location.hash || '').replace(/^#screen-/, '');
        showScreen(id);
      }
      window.addEventListener('hashchange', syncHash);
      syncHash();

      document.addEventListener('click', function (e) {
        var anchor = e.target.closest('a');
        if (anchor) {
          var href = anchor.getAttribute('href') || '';
          if (href.indexOf('#screen-') !== 0) {
            e.preventDefault();
            var maybeId = href.replace(/^[#/]+/, '');
            if (maybeId && screens.some(function (s) { return s.getAttribute('data-screen') === maybeId; })) {
              location.hash = '#screen-' + maybeId;
            }
          }
        }
        var tabBtn = e.target.closest('[data-tab]');
        if (tabBtn) {
          var tabId = tabBtn.getAttribute('data-tab');
          var scope = tabBtn.closest('[data-screen]') || document;
          scope.querySelectorAll('[data-tab]').forEach(function (t) { t.classList.toggle('is-active', t === tabBtn); });
          scope.querySelectorAll('[data-tab-panel]').forEach(function (p) {
            p.classList.toggle('is-active', p.getAttribute('data-tab-panel') === tabId);
          });
        }
        var openBtn = e.target.closest('[data-open]');
        if (openBtn) {
          var modal = document.getElementById(openBtn.getAttribute('data-open'));
          if (modal) modal.classList.add('is-open');
        }
        var closeBtn = e.target.closest('[data-close]');
        if (closeBtn) {
          var backdrop = closeBtn.closest('.modal-backdrop');
          if (backdrop) backdrop.classList.remove('is-open');
        }
      });

      document.addEventListener('submit', function (e) {
        e.preventDefault();
      });

      document.addEventListener('input', function (e) {
        var input = e.target.closest('[data-filter]');
        if (!input) return;
        var selector = input.getAttribute('data-filter');
        var q = input.value.toLowerCase().trim();
        var scope = input.closest('[data-screen]') || document;
        scope.querySelectorAll(selector).forEach(function (el) {
          el.style.display = !q || el.textContent.toLowerCase().includes(q) ? '' : 'none';
        });
      });
    })();
  </script>
</body>
</html>`;
}
