import { describe, expect, it } from 'vitest';
import {
  adjustLightnessForContrast,
  contrast,
  deriveColorSystem,
  renderMotionDefaultsSection,
  renderSpacingAndZIndexSection,
  renderTypeScaleSkeleton,
} from './color-contrast';
import { renderWireframe } from './wireframe-renderer';

describe('design-spec deterministic helpers', () => {
  it('computes WCAG contrast accurately and auto-adjusts failing pairs to AA', () => {
    expect(contrast('#000000', '#FFFFFF')).toBe(21);
    expect(contrast('#FFFFFF', '#FFFFFF')).toBe(1);

    // Light grey on white fails AA (4.5), adjusted color must pass
    const failing = '#B8B8B8';
    expect(contrast(failing, '#FFFFFF')).toBeLessThan(4.5);
    const fixed = adjustLightnessForContrast(failing, '#FFFFFF', 4.5);
    expect(contrast(fixed, '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
  });

  it('derives an AA-compliant light/dark color system and token CSS', () => {
    const sys = deriveColorSystem({
      paperLight: '#F7F8FA',
      paperDark: '#0E141B',
      inkLight: '#444444',
      inkDark: '#999999',
      accentLight: '#38BDF8', // too light on white -> auto-darkened
      accentDark: '#1E3A8A',  // too dark on dark -> auto-lightened
    });

    expect(sys.contrastChecks.every((c) => c.aaPass)).toBe(true);
    expect(sys.contrastTableHtml).toContain('<table class="spec-table">');
    expect(sys.colorTokensTableHtml).toContain('--color-accent-hover');
    expect(sys.swatchStripHtml).toContain('<div class="swatch-row">');
    expect(sys.implementationTokensCss).toContain('light-dark(');
    expect(sys.documentThemeCss).toContain('--spec-accent:');
  });

  it('renders static spacing, z-index, motion, and type scale sections', () => {
    expect(renderSpacingAndZIndexSection()).toContain('--space-4');
    expect(renderSpacingAndZIndexSection()).toContain('--z-modal');
    expect(renderMotionDefaultsSection()).toContain('prefers-reduced-motion');
    expect(renderTypeScaleSkeleton(16, 1.25)).toContain('20 px');
  });

  it('renders sidebar and topnav wireframes with escaped text and optional panel', () => {
    const sidebarHtml = renderWireframe({
      variant: 'sidebar',
      brand: 'Acme <App>',
      primaryAction: 'New task',
      nav: ['Today', 'Projects', 'Reports'],
      activeNav: 0,
      topbar: ['Today', 'Search'],
      cards: [{ title: 'Task list', text: 'Grouped by due date' }],
      footer: 'Add a task...',
      panel: { title: 'Details', cards: ['Notes', 'Attachments'] },
      mobile: { title: 'Acme', footer: 'Home · Tasks' },
      modal: {
        title: 'Delete task?',
        body: 'This cannot be undone.',
        cancel: 'Cancel',
        confirm: 'Delete',
      },
    });

    expect(sidebarHtml).toContain('<div class="wf-desktop">');
    expect(sidebarHtml).toContain('Acme &lt;App&gt;');
    expect(sidebarHtml).toContain('wf-nav-item wf-active');
    expect(sidebarHtml).toContain('<aside class="wf-panel">');
    expect(sidebarHtml).toContain('<div class="wf-mobile">');
    expect(sidebarHtml).toContain('<div class="wf-modal">');

    const topnavNoPanel = renderWireframe({
      variant: 'topnav',
      brand: 'Pulse',
      nav: ['Overview', 'Workouts'],
      cards: [{ text: 'Weekly summary' }],
    });
    expect(topnavNoPanel).toContain('class="wf-desktop wf-topnav"');
    expect(topnavNoPanel).not.toContain('<aside class="wf-panel">');
  });
});
