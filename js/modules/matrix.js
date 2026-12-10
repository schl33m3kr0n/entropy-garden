import {
    canvas,
    ctx,
    perf,
    animatePanopticon,
    syncPanopticonRainbow,
    usesIosCipherGlyphs,
    usesLiteCipherWheelPaint,
    usesWhiteCipherWheelPaint,
    cipherWheelFlatRgba,
    panopticonEl,
    syncGodModeTriangleSize,
} from '../core/shared.js';
import { syncGodTitleGradient } from '../core/god-title.js';
import {
    isEmptyWheelGlyph,
    pickCipherChar,
    populateEmptyWheelGlyphs,
} from '../cipher/wheel-fill.js';
import {
    applyCaesarDecoderRings,
    clearCaesarDecoderRings,
    getCaesarDecoderWheels,
    getCaesarPairIndices,
    resetCaesarPairCache,
    rotateCaesarCipherRing,
} from '../cipher/cipher-rings.js';
import {
    time,
    isCorrupted,
    fontSize,
    cellSize,
    canvasDpr,
    gardenLoopActive,
    gardenHasStarted,
    gardenAnimId,
    matrixFrameCount,
    isSingularityActive,
    setGardenLoopActive,
    setGardenAnimId,
    setMatrixFrameCount,
    incrementMatrixFrameCount,
    setNeedsFullRedraw,
    addTime,
    setCanvasMetrics,
} from '../core/state.js';

// --- CONCENTRIC CIPHER WHEEL MATRIX ---
let wheels = [];
let visibleRingCount = 0;
let matrixFilled = false;
let viewW = 0;
let viewH = 0;

function rebuildCipherGlyphsAfterFontsReady() {
    try {
        if (!wheels.length) return;
        fillEmptyWheelGlyphs();
        setNeedsFullRedraw(true);
    } catch (err) {
        console.warn('[Entropy Garden] cipher glyph rebuild skipped', err);
    }
}

if (document.fonts?.ready) {
    document.fonts.ready
        .then(() => rebuildCipherGlyphsAfterFontsReady())
        .catch(() => {});
}

function randomChar() {
    return pickCipherChar(usesIosCipherGlyphs());
}

function randomIosGlyphColor() {
    if (isCorrupted) {
        return `rgba(255, 0, 85, ${0.42 + Math.random() * 0.38})`;
    }
    const hue = Math.floor(Math.random() * 360);
    return `hsla(${hue}, 95%, ${52 + Math.random() * 12}%, ${0.5 + Math.random() * 0.32})`;
}

function initWheelGlyphColors(wheel) {
    if (!usesIosCipherGlyphs()) return;
    wheel.glyphColors = Array.from({ length: wheel.charCount }, randomIosGlyphColor);
}

function refreshWheelGlyphColor(wheel, index) {
    if (!usesIosCipherGlyphs()) return;
    if (!wheel.glyphColors) {
        wheel.glyphColors = Array.from({ length: wheel.charCount }, randomIosGlyphColor);
        return;
    }
    wheel.glyphColors[index] = randomIosGlyphColor();
}

function repairWheelGlyph(wheel, index) {
    if (!isEmptyWheelGlyph(wheel.glyphs[index])) return;
    wheel.glyphs[index] = randomChar();
    refreshWheelGlyphColor(wheel, index);
}

function fillEmptyWheelGlyphs() {
    if (!wheels.length) return;
    populateEmptyWheelGlyphs(wheels, randomChar, cipherWheelFont(), {
        skipHintWheels: true,
        skipCipherRings: true,
        onAssign: (wheel, index) => refreshWheelGlyphColor(wheel, index),
    });
}

function cipherWheelFont() {
    const arabic = '"Geeza Pro", "Noto Sans Arabic", "Arial Unicode MS"';
    const tibetan = '"Kailasa", "Noto Sans Tibetan", "Tibetan Machine Uni"';
    const kannada = '"Kannada Sangam MN", "Noto Sans Kannada", "Tunga"';
    if (usesIosCipherGlyphs()) {
        return `${fontSize}px Avenir, ${arabic}, ${tibetan}, ${kannada}, -apple-system, BlinkMacSystemFont, sans-serif`;
    }
    return `${fontSize}px ${arabic}, ${tibetan}, ${kannada}, monospace, sans-serif`;
}

