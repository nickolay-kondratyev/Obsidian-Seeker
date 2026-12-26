/**
 * False for the mousemove that Chromium also sends when content appears under a pointer that rests.
 * WHY: hovering selects a result, and a redraw must not change what Enter opens.
 */
export function pointerMoved(e: MouseEvent): boolean {
    return e.movementX !== 0 || e.movementY !== 0;
}
