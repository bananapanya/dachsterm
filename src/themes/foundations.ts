import type { Foundations } from './contract';
export const foundations: Foundations = {
  space: {
    hair: '1px',
    xxs: '2px',
    xs: '4px',
    xsPlus: '6px',
    sm: '8px',
    smPlus: '10px',
    md: '12px',
    lg: '16px',
    lgPlus: '20px',
    xl: '24px',
    xxl: '32px',
    xxxl: '40px',
  },
  font: {
    ui: "'Segoe UI', -apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif",
    // Menlo is on every Mac. SF Mono is not installed for other apps, and a bare `monospace` in
    // WebKit is Courier. The Korean faces are for the glyphs the Latin ones do not have.
    mono: "'Cascadia Code', ui-monospace, Menlo, Consolas, 'Apple SD Gothic Neo', 'Malgun Gothic', monospace",
    micro: '9px',
    tiny: '10px',
    caption: '12px',
    small: '13px',
    body: '14px',
    heading: '16px',
    large: '18px',
    display: '22px',
    title: '28px',
    hero: '42px',
    weightNormal: '400',
    // Segoe UI draws 500 as semibold and Malgun Gothic as regular, so a mixed line came out uneven.
    weightMedium: '600',
    weightSemibold: '600',
    weightBold: '700',
    leadingNone: '1',
    leadingTight: '1.35',
    leadingNormal: '1.5',
    leadingRelaxed: '1.6',
    leadingLoose: '1.8',
    trackingTighter: '-1px',
    trackingTight: '-0.5px',
    trackingWide: '0.5px',
    trackingWider: '1.5px',
  },
  radius: { xs: '3px', small: '6px', medium: '10px', large: '16px', full: '999px' },
  borderWidth: { default: '1px', focus: '2px', frameTop: '1px', frameBottom: '1px' },
  shadow: {
    panel: '0 4px 20px var(--color-overlay-backdrop)',
    popup: '0 6px 18px var(--color-overlay-backdrop)',
  },
  motion: { fast: '140ms' },
  layer: {
    raised: '1',
    handle: '2',
    divider: '3',
    dropPreview: '4',
    paneOverlay: '5',
    paneSearch: '6',
    paneFlash: '7',
    skipLink: '10',
    drawerBackdrop: '11',
    drawer: '12',
    dropdown: '20',
    popover: '30',
    hoverCard: '90',
    contextMenu: '100',
    tooltip: '110',
  },
};

/** Terminal-styled chrome: the terminal's own typeface throughout, with tighter corners. */
export const monoFoundations: Foundations = {
  ...foundations,
  font: { ...foundations.font, ui: foundations.font.mono },
  radius: { xs: '2px', small: '3px', medium: '6px', large: '8px', full: '999px' },
};

/**
 * Pixel-art chrome. The bitmap faces are drawn on a 12px grid, so text sizes are multiples of it
 * (18px is sharp at 2x) and spacing between letters stays on whole pixels. Corners are square,
 * outlines are two pixels, the line under the title bar three times that, and shadows are a solid offset block in the accent color, a second
 * color under the outline as in a sprite. The system fonts follow for the
 * glyphs the bitmap faces lack.
 */
export const pixelFoundations: Foundations = {
  ...foundations,
  font: {
    ...foundations.font,
    ui: `Galmuri11, ${foundations.font.ui}`,
    mono: `GalmuriMono11, ${foundations.font.mono}`,
    caption: '12px',
    small: '12px',
    body: '12px',
    heading: '18px',
    large: '18px',
    display: '24px',
    title: '24px',
    hero: '36px',
    // The family has a regular and a bold face. Anything between would be smeared by the browser.
    weightMedium: '700',
    weightSemibold: '700',
    trackingTighter: '0px',
    trackingTight: '0px',
    trackingWide: '1px',
    trackingWider: '2px',
  },
  radius: { xs: '0px', small: '0px', medium: '0px', large: '0px', full: '0px' },
  borderWidth: { default: '2px', focus: '2px', frameTop: '6px', frameBottom: '2px' },
  shadow: {
    panel: '4px 4px 0 var(--color-action-accent)',
    popup: '4px 4px 0 var(--color-action-accent)',
  },
  motion: { fast: '0ms' },
};