function buildWheels() {
    wheels = [];
    resetCaesarPairCache();
    const maxRadius = Math.hypot(viewW, viewH) / 2 + cellSize;
    const charBand = cellSize * (perf.isMobile ? 1.15 : 1.25);
    const channel = cellSize * (perf.isMobile ? 0.5 : 0.65);
    let charRadius = cellSize * (perf.isMobile ? 2 : 2.2);

    let ringIndex = 0;
    const maxRings = perf.maxCipherRings;
    while (charRadius < maxRadius) {
        if (maxRings != null && ringIndex >= maxRings) break;
        const circumference = 2 * Math.PI * charRadius;
        const charCount = Math.max(
            perf.isMobile ? 10 : 12,
            Math.floor(circumference / cellSize)
        );

        const wheel = {
            charRadius,
            charCount,
            glyphs: Array.from({ length: charCount }, () => randomChar()),
            glyphColors: null,
            angle: Math.random() * Math.PI * 2,
            cycleCounter: 0,
            cycleEvery: (perf.isMobile ? 14 : 8) + ringIndex * 2,
            spinSpeed: (ringIndex % 2 === 0 ? 1 : -1)
                * (0.00045 + ringIndex * 0.00008)
                * (perf.prefersReducedMotion ? 0 : 1),
            burstSpeed: 0,
            burstUntil: 0,
            direction: ringIndex % 2 === 0 ? 1 : -1,
            ringIndex,
        };
        initWheelGlyphColors(wheel);
        wheels.push(wheel);

        charRadius += charBand + channel;
        ringIndex++;
    }

    if (globalThis.EntropyCipherHint?.shouldShowRingHint?.()) {
        globalThis.EntropyCipherHint.applyToWheels(wheels, perf, randomChar);
    }

    if ((globalThis.getCipherStage?.() ?? 0) >= 1) {
        refreshCaesarCipherRings();
    }

    fillEmptyWheelGlyphs();
}

function cycleGlyphs(wheel) {
    if (wheel.isHintWheel || wheel.isCipherRing) return;
    const swaps = perf.prefersReducedMotion
        ? 1
        : (perf.isMobile ? 1 : 2 + Math.floor(Math.random() * 2));
    for (let s = 0; s < swaps; s++) {
        const idx = Math.floor(Math.random() * wheel.charCount);
        wheel.glyphs[idx] = randomChar();
        refreshWheelGlyphColor(wheel, idx);
        repairWheelGlyph(wheel, idx);
    }
}

function maybeDecoderBurst(wheel) {
    if (wheel.isHintWheel || wheel.isCipherRing) return;
    if (perf.prefersReducedMotion || Math.random() > 0.004) return;
    wheel.burstSpeed = wheel.direction * 0.012;
    wheel.burstUntil = matrixFrameCount + 10 + Math.floor(Math.random() * 14);
}

function updateWheels() {
    for (let r = 0; r < visibleRingCount; r++) {
        const wheel = wheels[r];
        if (!wheel) continue;

        let speed = wheel.spinSpeed;
        if (matrixFrameCount < wheel.burstUntil) {
            speed += wheel.burstSpeed;
        } else {
            wheel.burstSpeed = 0;
            maybeDecoderBurst(wheel);
        }

        wheel.angle += speed;

        wheel.cycleCounter++;
        if (wheel.cycleCounter >= wheel.cycleEvery) {
            wheel.cycleCounter = 0;
            cycleGlyphs(wheel);
        }
    }
}

let wheelGradientCache = { key: '', stroke: null, fill: null };

/** Clock hands drawn on the innermost cipher ring (sun/moon/star). */
const clockHandImages = {
    sun: null,
    moon: null,
    star: null,
};
let clockHandsLoading = false;
let clockScratch = null;

function ensureClockHandImages() {
    if (clockHandsLoading) return;
    clockHandsLoading = true;
    const load = (key, src) => {
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => { clockHandImages[key] = img; setNeedsFullRedraw(true); };
        img.onerror = () => { clockHandImages[key] = null; };
        img.src = src;
    };
    load('sun', 'assets/icons/sun.svg?v=square-1');
    load('moon', 'assets/icons/moon.svg?v=square-1');
    load('star', 'assets/icons/star.svg?v=square-1');
}

