/** Move the reflection on the control under the pointer, without repainting the terminal. */
export function trackGlassHighlight() {
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0;
  let last: HTMLElement | null = null;
  function move(event: PointerEvent) {
    if (event.pointerType === 'touch' || reducedMotion.matches) return;
    const surface =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('.toolbar, .session-tab.selected, .command-palette')
        : null;
    cancelAnimationFrame(frame);
    if (last !== surface) last?.style.removeProperty('--reflection-x');
    last = surface;
    if (!surface) return;
    frame = requestAnimationFrame(() => {
      const box = surface.getBoundingClientRect();
      if (box.width)
        surface.style.setProperty(
          '--reflection-x',
          100 * (1 - (event.clientX - box.left) / box.width) + '%',
        );
    });
  }
  document.addEventListener('pointermove', move, { passive: true });
  return () => {
    document.removeEventListener('pointermove', move);
    cancelAnimationFrame(frame);
    last?.style.removeProperty('--reflection-x');
  };
}
