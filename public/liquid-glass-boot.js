import { initLiquidGlass } from '/liquid-glass.js';

const isDark = () => {
  const t = document.documentElement.dataset.theme;
  if (t === 'dark') return true;
  if (t === 'light') return false;
  return Boolean(window.matchMedia?.('(prefers-color-scheme: dark)')?.matches);
};

initLiquidGlass({
  isActive: () => document.documentElement.dataset.design !== 'classic',
  isDark,
  rules: [
    {
      selector: '.menu, .plus-pop, .rpick, .modal-card, .sheet-card, #toast',
      profile: 'pop',
    },
    {
      selector: '.top > .brand, .onb-top > .brand, .top > .nav-back, .top > .ico-btn, .top > .pill, .onb-top > .pill, .pill, .ico-btn, .scroll-down, .btn.line, .rchip, .kbtn:not(.ghost)',
      profile: 'pill',
    },
    {
      selector: '.top > .who, .top > .top-acts, .capsule, .pin-strip, .ritual-strip, .inv-strip, .repbar, .panel, .recbar, .ludo-dock, .ludo-pcard:not(.on), .seg, .home-acts',
      profile: 'bar',
    },
  ],
});