function getClockScratch(pixelSize) {
    const px = Math.max(8, Math.ceil(pixelSize));
    if (!clockScratch || clockScratch.width !== px || clockScratch.height !== px) {
        clockScratch = document.createElement('canvas');
        clockScratch.width = px;
        clockScratch.height = px;
    }
    return clockScratch;
}

function fillClockConic(sctx, gcx, gcy, alpha) {
    const g = sctx.createConicGradient(-Math.PI * 0.5, gcx, gcy);
    if (isCorrupted) {
        g.addColorStop(0, `rgba(255, 0, 85, ${alpha})`);
        g.addColorStop(1, `rgba(255, 0, 85, ${alpha})`);
    } else {
        const hues = [0, 60, 120, 180, 240, 300, 360];
        for (let i = 0; i < hues.length; i++) {
            g.addColorStop(i / (hues.length - 1), `hsla(${hues[i]}, 100%, 55%, ${alpha})`);
        }
    }
    sctx.fillStyle = g;
}

/** Paint a white silhouette with the same conic/lite fill as cipher glyphs. */
function drawClockHandSymbol(img, angleDeg, radius, size, cx, cy) {
    if (!img?.complete || !(img.naturalWidth > 0)) return;

    // CSS 0° = 12 o'clock; canvas 0° = 3 o'clock
    const rad = (angleDeg - 90) * (Math.PI / 180);
    const x = cx + Math.cos(rad) * radius;
    const y = cy + Math.sin(rad) * radius;
    const s = Math.max(8, size);
    const dpr = Math.max(1, canvasDpr || 1);
    const scratch = getClockScratch(s * dpr);
    const sctx = scratch.getContext('2d');
    sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    sctx.globalCompositeOperation = 'source-over';
    sctx.clearRect(0, 0, s, s);
    sctx.drawImage(img, 0, 0, s, s);
    sctx.globalCompositeOperation = 'source-in';

    if (usesLiteCipherWheelPaint() || usesWhiteCipherWheelPaint()) {
        sctx.fillStyle = cipherWheelFlatRgba(0.95, { corrupted: isCorrupted });
    } else {
        // Place the wheel conic origin so this glyph samples the same hue as neighbors
        const gcx = s / 2 - Math.cos(rad) * radius;
        const gcy = s / 2 - Math.sin(rad) * radius;
        fillClockConic(sctx, gcx, gcy, 0.95);
    }
    sctx.fillRect(0, 0, s, s);
    ctx.drawImage(scratch, x - s / 2, y - s / 2, s, s);
}

/** Local-time clock angles — 12 o'clock = 0deg, clockwise (kept local to avoid import cycles). */
function cipherClockAngles(now = new Date()) {
    const hours = now.getHours() % 12;
    const minutes = now.getMinutes();
    const seconds = now.getSeconds() + now.getMilliseconds() / 1000;
    return {
        hourAngle: hours * 30 + minutes * 0.5 + seconds * (0.5 / 60),
        minuteAngle: minutes * 6 + seconds * 0.1,
        secondAngle: seconds * 6,
    };
}

/** Radius of the innermost drawn circle stroke (channel between wheel 0 and 1). */
function getInnermostCircleBoundaryRadius() {
    const inner = wheels[0];
    if (!inner) return 0;

    // Prefer the actual channel ring between the first two wheels — that's the
    // innermost geometric circle boundary painted by drawChannelRings().
    const next = wheels[1];
    if (next && visibleRingCount >= 2) {
        return (inner.charRadius + next.charRadius) * 0.5;
    }

    // Before the second ring appears, estimate that same mid-channel radius.
    const charBand = cellSize * (perf.isMobile ? 1.15 : 1.25);
    const channel = cellSize * (perf.isMobile ? 0.5 : 0.65);
    return inner.charRadius + (charBand + channel) * 0.5;
}

