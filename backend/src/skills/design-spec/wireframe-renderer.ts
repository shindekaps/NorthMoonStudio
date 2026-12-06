export interface WireframeCard {
  title?: string;
  text: string;
}

export interface WireframeSpec {
  variant?: 'sidebar' | 'topnav' | 'bottom-tabs';
  brand: string;
  primaryAction?: string;
  nav?: string[];
  activeNav?: number;
  topbar?: string[];
  cards?: WireframeCard[];
  footer?: string;
  panel?: {
    title?: string;
    cards?: string[];
  };
  mobile?: {
    title?: string;
    cards?: WireframeCard[];
    footer?: string;
  };
  modal?: {
    title: string;
    body: string;
    cancel?: string;
    confirm?: string;
  };
}

function esc(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Renders malformed-proof, placeholder-free HTML wireframes from structured JSON
 * matching the `.wf-*` classes defined in `templates/document.html`.
 */
export function renderWireframe(spec: WireframeSpec): string {
  const variant = spec.variant ?? 'sidebar';
  const desktopClass =
    variant === 'topnav' ? 'wf-desktop wf-topnav' : 'wf-desktop';
  const navItems = Array.isArray(spec.nav) ? spec.nav : [];
  const activeIdx =
    typeof spec.activeNav === 'number' && spec.activeNav >= 0
      ? spec.activeNav
      : 0;
  const topbarItems = Array.isArray(spec.topbar) ? spec.topbar : [];
  const cards = Array.isArray(spec.cards) ? spec.cards : [];

  const sidebarHtml =
    navItems.length > 0 || spec.primaryAction
      ? `<aside class="wf-sidebar">
      <div class="wf-brand">${esc(spec.brand)}</div>${
          spec.primaryAction
            ? `\n      <div class="wf-btn-primary">${esc(spec.primaryAction)}</div>`
            : ''
        }${navItems
          .map(
            (item, idx) =>
              `\n      <div class="wf-nav-item${idx === activeIdx ? ' wf-active' : ''}">${esc(item)}</div>`,
          )
          .join('')}
    </aside>`
      : '';

  const topbarHtml =
    topbarItems.length > 0
      ? `<div class="wf-topbar">${topbarItems
          .map((t) => `<span>${esc(t)}</span>`)
          .join('')}</div>`
      : '';

  const cardsHtml = cards
    .map((c) => {
      const title = c.title ? `<strong>${esc(c.title)}</strong><br/>` : '';
      return `<div class="wf-card">${title}${esc(c.text)}</div>`;
    })
    .join('\n        ');

  const footerHtml = spec.footer
    ? `\n      <div class="wf-footer-bar">${esc(spec.footer)}</div>`
    : '';

  const panelHtml = spec.panel
    ? `\n    <aside class="wf-panel">
      <div class="wf-panel-title">${esc(spec.panel.title || 'Details')}</div>${(spec.panel.cards || [])
        .map((c) => `\n      <div class="wf-card">${esc(c)}</div>`)
        .join('')}
    </aside>`
    : '';

  const desktopHtml = `<div class="${desktopClass}">
    ${sidebarHtml}
    <div class="wf-main">
      ${topbarHtml}
      <div class="wf-content">
        ${cardsHtml}
      </div>${footerHtml}
    </div>${panelHtml}
  </div>`;

  if (!spec.mobile && !spec.modal) {
    return desktopHtml;
  }

  const mobileCards = spec.mobile?.cards ?? cards.slice(0, 2);
  const mobileHtml = spec.mobile
    ? `<div class="wf-mobile">
      <div class="wf-topbar"><span>&#9776;</span><strong>${esc(spec.mobile.title || spec.brand)}</strong><span>+</span></div>
      <div class="wf-content">
        ${mobileCards
          .map((c) => {
            const title = c.title ? `<strong>${esc(c.title)}</strong><br/>` : '';
            return `<div class="wf-card">${title}${esc(c.text)}</div>`;
          })
          .join('\n        ')}
      </div>
      <div class="wf-footer-bar">${esc(spec.mobile.footer || spec.footer || 'Home · Search · Settings')}</div>
    </div>`
    : '<div></div>';

  const modalHtml = spec.modal
    ? `<div class="wf-modal">
      <div class="wf-modal-title">${esc(spec.modal.title)}</div>
      <p class="wf-modal-body">${esc(spec.modal.body)}</p>
      <div class="wf-modal-actions">
        <span class="wf-btn-sec">${esc(spec.modal.cancel || 'Cancel')}</span>
        <span class="wf-btn-primary">${esc(spec.modal.confirm || 'Confirm')}</span>
      </div>
    </div>`
    : '<div></div>';

  return `${desktopHtml}
  <div class="wf-row">
    ${mobileHtml}
    ${modalHtml}
  </div>`;
}