function drawCipherClockHands(cx, cy) {
    if (!wheels.length || visibleRingCount < 1) return;
    ensureClockHandImages();

    const radius = getInnermostCircleBoundaryRadius();
    if (!(radius > 0)) return;

    const { hourAngle, minuteAngle, secondAngle } = cipherClockAngles();
    const base = Math.max(14, Math.min(22, Math.round(cellSize * 0.7)));

    // Draw largest to smallest so the star (seconds) sits on top
    drawClockHandSymbol(clockHandImages.sun, hourAngle, radius, base, cx, cy);
    drawClockHandSymbol(clockHandImages.moon, minuteAngle, radius, Math.round(base * 0.95), cx, cy);
    drawClockHandSymbol(clockHandImages.star, secondAngle, radius, Math.round(base * 0.82), cx, cy);
}

function wheelConicGradient(cx, cy, alpha) {
    const key = `${Math.round(cx)}|${Math.round(cy)}|${alpha}|${isCorrupted ? 1 : 0}`;
    const slot = alpha < 0.2 ? 'stroke' : 'fill';
    if (wheelGradientCache.key === key && wheelGradientCache[slot]) {
        return wheelGradientCache[slot];
    }

    const g = ctx.createConicGradient(-Math.PI * 0.5, cx, cy);
    if (isCorrupted) {
        g.addColorStop(0, `rgba(255, 0, 85, ${alpha})`);
        g.addColorStop(1, `rgba(255, 0, 85, ${alpha})`);
    } else {
        const hues = [0, 60, 120, 180, 240, 300, 360];
        for (let i = 0; i < hues.length; i++) {
            g.addColorStop(i / (hues.length - 1), `hsla(${hues[i]}, 100%, 55%, ${alpha})`);
        }
    }
    wheelGradientCache.key = key;
    wheelGradientCache[slot] = g;
    return g;
}

function drawChannelRings(cx, cy) {
    ctx.lineCap = 'round';
    ctx.strokeStyle = (usesLiteCipherWheelPaint() || usesWhiteCipherWheelPaint())
        ? cipherWheelFlatRgba(0.16, { corrupted: isCorrupted })
        : wheelConicGradient(cx, cy, 0.16);
    ctx.lineWidth = perf.isMobile ? 1 : 1.25;

    for (let r = 0; r < visibleRingCount - 1; r++) {
        const inner = wheels[r];
        const outer = wheels[r + 1];
        if (!inner || !outer) continue;

        const midRadius = (inner.charRadius + outer.charRadius) * 0.5;
        ctx.beginPath();
        ctx.arc(cx, cy, midRadius, 0, Math.PI * 2);
        ctx.stroke();
    }
}

function drawCipherWheels(cx, cy) {
    ctx.clearRect(0, 0, viewW, viewH);
    ctx.font = cipherWheelFont();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    drawChannelRings(cx, cy);

    const perGlyphIosColors = usesIosCipherGlyphs();
    if (!perGlyphIosColors) {
        ctx.fillStyle = (usesLiteCipherWheelPaint() || usesWhiteCipherWheelPaint())
            ? cipherWheelFlatRgba(0.24, { corrupted: isCorrupted })
            : wheelConicGradient(cx, cy, 0.24);
    }

    const fastGlyphs = perf.liteGfx && !perf.prefersReducedMotion;

    for (let r = 0; r < visibleRingCount; r++) {
        const wheel = wheels[r];
        if (!wheel) continue;

        const slot = (Math.PI * 2) / wheel.charCount;
        for (let i = 0; i < wheel.charCount; i++) {
            const theta = wheel.angle + i * slot;
            const x = cx + Math.cos(theta) * wheel.charRadius;
            const y = cy + Math.sin(theta) * wheel.charRadius;

            if (x < -cellSize || x > viewW + cellSize || y < -cellSize || y > viewH + cellSize) {
                continue;
            }

            if (perGlyphIosColors) {
                ctx.fillStyle = wheel.glyphColors?.[i] ?? randomIosGlyphColor();
            }

            if (fastGlyphs) {
                ctx.setTransform(canvasDpr, 0, 0, canvasDpr, x * canvasDpr, y * canvasDpr);
                ctx.fillText(wheel.glyphs[i], 0, 0);
            } else {
                ctx.fillText(wheel.glyphs[i], x, y);
            }
        }
    }

    if (fastGlyphs) {
        ctx.setTransform(canvasDpr, 0, 0, canvasDpr, 0, 0);
    }

    drawCipherClockHands(cx, cy);

    syncGodModeTriangleSize();

    setNeedsFullRedraw(false);
}

let cachedCipherCenter = null;

// The eye enters with a 1.5s transform transition (translate offset +72px).
// Until that transition settles, re-measure the center every frame instead of
// caching, or the wheels lock onto the eye's mid-flight position.
let eyeSettled = false;
let eyeSettleTimer = null;

function markEyeSettled() {
    if (eyeSettled) return;
    eyeSettled = true;
    if (eyeSettleTimer !== null) {
        clearTimeout(eyeSettleTimer);
        eyeSettleTimer = null;
    }
    invalidateCipherWheelCenter();
    setNeedsFullRedraw(true);
}

// Pong moves the eye via top/left/width/height (eye-move-anim), never
// transform — so filtering on propertyName keeps this entrance-only.
panopticonEl?.addEventListener('transitionend', (event) => {
    if (event.target !== panopticonEl) return;
    if (event.propertyName !== 'transform') return;
    markEyeSettled();
});

/** Reduced motion applies the final transform without a transition — no
 * transitionend fires, so fall back to a timer once the loop starts. */
function armEyeSettleFallback() {
    if (eyeSettled || eyeSettleTimer !== null) return;
    eyeSettleTimer = setTimeout(markEyeSettled, 2200);
}

export function invalidateCipherWheelCenter() {
    cachedCipherCenter = null;
}

function getCipherWheelCenter() {
    if (cachedCipherCenter) return cachedCipherCenter;

    let center = null;
    const eyeRect = panopticonEl?.getBoundingClientRect();
    const canvasRect = canvas?.getBoundingClientRect();
    if (eyeRect?.width > 0 && eyeRect.height > 0 && canvasRect) {
        center = {
            cx: eyeRect.left + eyeRect.width * 0.5 - canvasRect.left,
            cy: eyeRect.top + eyeRect.height * 0.5 - canvasRect.top,
        };
    } else {
        center = { cx: viewW * 0.5, cy: viewH * 0.5 };
    }

    if (eyeSettled) cachedCipherCenter = center;
    return center;
}

function animateMatrix() {
    if (!ctx) return;

    const { cx, cy } = getCipherWheelCenter();

    if (!matrixFilled) {
        const revealEvery = perf.isIOS ? 3 : (perf.liteGfx ? 6 : (perf.isMobile ? 4 : 2));
        if (matrixFrameCount % revealEvery === 0 && visibleRingCount < wheels.length) {
            visibleRingCount++;
        }
        if (visibleRingCount >= wheels.length) matrixFilled = true;
        drawCipherWheels(cx, cy);
        return;
    }

    updateWheels();
    drawCipherWheels(cx, cy);
}

let iosLockedViewW = 0;
let iosLockedViewH = 0;

// Viewport the current wheels were built for — used to tell Safari chrome
// reflow (URL bar / tab bar show-hide) apart from a real layout change.
let wheelsBuiltW = 0;
let wheelsBuiltH = 0;
let wheelsBuiltCellSize = 0;
const CHROME_REFLOW_MAX_RATIO = 0.25;
const WIDTH_JITTER_PX = 16;

/**
 * True when the existing wheels can be kept: cell size matches, width only
 * jittered, and height moved by less than a quarter of the height they were
 * built for. iOS Safari changes innerHeight (and sometimes innerWidth by 1px)
 * every time its toolbar collapses/expands; rebuilding the rings there wipes
 * the canvas and looks like a page refresh.
 */
export function canKeepWheelsForViewport(width, height, cellSizePx) {
    if (!wheels.length || !wheelsBuiltH) return false;
    if (cellSizePx !== wheelsBuiltCellSize) return false;
    if (Math.abs(width - wheelsBuiltW) > WIDTH_JITTER_PX) return false;
    return Math.abs(height - wheelsBuiltH) <= wheelsBuiltH * CHROME_REFLOW_MAX_RATIO;
}

function isIosKeyboardOpen() {
    if (!perf.isIOS || !iosLockedViewH) return false;
    const vv = window.visualViewport;
    if (!vv) return false;
    return vv.height < iosLockedViewH * 0.85;
}

function resetIosViewportLock() {
    iosLockedViewW = 0;
    iosLockedViewH = 0;
    // Orientation flip is a real layout change — force the next resize to rebuild.
    wheelsBuiltW = 0;
    wheelsBuiltH = 0;
}

function updateIosViewportLock() {
    if (!perf.isIOS) return;
    // Ignore toolbar show/hide — only commit a new lock on first layout or a
    // real size change (rotation / split view). Tracking innerHeight here was
    // undoing the lock and resizing the canvas on every URL-bar toggle.
    if (isIosKeyboardOpen()) return;
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (!iosLockedViewW || !iosLockedViewH) {
        iosLockedViewW = w;
        iosLockedViewH = h;
        return;
    }
    if (Math.abs(w - iosLockedViewW) > WIDTH_JITTER_PX) iosLockedViewW = w;
    if (Math.abs(h - iosLockedViewH) > iosLockedViewH * CHROME_REFLOW_MAX_RATIO) {
        iosLockedViewH = h;
    }
}

function applyIosKeyboardCompensation() {
    if (!perf.isIOS) return;
    const vv = window.visualViewport;
    if (!vv) return;

    updateIosViewportLock();

    const ox = -Math.round(vv.offsetLeft);
    const oy = -Math.round(vv.offsetTop);
    document.documentElement.style.setProperty('--ios-vv-offset-x', `${ox}px`);
    document.documentElement.style.setProperty('--ios-vv-offset-y', `${oy}px`);
    document.body.classList.toggle('ios-keyboard-open', isIosKeyboardOpen());
}

function getViewportMetrics() {
    // iOS keyboard shrinks visualViewport — keep canvas on the full layout viewport
    // so cipher wheels stay centered with the panopticon eye.
    if (perf.isIOS) {
        updateIosViewportLock();
        return {
            width: iosLockedViewW || window.innerWidth,
            height: iosLockedViewH || window.innerHeight,
            offsetTop: 0,
            offsetLeft: 0,
        };
    }

    return {
        width: window.innerWidth,
        height: window.innerHeight,
        offsetTop: 0,
        offsetLeft: 0,
    };
}

function resizeCanvas() {
    if (!canvas || !ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, perf.dprCap);
    const fs = perf.isIOS
        ? Math.max(28, Math.min(38, window.innerWidth / 28))
        : (perf.isMobile
            ? Math.max(26, Math.min(36, window.innerWidth / 32))
            : Math.max(24, Math.min(40, window.innerWidth / 42)));
    const cs = Math.round(fs * perf.cellSpacing);

    const vp = getViewportMetrics();
    viewW = vp.width;
    viewH = vp.height;

    const bitmapW = Math.round(viewW * dpr);
    const bitmapH = Math.round(viewH * dpr);
    // WebKit clears the canvas whenever .width/.height are assigned — even to
    // the current value — so skip no-op writes (toolbar / visualViewport noise).
    const bitmapChanged = canvas.width !== bitmapW || canvas.height !== bitmapH;
    if (bitmapChanged) {
        canvas.width = bitmapW;
        canvas.height = bitmapH;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.scale(dpr, dpr);
    }
    canvas.style.width = `${viewW}px`;
    canvas.style.height = `${viewH}px`;
    canvas.style.top = '0';
    canvas.style.left = '0';

    setCanvasMetrics(dpr, fs, cs, Math.ceil(viewW / cs), Math.ceil(viewH / cs));

    wheelGradientCache.key = '';
    syncGodModeTriangleSize();

    // DPR zoom, or iOS Safari toolbar show/hide — keep ring state/center so
    // the garden doesn't restart mid-session.
    if (canKeepWheelsForViewport(viewW, viewH, cs)) {
        invalidateCipherWheelCenter();
        setNeedsFullRedraw(true);
        if (bitmapChanged && wheels.length) {
            const { cx, cy } = getCipherWheelCenter();
            drawCipherWheels(cx, cy);
        }
        return;
    }

    try {
        buildWheels();
        wheelsBuiltW = viewW;
        wheelsBuiltH = viewH;
        wheelsBuiltCellSize = cs;
        visibleRingCount = 0;
        matrixFilled = false;
        ctx.clearRect(0, 0, viewW, viewH);
        invalidateCipherWheelCenter();
        setNeedsFullRedraw(false);
    } catch (err) {
        console.error('[Entropy Garden] cipher wheel build failed', err);
    }
}

let resizeFrame = null;

function scheduleResizeCanvas() {
    if (resizeFrame !== null) cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => {
        resizeFrame = null;
        resizeCanvas();
        if (gardenLoopActive) setNeedsFullRedraw(true);
    });
}

function bindViewportListeners() {
    const vv = window.visualViewport;
    if (!vv || vv.__gardenBound) return;
    vv.__gardenBound = true;

    const onViewportChange = (event) => {
        if (perf.isIOS) {
            applyIosKeyboardCompensation();
            if (isIosKeyboardOpen()) {
                if (gardenLoopActive) setNeedsFullRedraw(true);
                return;
            }
            // URL-bar show/hide is visualViewport scroll (and often resize).
            // Don't tear down the garden — the lock + keep-wheels path handles it.
            if (event?.type === 'scroll') {
                invalidateCipherWheelCenter();
                if (gardenLoopActive) setNeedsFullRedraw(true);
                return;
            }
        }
        scheduleResizeCanvas();
    };

    vv.addEventListener('resize', onViewportChange);
    vv.addEventListener('scroll', onViewportChange);
}

function onWindowResize() {
    if (perf.isIOS) {
        applyIosKeyboardCompensation();
        if (isIosKeyboardOpen()) {
            if (gardenLoopActive) setNeedsFullRedraw(true);
            return;
        }
    }
    scheduleResizeCanvas();
}

function scheduleGardenFrame() {
    if (gardenAnimId !== null) {
        cancelAnimationFrame(gardenAnimId);
    }
    setGardenAnimId(requestAnimationFrame(animate));
}

function startGardenLoop() {
    if (!gardenHasStarted) return;
    armEyeSettleFallback();
    setGardenLoopActive(true);
    scheduleGardenFrame();
}

function stopGardenLoop() {
    setGardenLoopActive(false);
    if (gardenAnimId !== null) {
        cancelAnimationFrame(gardenAnimId);
        setGardenAnimId(null);
    }
}

function resumeGardenLoop() {
    if (!gardenHasStarted || document.hidden) return;
    setGardenLoopActive(true);
    setNeedsFullRedraw(true);
    scheduleGardenFrame();
}

/** After singularity (or other full-screen takeover), force a fresh rAF chain. */
function restartGardenLoop() {
    stopGardenLoop();
    resumeGardenLoop();
    requestAnimationFrame(() => {
        if (!gardenHasStarted || document.hidden) return;
        resumeGardenLoop();
    });
}

function isGardenMatrixSuspended() {
    return isSingularityActive
        || document.body.classList.contains('singularity-active')
        || document.body.classList.contains('pong-playing')
        || document.body.classList.contains('ios-pong-playing');
}

function updateHudRainbow() {
    document.documentElement.style.setProperty('--rainbow-offset', `${(time * 0.5) % 200}%`);
    syncPanopticonRainbow();
    syncGodTitleGradient();
    if (!perf.liteGfx && !perf.prefersReducedMotion && !isCorrupted) {
        // Freeze hue while idle-dissociating so the 15s filter transition can finish.
        if (!document.body.classList.contains('idle-dissociating')) {
            document.documentElement.style.setProperty('--matrix-hue', `${time % 360}deg`);
        }
    }
}

let wasMatrixSuspended = false;

function animate() {
    if (!gardenLoopActive) return;

    const timeStep = isCorrupted ? 2 : (perf.isIOS ? 0.4 : (perf.isMobile ? 0.25 : 0.5));
    const suspended = isGardenMatrixSuspended();

    if (suspended) {
        wasMatrixSuspended = true;
    } else {
        if (wasMatrixSuspended) {
            wasMatrixSuspended = false;
            eyeSettled = false; // Force continuous tracking while the eye transitions back
            armEyeSettleFallback();
            invalidateCipherWheelCenter();
        }

        incrementMatrixFrameCount();
        const shouldDrawMatrix = !perf.matrixFrameSkip || (matrixFrameCount % (perf.matrixFrameSkip + 1) === 0);

        if (shouldDrawMatrix && wheels.length > 0) {
            animateMatrix();
        }

        const shouldAnimatePanopticon = !perf.panopticonFrameSkip
            || (matrixFrameCount % (perf.panopticonFrameSkip + 1) === 0);
        if (shouldAnimatePanopticon) {
            animatePanopticon();
        }
    }

    addTime(timeStep);
    updateHudRainbow();

    if (gardenLoopActive) {
        scheduleGardenFrame();
    }
}

window.addEventListener('resize', onWindowResize);

bindViewportListeners();
applyIosKeyboardCompensation();

document.addEventListener('focusin', (e) => {
    if (!perf.isIOS) return;
    if (!e.target.closest?.('#terminal-container input, #terminal-container textarea')) return;
    requestAnimationFrame(applyIosKeyboardCompensation);
    setTimeout(applyIosKeyboardCompensation, 280);
});

document.addEventListener('focusout', (e) => {
    if (!perf.isIOS) return;
    if (!e.target.closest?.('#terminal-container input, #terminal-container textarea')) return;
    setTimeout(() => {
        applyIosKeyboardCompensation();
        scheduleResizeCanvas();
    }, 120);
});

document.addEventListener('panopticon-god-active', () => {
    syncGodModeTriangleSize();
});

document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
        stopGardenLoop();
        return;
    }
    if (isSingularityActive) return;
    resumeGardenLoop();
});

window.addEventListener('pageshow', () => {
    if (isSingularityActive) return;
    resumeGardenLoop();
});

window.addEventListener('focus', () => {
    if (isSingularityActive) return;
    resumeGardenLoop();
});

window.addEventListener('orientationchange', () => {
    if (!perf.isIOS) return;
    resetIosViewportLock();
    setTimeout(() => {
        applyIosKeyboardCompensation();
        scheduleResizeCanvas();
    }, 260);
});

function refreshCaesarCipherRings() {
    const stage = globalThis.getCipherStage?.() ?? 0;
    if (stage >= 1) {
        applyCaesarDecoderRings(wheels, {
            active: true,
            shift: globalThis.EntropyCipher?.shift ?? 18,
        });
        const pair = getCaesarPairIndices();
        if (pair) {
            const needVisible = Math.max(pair[0], pair[1]) + 1;
            if (visibleRingCount < needVisible) {
                visibleRingCount = Math.min(needVisible, wheels.length);
                matrixFilled = visibleRingCount >= wheels.length;
            }
        }
    } else {
        cipherWheelScrollAccum = 0;
        clearCaesarDecoderRings(wheels);
    }
    setNeedsFullRedraw(true);
}

globalThis.refreshCaesarCipherRings = refreshCaesarCipherRings;

/** Trackpad-friendly scroll accumulation for Caesar ring rotation. */
let cipherWheelScrollAccum = 0;
const CIPHER_WHEEL_SCROLL_STEP_PX = 36;

function handleCaesarCipherWheel(e) {
    if ((globalThis.getCipherStage?.() ?? 0) < 1) return;
    if (!getCaesarDecoderWheels(wheels)) return;

    const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : -e.deltaX;
    cipherWheelScrollAccum += delta;
    const slotSteps = Math.trunc(cipherWheelScrollAccum / CIPHER_WHEEL_SCROLL_STEP_PX);
    if (!slotSteps) return;

    e.preventDefault();
    cipherWheelScrollAccum -= slotSteps * CIPHER_WHEEL_SCROLL_STEP_PX;

    if (rotateCaesarCipherRing(wheels, slotSteps)) {
        setNeedsFullRedraw(true);
    }
}

globalThis.handleCaesarCipherWheel = handleCaesarCipherWheel;

function refreshCipherEntropyRingHint() {
    const hint = globalThis.EntropyCipherHint;
    if (!hint) return;

    if (!wheels.length) {
        setNeedsFullRedraw(true);
        return;
    }

    if (hint.shouldShowRingHint()) {
        hint.applyToWheels(wheels, perf, randomChar);
    } else {
        hint.clearFromWheels(wheels, randomChar, perf);
    }
    fillEmptyWheelGlyphs();
    if (usesIosCipherGlyphs()) {
        for (const wheel of wheels) initWheelGlyphColors(wheel);
    }
    setNeedsFullRedraw(true);
}

globalThis.refreshCipherEntropyRingHint = refreshCipherEntropyRingHint;

export {
    resizeCanvas,
    startGardenLoop,
    stopGardenLoop,
    resumeGardenLoop,
    restartGardenLoop,
    resetIosViewportLock,
};
