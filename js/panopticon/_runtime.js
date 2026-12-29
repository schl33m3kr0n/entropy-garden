/** Panopticon implementation (gaze, god mode, comments, sleep/wake). */
import {
    gardenHasStarted,
    isCorrupted,
    isSingularityActive,
    getCipherStage,
    fontSize,
    cellSize,
} from '../core/state.js';
import { perf } from '../core/canvas-perf.js';
import { createBag, commentTtlMs } from '../core/lore/random.js';
import { sfx, playSound, playSoundOverlap } from '../core/audio/sfx.js';
import { getHook } from '../core/hooks.js';
import {
    panopticonCommentEl,
    panopticonEl,
    panopticonInnerEl,
    panopticonGazeEl,
    panopticonPupilEl,
    panopticonIrisOuterEl,
    panopticonIrisMidEl,
    panopticonGodPupilEl,
    panopticonLidEl,
    panopticonClipPathEl,
    panopticonRainbowGradEl,
    godModeRainbowGradEl,
} from './dom.js';
import { applyGodPupilSymbol, resetGodPupilPosition } from './god-symbol-offsets.js';

export let eyeAngle = 0;
export let eyeMode = 'idle';

export {
    panopticonCommentEl,
    panopticonEl,
    panopticonInnerEl,
    panopticonGazeEl,
    panopticonPupilEl,
    panopticonIrisOuterEl,
    panopticonIrisMidEl,
    panopticonGodPupilEl,
    panopticonLidEl,
    panopticonClipPathEl,
    panopticonRainbowGradEl,
    godModeRainbowGradEl,
} from './dom.js';

/** Almond lid bounds in the eye SVG viewBox (100×100): x 8–92, y 12–88. */
const PANOPTICON_LID_WIDTH_RATIO = 0.84;
const PANOPTICON_LID_HEIGHT_RATIO = 0.76;
const GOD_TRIANGLE_EYE_CLEARANCE = 1.26;
const GOD_LETTER_ROWS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];

function getGodTriangleLayerEl() {
    return document.getElementById('god-mode-triangle-layer');
}

function getGodTriangleEl() {
    return document.getElementById('panopticon-god-triangle');
}

function getGodLetterTriangleEl() {
    return document.getElementById('god-mode-letter-triangle');
}

function ensureGodLetterTriangle(layer) {
    let group = getGodLetterTriangleEl();
    if (group) return group;

    group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    group.id = 'god-mode-letter-triangle';
    group.classList.add('god-mode-letter-triangle');
    group.setAttribute('aria-hidden', 'true');
    layer.appendChild(group);
    return group;
}

function ensureGodTriangleLayer() {
    let layer = getGodTriangleLayerEl();
    if (layer) {
        ensureGodLetterTriangle(layer);
        return layer;
    }

    const canvas = document.getElementById('grid-canvas');
    const eye = document.getElementById('panopticon-eye');
    if (!canvas || !eye) return null;

    layer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    layer.id = 'god-mode-triangle-layer';
    layer.classList.add('god-mode-triangle-layer');
    layer.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    layer.setAttribute('width', '100%');
    layer.setAttribute('height', '100%');
    layer.setAttribute('aria-hidden', 'true');

    const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    const grad = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient');
    grad.id = 'god-mode-rainbow';
    grad.setAttribute('x1', '0');
    grad.setAttribute('y1', '0');
    grad.setAttribute('x2', '100');
    grad.setAttribute('y2', '0');
    grad.setAttribute('gradientUnits', 'userSpaceOnUse');
    grad.setAttribute('spreadMethod', 'repeat');
    const stops = [
        ['0%', 'hsl(0, 100%, 50%)'],
        ['17%', 'hsl(60, 100%, 50%)'],
        ['33%', 'hsl(120, 100%, 50%)'],
        ['50%', 'hsl(180, 100%, 50%)'],
        ['67%', 'hsl(240, 100%, 50%)'],
        ['83%', 'hsl(300, 100%, 50%)'],
        ['100%', 'hsl(0, 100%, 50%)'],
    ];
    for (const [offset, color] of stops) {
        const stop = document.createElementNS('http://www.w3.org/2000/svg', 'stop');
        stop.setAttribute('offset', offset);
        stop.setAttribute('stop-color', color);
        grad.appendChild(stop);
    }
    defs.appendChild(grad);
    layer.appendChild(defs);

    const tri = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
    tri.id = 'panopticon-god-triangle';
    tri.classList.add('panopticon-god-triangle');
    tri.setAttribute('points', '0,0 0,0 0,0');
    layer.appendChild(tri);
    ensureGodLetterTriangle(layer);

    eye.parentNode?.insertBefore(layer, eye);
    return layer;
}

export function syncGodModeTriangleSize() {
    ensureGodTriangleLayer();
    const layer = getGodTriangleLayerEl();
    const tri = getGodTriangleEl();
    if (!layer || !tri) return;

    const syncW = window.innerWidth;
    const syncH = window.innerHeight;
    if (!Number.isFinite(syncW) || !Number.isFinite(syncH) || syncW <= 0 || syncH <= 0) return;

    layer.setAttribute('viewBox', `0 0 ${syncW} ${syncH}`);
    layer.setAttribute('width', '100%');
    layer.setAttribute('height', '100%');

    if (godModeRainbowGradEl || document.getElementById('god-mode-rainbow')) {
        (document.getElementById('god-mode-rainbow') ?? godModeRainbowGradEl)
            ?.setAttribute('x2', String(syncW));
    }

    const fs = Number(fontSize) || 16;
    const cs = Number(cellSize) || 16;
    const strokeW = Math.max(2.5, fs * 0.1, cs * 0.09);
    const eyeEl = document.getElementById('panopticon-eye');
    const eyeSize = eyeEl?.getBoundingClientRect().width ?? 0;
    let r;
    if (eyeSize > 0) {
        const eyeWidthPx = eyeSize * PANOPTICON_LID_WIDTH_RATIO;
        const eyeHeightPx = eyeSize * PANOPTICON_LID_HEIGHT_RATIO;
        const clearance = GOD_TRIANGLE_EYE_CLEARANCE;
        const rFromWidth = (eyeWidthPx * clearance) / Math.SQRT3;
        const rFromHeight = (eyeHeightPx * clearance) / 1.5;
        r = Math.max(rFromWidth, rFromHeight) + strokeW * 0.5;
    } else {
        r = Math.min(syncW, syncH) * 0.09;
    }

    if (!Number.isFinite(r) || r <= 0) return;

    const cx = syncW * 0.5;
    const cy = syncH * 0.5;
    const angles = [-Math.PI / 2, Math.PI / 6, (5 * Math.PI) / 6];
    const points = angles.map((a) => {
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        return `${x.toFixed(2)},${y.toFixed(2)}`;
    }).join(' ');

    tri.setAttribute('points', points);
    tri.setAttribute('stroke-width', String(strokeW));
    tri.setAttribute('fill', 'none');
    tri.setAttribute(
        'stroke',
        isCorrupted && document.body.classList.contains('god-mode') ? '#ff0055' : '#00ff00'
    );
}

function showGodModeTriangle() {
    ensureGodTriangleLayer();
    const layer = getGodTriangleLayerEl();
    if (!layer) return;
    layer.classList.add('god-triangle-visible');
    layer.setAttribute('aria-hidden', 'false');
    syncGodModeTriangleSize();
}

function hideGodModeTriangle() {
    const layer = getGodTriangleLayerEl();
    if (!layer) return;
    layer.classList.remove('god-triangle-visible');
    layer.setAttribute('aria-hidden', 'true');
}

window.addEventListener('resize', () => {
    if (getGodTriangleLayerEl()?.classList.contains('god-triangle-visible')) {
        syncGodModeTriangleSize();
    }
}, { passive: true });

globalThis.syncGodModeTriangleSize = syncGodModeTriangleSize;
globalThis.syncPanopticonGodTriangleSize = syncGodModeTriangleSize;

/** One glyph per icosphere face (same set as singularity 3D). */
export const ICO_SYMBOLS = [
    '⛦', '⚛︎', '☯︎', '❖', '◉', '⧊', '☉', '⛬', '⛢', '☧',
    '☥', '♁', '∴', '△', '⊕', 'ψ', '✖', '☸', '⚖', '∞',
];

/** Rotating pupil glyphs during panopticon god mode (desktop). */
const GOD_MODE_SYMBOLS = [
    '⛦', '⚛︎', '☯︎', '❖', '◉', '⧊', '☉', '⛬', '⛢', '☧',
    '☥', '♁', '𖣂', '🜲', '🜁', '𖤓', '✖', '☸', '⚖', '∞',
];

const ICO_SYMBOL_FALLBACKS = {
    '⛦': '◆',
    '⚛︎': '◎',
    '☯︎': '☯',
    '❖': '◆',
    '◉': '●',
    '⧊': '◇',
    '☉': '○',
    '⛬': '▲',
    '⛢': '◈',
    '☧': '✚',
    '☥': '✚',
    '♁': '⊕',
    '∴': '∴',
    '△': '△',
    '⊕': '⊕',
    'ψ': 'ψ',
    '𖣂': '◈',
    '🜲': '⚗',
    '🜁': '⎔',
    '𖤓': '▣',
    '✖': '✕',
    '☸': '✦',
    '⚖': '⚖',
    '∞': '∞',
};

const ICO_SYMBOL_SAFE_FALLBACK = '◆';

function stripVariationSelectors(symbol) {
    return symbol.replace(/[\uFE0E\uFE0F]/g, '');
}

function resolveIcoSymbol(symbol) {
    if (!perf.isIOS) return symbol;
    const stripped = stripVariationSelectors(symbol);
    return ICO_SYMBOL_FALLBACKS[symbol]
        ?? ICO_SYMBOL_FALLBACKS[stripped]
        ?? stripped
        ?? ICO_SYMBOL_SAFE_FALLBACK;
}

let icoSymbolsForPlatform = null;

export function getIcoSymbolsForPlatform() {
    if (!icoSymbolsForPlatform) {
        icoSymbolsForPlatform = perf.isIOS
            ? ICO_SYMBOLS.map(resolveIcoSymbol)
            : ICO_SYMBOLS.slice();
    }
    return icoSymbolsForPlatform;
}

function getGodModeSymbolsForPlatform() {
    const pool = perf.isMobile ? ICO_SYMBOLS : GOD_MODE_SYMBOLS;
    return perf.isIOS ? pool.map(resolveIcoSymbol) : pool.slice();
}

const PANOPTICON_GOD_CLOSE_MS = 480;
const PANOPTICON_GOD_HOLD_MS = 280;
const PANOPTICON_GOD_OPEN_MS = 480;
const PANOPTICON_GOD_SYMBOL_MS = 260;
const PANOPTICON_SLEEP_REST_SHUT = 1; // fully closed → straight lid line
const PANOPTICON_LID_OPEN = 'M 8 50 C 28 12, 72 12, 92 50 C 72 88, 28 88, 8 50 Z';
const PANOPTICON_LID_CLOSED = 'M 8 50 L 92 50';
const PANOPTICON_CAT_MORPH_MS = 420;
const PANOPTICON_CAT_HOLD_MS = 1100;
const PANOPTICON_WAKE_PEEK_MS = 520;
const PANOPTICON_WAKE_BLINK_MS = 880;
const PANOPTICON_WAKE_BLINK_COUNT = 2;
const PANOPTICON_WAKE_YAWN_MS = 640;
const PANOPTICON_WAKE_SETTLE_MS = 360;
const PANOPTICON_WAKE_HALF_SHUT = 0.52;
const PANOPTICON_WAKE_BLINK_SHUT = 0.88;
const PANOPTICON_IDLE_COMMENT_MS = 10000;
const PANOPTICON_IDLE_SEQUENCE_MS = 5500;
const PANOPTICON_IDLE_COMMENT_CHANCE = 1;
/** @type {{ lines: string[], index: number } | null} */
let activePanopticonCommentSequence = null;

export function armPanopticonCommentSequence(remainingLines) {
    if (!Array.isArray(remainingLines) || !remainingLines.length) {
        activePanopticonCommentSequence = null;
        return;
    }
    activePanopticonCommentSequence = { lines: remainingLines.slice(), index: 0 };
}

export function isPanopticonCommentSequenceActive() {
    return Boolean(activePanopticonCommentSequence);
}

function takeNextPanopticonSequenceLine() {
    if (!activePanopticonCommentSequence) return null;
    const { lines, index } = activePanopticonCommentSequence;
    const text = lines[index];
    activePanopticonCommentSequence.index += 1;
    if (activePanopticonCommentSequence.index >= lines.length) {
        activePanopticonCommentSequence = null;
    }
    return text || null;
}

function pickPanopticonIdleLineOrSequence(safe, gritty = []) {
    if (!Array.isArray(safe) || !safe.length) return null;
    const pools = globalThis.lorePools || {};
    const sequences = [
        ...(pools.panopticonIdleCommentSequencesSafe || []),
        ...((isCorrupted && pools.panopticonIdleCommentSequencesGritty) || []),
    ];
    const pool = (isCorrupted && gritty.length) ? safe.concat(gritty) : safe.slice();
    const seen = loadPanopticonSeenComments();

    const choices = [
        ...pool.map((text) => ({ kind: 'line', text })),
        ...sequences
            .filter((lines) => Array.isArray(lines) && lines.length >= 2)
            .map((lines) => ({ kind: 'seq', lines, text: lines[0] })),
    ];

    let fresh = choices.filter((c) => c.text && !seen.has(c.text));
    if (!fresh.length) {
        for (const c of choices) {
            if (c.text) seen.delete(c.text);
            if (c.kind === 'seq') {
                for (const line of c.lines) seen.delete(line);
            }
        }
        persistPanopticonSeenComments();
        fresh = choices.slice();
    }

    let pickFrom = fresh;
    if (isPreviewKanye()) {
        const kanye = fresh.filter((c) => /kanye/i.test(c.text));
        if (kanye.length) pickFrom = kanye;
    }

    const pick = isPreviewKanye()
        ? pickFrom[0]
        : pickFrom[Math.floor(Math.random() * pickFrom.length)];
    if (!pick) return null;
    if (pick.kind === 'seq') {
        armPanopticonCommentSequence(pick.lines.slice(1));
        return pick.lines[0];
    }
    return pick.text;
}
const PANOPTICON_TAB_RETURN_MIN_MS = 500;
const PANOPTICON_AWAY_NOTICE_MIN_MS = 300;
const PANOPTICON_AWAY_NOTICE_MAX_MS = 800;
const PANOPTICON_AWAY_LOOKUP_MS = 680;
const PANOPTICON_AWAY_STARE_MS = 680;
const PANOPTICON_AWAY_READING_CHANCE = 1 / 3;
const PANOPTICON_AWAY_READING_ACTIVITIES = ['reading', 'newspaper', 'laptop'];
const PANOPTICON_READING_GAZE_Y = 11;
const PANOPTICON_READING_SCAN_X = 8;
const PANOPTICON_READING_SCAN_MS = 1100;
const PANOPTICON_PUPIL_R = 7;
const PANOPTICON_PUPIL_R_HIGH = 12;

let catEyePhase = null;
let catEyeStart = 0;
let catEyeAudioEl = null;

let sleepStart = 0;
let wakeStart = 0;
let lidShutNow = 0;
let wakeFromShut = 1;
let panopticonAuxId = null;
let panopticonIdleCommentTimer = null;
let panopticonCommentTimeout = null;
let panopticonTabHiddenAt = 0;
let panopticonPostMidnightVisits = 0;
let panopticonLateNightShownKey = '';
let panopticonLateNightTimer = null;
const PANOPTICON_LATE_NIGHT_HOURS = new Set([23, 0, 1, 2, 3, 4, 5, 6, 7]);
let panopticonCodeSequenceActivePrev = false;
let panopticonAwayActivity = null;
let panopticonAwayReturnTimer = null;
let panopticonAwayLookupStart = 0;
let panopticonReadingScanStart = 0;
let panopticonAwayLookupFromX = 0;
let panopticonAwayLookupFromY = PANOPTICON_READING_GAZE_Y;

function isPanopticonGodModeCommentary() {
    return document.body.classList.contains('god-mode');
}

function isPanopticonCodeSequenceActive() {
    if (getCipherStage() > 0) return true;
    if (getHook('isKonamiActivelyEntering')?.()) return true;
    if (getHook('isPongArmingActive')?.()) return true;
    if (getHook('isPongSessionActive')?.()) return true;
    if (godEyeSequence && godEyeSequence !== 'open') return true;
    return false;
}

function isGardenReady() {
    return document.body.classList.contains('garden-ready');
}

function canShowPanopticonComment() {
    if (!gardenHasStarted || !isGardenReady() || !panopticonEl?.classList.contains('visible')) return false;
    if (isPanopticonCodeSequenceActive()) return false;
    if (eyeMode === 'reroll' || eyeMode === 'waking') return false;
    if (document.body.classList.contains('pong-playing')) return false;
    if (document.hidden || isSingularityActive) return false;
    return true;
}

function canShowPanopticonIdleComment() {
    if (!canShowPanopticonComment()) return false;
    if (panopticonSleepWakeActive()) return false;
    if (eyeMode === 'reading' || eyeMode === 'away-lookup') return false;
    return true;
}

function clearIosPanopticonCommentInlinePosition() {
    if (!perf.isIOS || !panopticonCommentEl) return;
    panopticonCommentEl.style.removeProperty('left');
    panopticonCommentEl.style.removeProperty('transform');
}

function positionPanopticonComment() {
    if (!panopticonCommentEl || !panopticonEl) return;

    const eyeRect = panopticonEl.getBoundingClientRect();
    const margin = 8;
    const gap = 14;
    const boxW = panopticonCommentEl.offsetWidth || panopticonCommentEl.scrollWidth;
    const boxH = panopticonCommentEl.offsetHeight || panopticonCommentEl.scrollHeight;

    // Photo comments sit beside the eye (prefer right); text-only stays underneath.
    if (panopticonCommentEl.classList.contains('has-media')) {
        let left = eyeRect.right + gap;
        if (left + boxW > window.innerWidth - margin) {
            left = eyeRect.left - boxW - gap;
        }
        left = Math.max(margin, Math.min(left, window.innerWidth - boxW - margin));

        let top = eyeRect.top + eyeRect.height / 2 - boxH / 2;
        top = Math.max(margin, Math.min(top, window.innerHeight - boxH - margin));

        panopticonCommentEl.style.left = `${left}px`;
        panopticonCommentEl.style.top = `${top}px`;
        panopticonCommentEl.style.removeProperty('transform');
        return;
    }

    if (perf.isIOS) {
        panopticonCommentEl.style.top = `${eyeRect.bottom + 10}px`;
        return;
    }

    const left = eyeRect.left + eyeRect.width / 2 - boxW / 2;
    const clampedLeft = Math.max(margin, Math.min(left, window.innerWidth - boxW - margin));

    panopticonCommentEl.style.left = `${clampedLeft}px`;
    panopticonCommentEl.style.top = `${eyeRect.bottom + 10}px`;
}

function repositionVisiblePanopticonComment() {
    if (!panopticonCommentEl?.classList.contains('visible')) return;
    positionPanopticonComment();
}

let panopticonCommentViewportBound = false;

function bindPanopticonCommentViewportSync() {
    if (panopticonCommentViewportBound || !perf.isIOS) return;
    panopticonCommentViewportBound = true;
    const vv = window.visualViewport;
    if (!vv) return;
    vv.addEventListener('resize', repositionVisiblePanopticonComment);
    vv.addEventListener('scroll', repositionVisiblePanopticonComment);
    document.getElementById('ios-scroll-shell')?.addEventListener('scroll', repositionVisiblePanopticonComment, {
        passive: true,
    });
}

const PANOPTICON_MUTE_KEY = 'entropy-garden-panopticon-muted-v1';
const PANOPTICON_SEEN_COMMENTS_KEY = 'entropy-garden-panopticon-seen-comments-v1';
const PANOPTICON_SEEN_COMMENTS_MAX = 500;
let panopticonMuted = false;
/** Time-of-day lines already spoken this page visit. */
const panopticonTodShownThisVisit = new Set();
/** @type {Set<string>|null} */
let panopticonSeenCommentsCache = null;

function loadPanopticonSeenComments() {
    if (panopticonSeenCommentsCache) return panopticonSeenCommentsCache;
    try {
        const raw = localStorage.getItem(PANOPTICON_SEEN_COMMENTS_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        panopticonSeenCommentsCache = new Set(
            Array.isArray(arr) ? arr.filter((t) => typeof t === 'string' && t) : [],
        );
    } catch {
        panopticonSeenCommentsCache = new Set();
    }
    return panopticonSeenCommentsCache;
}

function persistPanopticonSeenComments() {
    const seen = loadPanopticonSeenComments();
    let arr = [...seen];
    if (arr.length > PANOPTICON_SEEN_COMMENTS_MAX) {
        arr = arr.slice(arr.length - PANOPTICON_SEEN_COMMENTS_MAX);
        panopticonSeenCommentsCache = new Set(arr);
    }
    try {
        localStorage.setItem(PANOPTICON_SEEN_COMMENTS_KEY, JSON.stringify(arr));
    } catch {
        /* private mode / quota */
    }
}

/** Remember a spoken line so later sessions prefer fresh copy. */
function rememberPanopticonComment(text) {
    const line = String(text || '').trim();
    if (!line) return;
    const seen = loadPanopticonSeenComments();
    if (seen.has(line)) return;
    seen.add(line);
    persistPanopticonSeenComments();
}

/** ?kanye / ?previewKanye=1 — drain Kanye lines first (pronunciation QA). */
function isPreviewKanye() {
    try {
        const params = new URLSearchParams(globalThis.location?.search || '');
        return params.has('kanye') || params.get('previewKanye') === '1';
    } catch {
        return false;
    }
}

/**
 * Pick from safe(+gritty) preferring lines not yet saved across visits.
 * When `tod` is set, also skip lines already used this visit (once per visit).
 */
function pickPanopticonLine(safe, gritty = [], { tod = false } = {}) {
    if (!Array.isArray(safe) || !safe.length) return null;
    const pool = (isCorrupted && gritty.length) ? safe.concat(gritty) : safe.slice();
    let candidates = pool;
    if (tod) {
        candidates = candidates.filter((t) => !panopticonTodShownThisVisit.has(t));
        if (!candidates.length) return null;
    }
    const seen = loadPanopticonSeenComments();
    let fresh = candidates.filter((t) => !seen.has(t));
    if (!fresh.length) {
        // Pool exhausted across sessions — clear these lines and rotate again.
        for (const t of candidates) seen.delete(t);
        persistPanopticonSeenComments();
        fresh = candidates.slice();
    }
    let pickFrom = fresh;
    if (isPreviewKanye()) {
        const kanye = fresh.filter((t) => /kanye/i.test(t));
        if (kanye.length) pickFrom = kanye;
    }
    const text = isPreviewKanye()
        ? pickFrom[0]
        : pickFrom[Math.floor(Math.random() * pickFrom.length)];
    if (tod && text) panopticonTodShownThisVisit.add(text);
    return text || null;
}

function loadPanopticonMutePref() {
    try {
        panopticonMuted = localStorage.getItem(PANOPTICON_MUTE_KEY) === '1';
    } catch {
        panopticonMuted = false;
    }
}

export function isPanopticonMuted() {
    return panopticonMuted;
}

export function syncPanopticonMuteButton() {
    const btn = document.getElementById('panopticon-mute-btn');
    if (!btn) return;
    btn.textContent = panopticonMuted ? 'EYE MUTED' : 'EYE SFX';
    btn.setAttribute('aria-pressed', panopticonMuted ? 'true' : 'false');
    btn.classList.toggle('is-muted', panopticonMuted);
}

export function setPanopticonMuted(muted) {
    panopticonMuted = !!muted;
    try {
        localStorage.setItem(PANOPTICON_MUTE_KEY, panopticonMuted ? '1' : '0');
    } catch {
        /* private mode */
    }
    document.body?.classList.toggle('panopticon-muted', panopticonMuted);
    syncPanopticonMuteButton();
}

export function togglePanopticonMuted() {
    setPanopticonMuted(!panopticonMuted);
    return panopticonMuted;
}

loadPanopticonMutePref();
if (document.body) {
    document.body.classList.toggle('panopticon-muted', panopticonMuted);
}

function playPanopticonCommentSfx() {
    if (panopticonMuted) return;
    playSoundOverlap(isPanopticonGodModeCommentary() ? sfx.echo : sfx.blip);
}

function normalizePanopticonComment(entry) {
    if (!entry) return null;
    if (typeof entry === 'string') {
        const text = entry.trim();
        return text ? { text } : null;
    }
    if (typeof entry === 'object' && typeof entry.text === 'string') {
        const pre = Boolean(entry.pre);
        // Keep leading spaces for preformatted shapes (e.g. letter triangle)
        const text = pre
            ? entry.text.replace(/^\n+|\n+$/g, '')
            : entry.text.trim();
        if (!text) return null;
        const image = typeof entry.image === 'string' && entry.image.trim()
            ? entry.image.trim()
            : null;
        return { text, image, pre };
    }
    return null;
}

function renderPanopticonComment(payload) {
    if (!panopticonCommentEl || !payload?.text) return;
    panopticonCommentEl.replaceChildren();

    const textEl = document.createElement('span');
    textEl.className = 'panopticon-comment-text';
    textEl.textContent = payload.text;
    panopticonCommentEl.appendChild(textEl);

    if (payload.image) {
        const img = document.createElement('img');
        img.className = 'panopticon-comment-media';
        img.src = payload.image;
        img.alt = '';
        img.decoding = 'async';
        img.loading = 'eager';
        img.draggable = false;
        img.addEventListener('load', () => {
            if (panopticonCommentEl?.classList.contains('visible')) {
                positionPanopticonComment();
            }
        }, { once: true });
        panopticonCommentEl.appendChild(img);
    }

    panopticonCommentEl.classList.toggle('has-media', Boolean(payload.image));
    panopticonCommentEl.classList.toggle('has-pre', Boolean(payload.pre));
}

function clearPanopticonCommentContent() {
    if (!panopticonCommentEl) return;
    panopticonCommentEl.textContent = '';
    panopticonCommentEl.classList.remove('has-media', 'has-pre');
}

function showPanopticonIdleComment(entry, ttlMs) {
    const payload = normalizePanopticonComment(entry);
    if (!panopticonCommentEl || !payload || !canShowPanopticonIdleComment()) return;

    rememberPanopticonComment(payload.text);
    clearIosPanopticonCommentInlinePosition();
    syncPanopticonCommentChrome();
    playPanopticonCommentSfx();
    renderPanopticonComment(payload);
    panopticonCommentEl.classList.add('visible');
    panopticonCommentEl.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(() => {
        if (!panopticonCommentEl.classList.contains('visible')) return;
        positionPanopticonComment();
    });

    const base = commentTtlMs(payload.text, { reducedMotion: perf.prefersReducedMotion });
    const duration = ttlMs ?? (
        payload.image || payload.pre ? Math.max(base, 7000) : base
    );
    clearTimeout(panopticonCommentTimeout);
    panopticonCommentTimeout = setTimeout(() => hidePanopticonComment(), duration);
}

export function showPanopticonComment(entry, ttlMs) {
    const payload = normalizePanopticonComment(entry);
    if (!panopticonCommentEl || !payload || !canShowPanopticonComment()) return;

    rememberPanopticonComment(payload.text);
    clearIosPanopticonCommentInlinePosition();
    syncPanopticonCommentChrome();
    playPanopticonCommentSfx();
    renderPanopticonComment(payload);
    panopticonCommentEl.classList.add('visible');
    positionPanopticonComment();
    panopticonCommentEl.setAttribute('aria-hidden', 'false');

    const base = commentTtlMs(payload.text, { reducedMotion: perf.prefersReducedMotion });
    const duration = ttlMs ?? (
        payload.image || payload.pre ? Math.max(base, 7000) : base
    );
    clearTimeout(panopticonCommentTimeout);
    panopticonCommentTimeout = setTimeout(() => hidePanopticonComment(), duration);
}

const PANOPTICON_COMMENT_FADE_MS = 450;

export function hidePanopticonComment() {
    clearTimeout(panopticonCommentTimeout);
    if (!panopticonCommentEl) return;

    panopticonCommentEl.setAttribute('aria-hidden', 'true');
    if (!panopticonCommentEl.classList.contains('visible')) {
        panopticonCommentEl.classList.remove('panopticon-comment-god');
        return;
    }

    panopticonCommentEl.classList.remove('visible');

    const clearGodChrome = () => {
        panopticonCommentEl.classList.remove('panopticon-comment-god');
    };

    const onFadeEnd = (e) => {
        if (e.target !== panopticonCommentEl || e.propertyName !== 'opacity') return;
        panopticonCommentEl.removeEventListener('transitionend', onFadeEnd);
        clearTimeout(fadeFallback);
        clearGodChrome();
    };

    const fadeFallback = setTimeout(clearGodChrome, PANOPTICON_COMMENT_FADE_MS + 80);
    panopticonCommentEl.addEventListener('transitionend', onFadeEnd);
}

/** Hide idle/return bubbles when konami, pong, cipher, or god-eye sequences start. */
export function syncPanopticonCodeSequenceComments() {
    const active = isPanopticonCodeSequenceActive();
    if (active && !panopticonCodeSequenceActivePrev) {
        hidePanopticonComment();
        clearPanopticonCommentContent();
    } else if (!active && panopticonCodeSequenceActivePrev) {
        if (!panopticonIdleCommentTimer) schedulePanopticonIdleCommentTimer();
    }
    panopticonCodeSequenceActivePrev = active;
}

function syncPanopticonCommentChrome() {
    if (!panopticonCommentEl) return;
    panopticonCommentEl.classList.toggle('panopticon-comment-god', isPanopticonGodModeCommentary());
}

function getPanopticonLocalHour(now = new Date()) {
    try {
        const params = new URLSearchParams(globalThis.location?.search || '');
        const preview = params.get('previewHour');
        if (preview != null && preview !== '') {
            const h = parseInt(preview, 10);
            if (!Number.isNaN(h) && h >= 0 && h <= 23) return h;
        }
    } catch {
        /* non-browser */
    }
    return now.getHours();
}

function isPanopticonLateNightHour(now = new Date()) {
    return PANOPTICON_LATE_NIGHT_HOURS.has(getPanopticonLocalHour(now));
}

function panopticonLateNightSlotKey(now = new Date()) {
    return `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${getPanopticonLocalHour(now)}`;
}

function panopticonLateNightAlreadyShown(now = new Date()) {
    return panopticonLateNightSlotKey(now) === panopticonLateNightShownKey;
}

function resetPanopticonPostMidnightVisitsIfDaytime(now = new Date()) {
    const hour = getPanopticonLocalHour(now);
    if (hour >= 8 && hour <= 22) panopticonPostMidnightVisits = 0;
}

function notePanopticonPostMidnightReturn(now = new Date()) {
    resetPanopticonPostMidnightVisitsIfDaytime(now);
    const hour = getPanopticonLocalHour(now);
    if (hour >= 0 && hour < 7) panopticonPostMidnightVisits += 1;
}

function pickFromLateNightLines(lines) {
    if (!Array.isArray(lines) || !lines.length) return null;
    const fresh = lines.filter((t) => !panopticonTodShownThisVisit.has(t));
    const pool = fresh.length ? fresh : lines;
    return pool[Math.floor(Math.random() * pool.length)] || null;
}

function pickPanopticonLateNightComment(now = new Date()) {
    if (!isPanopticonLateNightHour(now)) return null;
    const hour = getPanopticonLocalHour(now);
    const table = globalThis.lorePools?.panopticonLateNightHourlyComments;
    if (!table) return null;
    const entry = table[hour] ?? table[String(hour)];
    if (!entry) return null;
    if (typeof entry === 'string') return entry;
    if (Array.isArray(entry)) return pickFromLateNightLines(entry);
    if (entry.minPostMidnightVisits != null) {
        if (panopticonPostMidnightVisits < entry.minPostMidnightVisits) return null;
        if (Array.isArray(entry.texts)) return pickFromLateNightLines(entry.texts);
        return entry.text ?? null;
    }
    if (Array.isArray(entry.texts)) return pickFromLateNightLines(entry.texts);
    return entry.text ?? null;
}

function tryShowPanopticonLateNightComment(now = new Date()) {
    if (panopticonLateNightAlreadyShown(now)) return false;
    const text = pickPanopticonLateNightComment(now);
    if (!text || panopticonTodShownThisVisit.has(text) || !canShowPanopticonComment()) return false;
    panopticonLateNightShownKey = panopticonLateNightSlotKey(now);
    panopticonTodShownThisVisit.add(text);
    showPanopticonComment(text);
    return true;
}

function msUntilNextHourBoundary(now = new Date()) {
    const next = new Date(now);
    next.setMinutes(0, 0, 0);
    next.setMilliseconds(0);
    next.setHours(now.getHours() + 1);
    return Math.max(1000, next.getTime() - now.getTime() + 50);
}

function schedulePanopticonLateNightCommentSync() {
    if (typeof globalThis.setTimeout !== 'function') return;
    clearTimeout(panopticonLateNightTimer);
    panopticonLateNightTimer = setTimeout(() => {
        if (gardenHasStarted && isGardenReady()) {
            tryShowPanopticonLateNightComment();
        }
        schedulePanopticonLateNightCommentSync();
    }, msUntilNextHourBoundary());
}

function pickPanopticonIdleComment() {
    const pools = globalThis.lorePools;
    if (!pools) return null;

    const queued = takeNextPanopticonSequenceLine();
    if (queued) return queued;

    // Pronunciation QA: skip TOD/holiday branches and drain Kanye idle lines first.
    if (isPreviewKanye()) {
        const line = pickPanopticonIdleLineOrSequence(
            pools.panopticonIdleCommentsSafe || [],
            pools.panopticonIdleCommentsGritty || [],
        );
        if (line) return line;
    }
    if (isChristmas()) {
        const xmas = pools.panopticonIdleCommentsChristmasSafe;
        if (xmas?.length) {
            return pickPanopticonLine(xmas, pools.panopticonIdleCommentsChristmasGritty || []);
        }
    }
    if (isApril420()) {
        const high = pools.panopticonHighCommentsSafe;
        if (!high?.length) return null;
        return pickPanopticonLine(high, pools.panopticonHighCommentsGritty || []);
    }
    if (isPanopticonGodModeCommentary()) {
        const god = pools.panopticonGodModeComments;
        return god?.length ? pickPanopticonLine(god, []) : null;
    }

    if (isPanopticonLateNightHour()) {
        const lateNight = pickPanopticonLateNightComment();
        if (lateNight && !panopticonLateNightAlreadyShown()
            && !panopticonTodShownThisVisit.has(lateNight)) {
            panopticonLateNightShownKey = panopticonLateNightSlotKey();
            panopticonTodShownThisVisit.add(lateNight);
            return lateNight;
        }
    }

    const part = getPanopticonDayPart();
    const eveningIdle = isPanopticonEveningIdleHour();
    const todSafe = eveningIdle
        ? pools.panopticonIdleCommentsEveningSafe
        : (part === 'day' ? pools.panopticonIdleCommentsDaySafe : null);
    const todGritty = eveningIdle
        ? pools.panopticonIdleCommentsEveningGritty
        : (part === 'day' ? pools.panopticonIdleCommentsDayGritty : null);
    // Sprinkle time-of-day lines among general idle chatter — once each per visit.
    if (todSafe?.length && Math.random() < 0.28) {
        const tod = pickPanopticonLine(todSafe, todGritty || [], { tod: true });
        if (tod) return tod;
    }

    const safe = pools.panopticonIdleCommentsSafe;
    if (!safe?.length) return null;
    return pickPanopticonIdleLineOrSequence(safe, pools.panopticonIdleCommentsGritty || []);
}

function pickPanopticonReturnComment() {
    const pools = globalThis.lorePools;
    if (!pools) return 'missed me?';
    if (isApril420()) {
        const high = pools.panopticonHighReturnCommentsSafe;
        if (!high?.length) return 'welcome back. did you forget where you were';
        return pickPanopticonLine(high, pools.panopticonHighReturnCommentsGritty || [])
            || 'welcome back. did you forget where you were';
    }
    if (isPanopticonGodModeCommentary()) {
        const god = pools.panopticonGodModeComments;
        return (god?.length ? pickPanopticonLine(god, []) : null)
            || 'YOU HAVE RETURNED TO THE THRESHOLD';
    }
    const safe = pools.panopticonReturnCommentsSafe;
    if (!safe?.length) return 'missed me?';
    return pickPanopticonLine(safe, pools.panopticonReturnCommentsGritty || []) || 'missed me?';
}

function pickPanopticonAwayReturnComment(activityId) {
    const pools = globalThis.lorePools;
    const entry = pools?.panopticonAwayReturnComments?.[activityId];
    if (entry?.safe?.length) {
        return pickPanopticonLine(entry.safe, entry.gritty || [])
            || pickPanopticonReturnComment();
    }
    return pickPanopticonReturnComment();
}

function canStartPanopticonAwayActivity() {
    if (!gardenHasStarted || !isGardenReady()) return false;
    if (!panopticonEl?.classList.contains('visible')) return false;
    if (isPanopticonCodeSequenceActive()) return false;
    if (panopticonSleepWakeActive()) return false;
    if (document.body.classList.contains('pong-playing')) return false;
    if (isSingularityActive) return false;
    if (eyeMode === 'reroll') return false;
    return true;
}

function clearPanopticonAwayReturnTimer() {
    if (panopticonAwayReturnTimer == null) return;
    clearTimeout(panopticonAwayReturnTimer);
    panopticonAwayReturnTimer = null;
}

function resetPanopticonAwayState() {
    clearPanopticonAwayReturnTimer();
    panopticonAwayActivity = null;
    panopticonReadingScanStart = 0;
    panopticonAwayLookupStart = 0;
    panopticonEl?.classList.remove('away-reading', 'away-fading', 'away-activity-laptop');
}

function cancelPanopticonAwayActivity() {
    clearPanopticonAwayReturnTimer();
    if (eyeMode === 'reading' || eyeMode === 'away-lookup') {
        eyeMode = 'idle';
    }
    resetPanopticonAwayState();
}

function startPanopticonAwayActivity() {
    if (!canStartPanopticonAwayActivity()) return;
    if (Math.random() >= PANOPTICON_AWAY_READING_CHANCE) return;

    panopticonAwayActivity = PANOPTICON_AWAY_READING_ACTIVITIES[
        Math.floor(Math.random() * PANOPTICON_AWAY_READING_ACTIVITIES.length)
    ];
    panopticonReadingScanStart = performance.now();
    panopticonAwayLookupFromX = panopticonGazeX;
    panopticonAwayLookupFromY = panopticonGazeY;
    eyeMode = 'reading';
    panopticonEl?.classList.add('away-reading');
    panopticonEl?.classList.toggle('away-activity-laptop', panopticonAwayActivity === 'laptop');
    panopticonEl?.classList.remove('away-fading');

    schedulePanopticonAuxLoop();
}

function finishPanopticonAwayReturnComment() {
    const activityId = panopticonAwayActivity;
    resetPanopticonAwayState();
    if (!activityId) return;

    const text = pickPanopticonAwayReturnComment(activityId);
    requestAnimationFrame(() => {
        if (canShowPanopticonComment()) showPanopticonComment(text);
    });
}

function beginPanopticonAwayReturn() {
    clearPanopticonAwayReturnTimer();

    if (!panopticonAwayActivity || eyeMode !== 'reading') {
        resetPanopticonAwayState();
        return;
    }

    const noticeMs = PANOPTICON_AWAY_NOTICE_MIN_MS
        + Math.random() * (PANOPTICON_AWAY_NOTICE_MAX_MS - PANOPTICON_AWAY_NOTICE_MIN_MS);

    panopticonAwayReturnTimer = setTimeout(() => {
        panopticonAwayReturnTimer = null;
        if (eyeMode !== 'reading' || !panopticonAwayActivity) return;

        panopticonAwayLookupFromX = panopticonGazeX;
        panopticonAwayLookupFromY = panopticonGazeY;
        panopticonEl?.classList.add('away-fading');
        eyeMode = 'away-lookup';
        panopticonAwayLookupStart = performance.now();
        schedulePanopticonAuxLoop();
    }, noticeMs);
}

function updatePanopticonReadingScan(now) {
    if (!panopticonGazeEl) return;

    if (isApril420()) applyPanopticonLidShut(0);

    if (!panopticonReadingScanStart) panopticonReadingScanStart = now;
    const period = perf.prefersReducedMotion ? PANOPTICON_READING_SCAN_MS * 2 : PANOPTICON_READING_SCAN_MS;
    const phase = ((now - panopticonReadingScanStart) % period) / period;

    if (panopticonAwayActivity === 'laptop') {
        // Soft vertical bob toward the screen face (laptop sits left of center)
        const bob = Math.sin(phase * Math.PI * 2) * 1.5;
        panopticonGazeX = -6;
        panopticonGazeY = PANOPTICON_READING_GAZE_Y + bob;
    } else {
        const scanX = -PANOPTICON_READING_SCAN_X + phase * PANOPTICON_READING_SCAN_X * 2;
        panopticonGazeX = scanX;
        panopticonGazeY = PANOPTICON_READING_GAZE_Y;
    }

    panopticonInnerEl.style.transform = '';
    panopticonGazeEl.setAttribute('transform', `translate(${panopticonGazeX}, ${panopticonGazeY})`);
}

function updatePanopticonAwayLookup(now) {
    if (!panopticonGazeEl) return false;

    if (isApril420()) applyPanopticonLidShut(0);

    const duration = perf.prefersReducedMotion ? PANOPTICON_AWAY_LOOKUP_MS * 1.4 : PANOPTICON_AWAY_LOOKUP_MS;
    const elapsed = now - panopticonAwayLookupStart;
    const p = smoothstep(Math.min(1, elapsed / duration));

    panopticonGazeX = panopticonAwayLookupFromX + (0 - panopticonAwayLookupFromX) * p;
    panopticonGazeY = panopticonAwayLookupFromY + (0 - panopticonAwayLookupFromY) * p;
    panopticonInnerEl.style.transform = '';
    panopticonGazeEl.setAttribute('transform', `translate(${panopticonGazeX}, ${panopticonGazeY})`);

    if (p < 1) return true;

    eyeMode = 'stare';
    stareFromX = panopticonGazeX;
    stareFromY = panopticonGazeY;
    stareStart = now;
    panopticonEl?.classList.remove('away-reading', 'away-fading', 'away-activity-laptop');

    setTimeout(() => {
        finishPanopticonAwayReturnComment();
    }, PANOPTICON_AWAY_STARE_MS);

    return false;
}

function clearPanopticonIdleCommentTimer() {
    clearTimeout(panopticonIdleCommentTimer);
    panopticonIdleCommentTimer = null;
}

export function startPanopticonIdleComments() {
    bindPanopticonCommentViewportSync();
    resetPanopticonIdleCommentTimer();
}

function schedulePanopticonIdleCommentTimer() {
    clearPanopticonIdleCommentTimer();

    if (!gardenHasStarted || !isGardenReady()) return;

    const delay = isPanopticonCommentSequenceActive()
        ? PANOPTICON_IDLE_SEQUENCE_MS
        : PANOPTICON_IDLE_COMMENT_MS;

    panopticonIdleCommentTimer = setTimeout(() => {
        syncPanopticonCodeSequenceComments();
        if (!isPanopticonCodeSequenceActive() && canShowPanopticonIdleComment()) {
            const forceSequence = isPanopticonCommentSequenceActive();
            if (forceSequence || Math.random() < PANOPTICON_IDLE_COMMENT_CHANCE) {
                const text = pickPanopticonIdleComment();
                if (text) showPanopticonIdleComment(text);
            }
        }

        schedulePanopticonIdleCommentTimer();
    }, delay);
}

export function resetPanopticonIdleCommentTimer() {
    syncPanopticonCodeSequenceComments();
    schedulePanopticonIdleCommentTimer();
}

export function handlePanopticonVisibilityChange(hidden) {
    if (hidden) {
        panopticonTabHiddenAt = performance.now();
        hidePanopticonComment();
        clearPanopticonIdleCommentTimer();
        clearPanopticonAwayReturnTimer();
        startPanopticonAwayActivity();
        return;
    }

    if (!gardenHasStarted) return;

    const awayMs = panopticonTabHiddenAt ? performance.now() - panopticonTabHiddenAt : 0;
    panopticonTabHiddenAt = 0;

    if (awayMs >= PANOPTICON_TAB_RETURN_MIN_MS && panopticonAwayActivity) {
        beginPanopticonAwayReturn();
    } else if (awayMs >= PANOPTICON_TAB_RETURN_MIN_MS) {
        resetPanopticonAwayState();
        if (eyeMode === 'reading') eyeMode = 'idle';
        notePanopticonPostMidnightReturn();
        requestAnimationFrame(() => {
            if (!tryShowPanopticonLateNightComment()) {
                const text = pickPanopticonReturnComment();
                if (canShowPanopticonComment()) showPanopticonComment(text);
            }
        });
    } else {
        resetPanopticonAwayState();
        if (eyeMode === 'reading' || eyeMode === 'away-lookup') eyeMode = 'idle';
    }

    resetPanopticonIdleCommentTimer();
}

function panopticonSleepWakeActive() {
    return eyeMode === 'sleeping' || eyeMode === 'waking';
}

function cancelPanopticonAuxLoop() {
    if (panopticonAuxId != null) {
        cancelAnimationFrame(panopticonAuxId);
        panopticonAuxId = null;
    }
}

function schedulePanopticonAuxLoop() {
    if (panopticonAuxId != null) return;

    const frame = () => {
        panopticonAuxId = null;
        if (!panopticonSleepWakeActive()) return;

        updatePanopticonVisibility();
        if (!animatePanopticonGodEye(performance.now())) {
            updatePanopticonSleepWake(performance.now());
        }

        if (panopticonSleepWakeActive()) {
            panopticonAuxId = requestAnimationFrame(frame);
        }
    };

    panopticonAuxId = requestAnimationFrame(frame);
}

function panopticonSleepCloseMs() {
    return perf.prefersReducedMotion ? 300 : PANOPTICON_GOD_CLOSE_MS;
}

function panopticonWakeTimings() {
    const rm = perf.prefersReducedMotion;
    return {
        peekMs: rm ? 280 : PANOPTICON_WAKE_PEEK_MS,
        blinkMs: rm ? 480 : PANOPTICON_WAKE_BLINK_MS,
        yawnMs: rm ? 320 : PANOPTICON_WAKE_YAWN_MS,
        settleMs: rm ? 180 : PANOPTICON_WAKE_SETTLE_MS,
    };
}

function applyPanopticonSleepVisual(shut, breatheY = 0) {
    const clamped = Math.max(0, Math.min(1, shut));
    applyPanopticonLidShut(clamped);
    if (panopticonInnerEl) {
        panopticonInnerEl.style.transform = breatheY ? `translateY(${breatheY}px)` : '';
    }
}

/** Round-cap arch for yawn (single smooth curve, same stroke/fill as normal lid). */
function panopticonYawnArchPath(intensity) {
    const k = smoothstep(Math.max(0, Math.min(1, intensity)));
    if (k < 0.001) return PANOPTICON_LID_CLOSED;

    const rise = k * 26;
    const yMid = 50;
    const yPeak = yMid - rise;
    const yLower = yMid + 3 + k * 5;
    return `M 8 ${yMid} C 26 ${yPeak}, 74 ${yPeak}, 92 ${yMid} C 74 ${yLower}, 26 ${yLower}, 8 ${yMid} Z`;
}

function applyPanopticonSocketPath(path, gazeStrength = 0) {
    panopticonLidEl?.setAttribute('d', path);

    if (path === PANOPTICON_LID_CLOSED) {
        panopticonClipPathEl?.setAttribute('d', 'M 8 50 L 92 50 L 92 50 L 8 50 Z');
        if (panopticonGazeEl) panopticonGazeEl.style.opacity = '0';
        return;
    }

    panopticonClipPathEl?.setAttribute('d', path);
    if (panopticonGazeEl) {
        panopticonGazeEl.style.opacity = String(Math.min(1, Math.max(0, gazeStrength)));
    }
}

function applyPanopticonYawnShape(progress) {
    const p = Math.max(0, Math.min(1, progress));

    if (p < 0.28) {
        const shut = PANOPTICON_WAKE_HALF_SHUT + (1 - PANOPTICON_WAKE_HALF_SHUT) * smoothstep(p / 0.28);
        lidShutNow = shut;
        applyPanopticonLidShut(shut);
        if (panopticonInnerEl) panopticonInnerEl.style.transform = '';
        return;
    }

    if (p < 0.72) {
        const archPhase = (p - 0.28) / 0.44;
        const intensity = Math.sin(Math.PI * archPhase);
        const path = panopticonYawnArchPath(intensity);
        lidShutNow = 1 - intensity * 0.82;
        applyPanopticonSocketPath(path, intensity * 0.45);
        if (panopticonInnerEl) panopticonInnerEl.style.transform = '';
        return;
    }

    const shut = 1 - smoothstep((p - 0.72) / 0.28) * (1 - PANOPTICON_WAKE_HALF_SHUT);
    lidShutNow = shut;
    applyPanopticonLidShut(shut);
    if (panopticonInnerEl) panopticonInnerEl.style.transform = '';
}

function easePanopticonWakeGaze() {
    panopticonGazeX += (0 - panopticonGazeX) * 0.18;
    panopticonGazeY += (0 - panopticonGazeY) * 0.18;
    panopticonGazeEl?.setAttribute('transform', `translate(${panopticonGazeX}, ${panopticonGazeY})`);
}

let panopticonGodActive = false;
let godEyeSequence = null;
let godEyeSeqStart = 0;
let godSymbolBag = null;
let godSymbolTick = 0;

function resetGodSymbolBag() {
    godSymbolBag = createBag(getGodModeSymbolsForPlatform());
}

function drawGodSymbol() {
    if (!godSymbolBag) resetGodSymbolBag();
    return godSymbolBag();
}

const PANOPTICON_MAX_GAZE = 14;
const PANOPTICON_REROLL_MS = 2800;
let panopticonTargetX = 0;
let panopticonTargetY = 0;
let panopticonGazeX = 0;
let panopticonGazeY = 0;
let rerollStart = 0;
let rerollUntil = 0;
let rerollSettleTarget = 0;
let angularVelocity = 0;
let rerollInitialVelocity = 0;
let rerollPhase = 'active';
let landStart = 0;
let landFromAngle = 0;
let landFromGazeX = 0;
let landFromGazeY = 0;

const PANOPTICON_LAND_MS = 500;
const PANOPTICON_EYEROLL_MS = 1300;
const PANOPTICON_STARE_MS = 2500;
let eyerollStart = 0;
let eyerollFromX = 0;
let eyerollFromY = 0;
let stareStart = 0;
let stareFromX = 0;
let stareFromY = 0;

function normalizeMod360(angle) {
    return ((angle % 360) + 360) % 360;
}

function nearestHorizontal(angle) {
    return Math.round(angle / 360) * 360;
}

function smoothstep(t) {
    const x = Math.max(0, Math.min(1, t));
    return x * x * (3 - 2 * x);
}

function rerollWobbleEnvelope(elapsedSec, durationSec, speedNorm) {
    const rampOut = smoothstep(Math.max(0, (durationSec - elapsedSec) / 0.65));
    const inertiaBlend = 0.45 + (1 - speedNorm) * 0.55;
    return inertiaBlend * rampOut;
}

function applyPanopticonGazeEase() {
    const ease = perf.prefersReducedMotion ? 0.08 : 0.14;
    panopticonGazeX += (panopticonTargetX - panopticonGazeX) * ease;
    panopticonGazeY += (panopticonTargetY - panopticonGazeY) * ease;
    panopticonGazeEl?.setAttribute('transform', `translate(${panopticonGazeX}, ${panopticonGazeY})`);
}

function setPanopticonCursor(clientX, clientY) {
    if (!panopticonEl || !panopticonEl.classList.contains('visible')) return;
    if (eyeMode !== 'idle' && eyeMode !== 'eyeroll' && eyeMode !== 'stare') return;

    const rect = panopticonInnerEl.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const len = Math.hypot(dx, dy) || 1;
    const influence = Math.min(len / (Math.min(window.innerWidth, window.innerHeight) * 0.4), 1);
    const maxGaze = perf.prefersReducedMotion ? PANOPTICON_MAX_GAZE * 0.45 : PANOPTICON_MAX_GAZE;

    panopticonTargetX = (dx / len) * maxGaze * influence;
    panopticonTargetY = (dy / len) * maxGaze * influence;
}

const panopticonTooltipEl = panopticonEl?.querySelector('.panopticon-tooltip:not(.panopticon-coffee-tooltip)');
const panopticonCoffeeTooltipEl = panopticonEl?.querySelector('.panopticon-coffee-tooltip');
const panopticonCoffeeIconEl = panopticonEl?.querySelector('.panopticon-coffee-icon');

function hidePanopticonTooltip() {
    if (panopticonTooltipEl) panopticonTooltipEl.hidden = true;
    if (panopticonCoffeeTooltipEl) panopticonCoffeeTooltipEl.hidden = true;
}

function updatePanopticonTooltip(clientX, clientY) {
    if (!panopticonTooltipEl || !panopticonInnerEl) return;
    if (!canShowPanopticonComment() || panopticonEl.classList.contains('pong-active')) {
        hidePanopticonTooltip();
        return;
    }

    // The cup is painted above the inner Eye; let its tooltip win in overlaps.
    // Like the Eye, it is pointer-transparent, so hit-test without adding a target.
    let overCoffee = false;
    if (panopticonCoffeeTooltipEl && panopticonCoffeeIconEl
        && panopticonEl.classList.contains('panopticon-coffee-time')) {
        const cup = panopticonCoffeeIconEl.getBoundingClientRect();
        overCoffee = cup.width > 0 && cup.height > 0
            && clientX >= cup.left && clientX <= cup.right
            && clientY >= cup.top && clientY <= cup.bottom;
    }
    if (panopticonCoffeeTooltipEl) panopticonCoffeeTooltipEl.hidden = !overCoffee;
    if (overCoffee) {
        panopticonTooltipEl.hidden = true;
        return;
    }

    // The Eye intentionally has pointer-events:none. Hit-test its visible
    // almond instead of making an invisible box intercept clicks or touches.
    const rect = panopticonInnerEl.getBoundingClientRect();
    if (!rect.width || !rect.height) {
        hidePanopticonTooltip();
        return;
    }
    const x = (clientX - rect.left - rect.width / 2) / (rect.width * 0.42);
    const y = (clientY - rect.top - rect.height / 2) / (rect.height * 0.29);
    panopticonTooltipEl.hidden = x * x + y * y > 1;
}

if (panopticonEl) {
    window.addEventListener('mousemove', (e) => {
        setPanopticonCursor(e.clientX, e.clientY);
        updatePanopticonTooltip(e.clientX, e.clientY);
    });
    document.addEventListener('mouseleave', hidePanopticonTooltip);
    window.addEventListener('blur', hidePanopticonTooltip);
    document.addEventListener('visibilitychange', hidePanopticonTooltip);
    const onTouchGaze = (e) => {
        const t = e.touches?.[0];
        if (t) setPanopticonCursor(t.clientX, t.clientY);
    };
    window.addEventListener('touchstart', onTouchGaze, { passive: true });
    window.addEventListener('touchmove', onTouchGaze, { passive: true });
}

function enterPanopticonReroll() {
    cancelPanopticonAwayActivity();
    cancelPanopticonCatEye();
    const mod = normalizeMod360(eyeAngle);
    const minSpins = perf.prefersReducedMotion ? 2 : 3;
    const extraSpins = perf.prefersReducedMotion ? 0 : Math.floor(Math.random() * 2);
    const toHorizontal = mod === 0 ? 0 : 360 - mod;
    rerollSettleTarget = nearestHorizontal(eyeAngle + toHorizontal + (minSpins + extraSpins) * 360);

    angularVelocity = perf.prefersReducedMotion ? 16 : 24 + Math.random() * 8;
    rerollInitialVelocity = angularVelocity;
    rerollPhase = 'active';

    eyeMode = 'reroll';
    rerollStart = performance.now();
    rerollUntil = rerollStart + (perf.prefersReducedMotion ? 1600 : PANOPTICON_REROLL_MS);

    panopticonEl?.classList.remove('flash-anim', 'dizzy');
    if (panopticonEl) {
        void panopticonEl.offsetWidth;
        panopticonEl.classList.add('flash-anim', 'dizzy');
    }
}

export function triggerPanopticonReroll() {
    if (!panopticonEl) return;
    enterPanopticonReroll();
}

export function triggerPanopticonEyeRoll() {
    if (!panopticonEl || !panopticonGazeEl) return;
    if (eyeMode === 'reroll') return;

    eyerollFromX = panopticonGazeX;
    eyerollFromY = panopticonGazeY;
    eyerollStart = performance.now();
    eyeMode = 'eyeroll';
}

export function triggerPanopticonCenterStare() {
    if (!panopticonEl || !panopticonGazeEl) return;
    if (eyeMode === 'reroll') return;

    stareFromX = panopticonGazeX;
    stareFromY = panopticonGazeY;
    stareStart = performance.now();
    eyeMode = 'stare';
}

export function triggerPanopticonSleep() {
    if (!panopticonEl) return;
    updatePanopticonVisibility();
    if (!panopticonEl.classList.contains('visible')) return;
    if (panopticonGodActive || (godEyeSequence && godEyeSequence !== 'open')) return;
    if (eyeMode === 'reroll') return;

    // Re-enter sleep cleanly even if a prior wake/noise left us mid-waking.
    if (eyeMode === 'sleeping') {
        schedulePanopticonAuxLoop();
        updatePanopticonSleepWake(performance.now());
        return;
    }

    cancelPanopticonAwayActivity();
    cancelPanopticonCatEye();
    hidePanopticonComment();
    clearPanopticonIdleCommentTimer();
    eyeMode = 'sleeping';
    const closeMs = panopticonSleepCloseMs();
    // Start partially closed so the first painted frame already reads as "going to sleep".
    sleepStart = document.hidden ? performance.now() - closeMs : performance.now() - closeMs * 0.25;
    lidShutNow = document.hidden ? 1 : 0.25;
    panopticonEl.classList.add('panopticon-sleeping');
    panopticonEl.classList.remove('panopticon-zzz');
    applyPanopticonLidShut(lidShutNow);
    schedulePanopticonAuxLoop();
    updatePanopticonSleepWake(performance.now());
}

export function triggerPanopticonWake() {
    if (!panopticonEl) return;
    if (eyeMode !== 'sleeping') return;
    panopticonEl.classList.remove('panopticon-zzz');
    resetPanopticonIdleCommentTimer();
    wakeFromShut = lidShutNow;
    eyeMode = 'waking';
    wakeStart = performance.now();
    schedulePanopticonAuxLoop();
    updatePanopticonSleepWake(performance.now());
}

function onCatEyeAudioEnded() {
    if (catEyePhase !== 'hold') return;
    catEyePhase = 'out';
    catEyeStart = performance.now();
    catEyeAudioEl = null;
}

export function triggerPanopticonCatEye(audioEl = null) {
    if (!panopticonEl?.classList.contains('visible')) return;
    if (godEyeSequence || panopticonGodActive) return;
    if (eyeMode === 'reroll') return;

    if (catEyeAudioEl && catEyeAudioEl !== audioEl) {
        catEyeAudioEl.removeEventListener('ended', onCatEyeAudioEnded);
    }
    catEyeAudioEl = audioEl || null;
    if (catEyeAudioEl) {
        catEyeAudioEl.addEventListener('ended', onCatEyeAudioEnded, { once: true });
    }

    catEyePhase = 'in';
    catEyeStart = performance.now();
}

export function isApril420() {
    try {
        const params = new URLSearchParams(globalThis.location?.search || '');
        if (params.has('420') || params.get('preview420') === '1') return true;
    } catch {
        /* non-browser */
    }
    const now = new Date();
    return now.getMonth() === 3 && now.getDate() === 20;
}

/** Local-timezone Christmas Day (Dec 25), or ?christmas / previewChristmas=1. */
export function isChristmas() {
    try {
        const params = new URLSearchParams(globalThis.location?.search || '');
        if (params.has('christmas') || params.get('previewChristmas') === '1') return true;
    } catch {
        /* non-browser */
    }
    const now = new Date();
    return now.getMonth() === 11 && now.getDate() === 25;
}

/**
 * Local-timezone day part for idle flavor comments and garden chrome.
 * Day: 06:00–17:59 · Evening: 18:00–05:59
 * Overrides: ?day / previewDay=1 · ?evening / previewEvening=1
 */
export function getPanopticonDayPart() {
    try {
        const params = new URLSearchParams(globalThis.location?.search || '');
        if (params.has('day') || params.get('previewDay') === '1') return 'day';
        if (params.has('evening') || params.get('previewEvening') === '1') return 'evening';
    } catch {
        /* non-browser */
    }
    const hour = new Date().getHours();
    return hour >= 6 && hour < 18 ? 'day' : 'evening';
}

/**
 * Dinner-hour idle lines only: 18:00–18:59 local.
 * After 19:00 the evening pool steps aside for general / late-night chatter.
 * Overrides: ?evening / previewEvening=1 force on · ?day / previewDay=1 force off
 */
export function isPanopticonEveningIdleHour(now = new Date()) {
    try {
        const params = new URLSearchParams(globalThis.location?.search || '');
        if (params.has('evening') || params.get('previewEvening') === '1') return true;
        if (params.has('day') || params.get('previewDay') === '1') return false;
    } catch {
        /* non-browser */
    }
    return now.getHours() === 18;
}

let panopticonDayPartTimer = null;
let panopticonCoffeeTimer = null;

const COFFEE_MODE_KEY = 'entropy-garden-coffee-mode-v1';

/** Settings toggle: keep the eye caffeinated (longer idle before sleep). */
export function isCoffeeModeEnabled() {
    try {
        return localStorage.getItem(COFFEE_MODE_KEY) === '1';
    } catch {
        return false;
    }
}

export function setCoffeeModeEnabled(on) {
    try {
        localStorage.setItem(COFFEE_MODE_KEY, on ? '1' : '0');
    } catch {
        /* private mode / quota */
    }
    syncPanopticonMorningCoffee();
    return isCoffeeModeEnabled();
}

/**
 * Local time 09:15–09:30 — coffee cup on the eye.
 * Overrides: ?coffee / ?previewCoffee=1 · settings COFFEE MODE
 */
export function isPanopticonMorningCoffeeTime(now = new Date()) {
    if (isCoffeeModeEnabled()) return true;
    try {
        const params = new URLSearchParams(globalThis.location?.search || '');
        if (params.has('coffee') || params.get('previewCoffee') === '1') return true;
    } catch {
        /* non-browser */
    }
    const hour = now.getHours();
    const minute = now.getMinutes();
    return hour === 9 && minute >= 15 && minute < 30;
}

function msUntilNextCoffeeBoundary(now = new Date()) {
    const next = new Date(now);
    next.setSeconds(0, 0);
    next.setMilliseconds(0);
    const hour = now.getHours();
    const minute = now.getMinutes();
    if (hour < 9 || (hour === 9 && minute < 15)) {
        next.setHours(9, 15, 0, 0);
    } else if (hour === 9 && minute < 30) {
        next.setHours(9, 30, 0, 0);
    } else {
        next.setDate(next.getDate() + 1);
        next.setHours(9, 15, 0, 0);
    }
    return Math.max(1000, next.getTime() - now.getTime() + 50);
}

function schedulePanopticonCoffeeSync() {
    if (typeof globalThis.setTimeout !== 'function') return;
    clearTimeout(panopticonCoffeeTimer);
    panopticonCoffeeTimer = setTimeout(() => {
        syncPanopticonMorningCoffee();
        schedulePanopticonCoffeeSync();
    }, msUntilNextCoffeeBoundary());
}

export function syncPanopticonMorningCoffee() {
    const coffeeTime = isPanopticonMorningCoffeeTime();
    panopticonEl?.classList.toggle('panopticon-coffee-time', coffeeTime);
    if (!coffeeTime && panopticonCoffeeTooltipEl) panopticonCoffeeTooltipEl.hidden = true;
}

/**
 * Clock angles from local time — 12 o'clock = 0deg, clockwise.
 * Sun = hour, moon = minute, star = second (drawn on the cipher canvas).
 */
export function getPanopticonClockAngles(now = new Date()) {
    const hours = now.getHours() % 12;
    const minutes = now.getMinutes();
    const seconds = now.getSeconds() + now.getMilliseconds() / 1000;
    const secondAngle = seconds * 6;
    const minuteAngle = minutes * 6 + seconds * 0.1;
    const hourAngle = hours * 30 + minutes * 0.5 + seconds * (0.5 / 60);
    return { hourAngle, minuteAngle, secondAngle };
}

function msUntilNextDayPartBoundary(now = new Date()) {
    const next = new Date(now);
    next.setSeconds(0, 0);
    const hour = now.getHours();
    if (hour < 6) {
        next.setHours(6, 0, 0, 0);
    } else if (hour < 18) {
        next.setHours(18, 0, 0, 0);
    } else {
        next.setDate(next.getDate() + 1);
        next.setHours(6, 0, 0, 0);
    }
    return Math.max(1000, next.getTime() - now.getTime() + 50);
}

function schedulePanopticonDayPartSync() {
    if (typeof globalThis.setTimeout !== 'function') return;
    clearTimeout(panopticonDayPartTimer);
    panopticonDayPartTimer = setTimeout(() => {
        syncPanopticonTimeOfDay();
        schedulePanopticonDayPartSync();
    }, msUntilNextDayPartBoundary());
}

function syncPanopticonTimeOfDay() {
    const part = getPanopticonDayPart();
    const isDay = part === 'day';
    document.body.classList.toggle('time-day', isDay);
    document.body.classList.toggle('time-evening', !isDay);
}

function syncPanopticonApril420() {
    const on = isApril420();
    document.body.classList.toggle('april-420', on);
    panopticonEl?.classList.toggle('panopticon-high', on);
    if (panopticonPupilEl) {
        panopticonPupilEl.setAttribute('r', String(on ? PANOPTICON_PUPIL_R_HIGH : PANOPTICON_PUPIL_R));
    }
}

function animatePanopticonHighIdle(now) {
    const t = now * 0.001;
    const droop = 0.34 + Math.sin(t * 1.2) * 0.05;
    applyPanopticonLidShut(droop);

    const driftX = Math.sin(t * 0.7) * 4 + Math.sin(t * 1.35) * 2;
    const driftY = Math.cos(t * 0.55) * 3 + Math.sin(t * 0.95) * 2;
    const ease = perf.prefersReducedMotion ? 0.07 : 0.05;

    panopticonGazeX += (panopticonTargetX + driftX - panopticonGazeX) * ease;
    panopticonGazeY += (panopticonTargetY + driftY - panopticonGazeY) * ease;
    panopticonGazeEl?.setAttribute('transform', `translate(${panopticonGazeX}, ${panopticonGazeY})`);
    panopticonInnerEl.style.transform = perf.prefersReducedMotion
        ? ''
        : `rotate(${Math.sin(t * 0.4) * 2.5}deg)`;
}

export function updatePanopticonVisibility() {
    if (!panopticonEl) return;

    const singularity = document.getElementById('singularity-overlay');
    const boss = document.getElementById('boss-key-overlay');
    const hidden = singularity?.style.display === 'flex' || boss?.classList.contains('active');
    panopticonEl.classList.toggle('visible', gardenHasStarted && !hidden);
    syncPanopticonApril420();
    syncPanopticonTimeOfDay();
    syncPanopticonMorningCoffee();
    if (panopticonDayPartTimer == null) schedulePanopticonDayPartSync();
    if (panopticonCoffeeTimer == null) schedulePanopticonCoffeeSync();
    if (panopticonLateNightTimer == null) {
        schedulePanopticonLateNightCommentSync();
        tryShowPanopticonLateNightComment();
    }
}

function horizontalOffset(angle) {
    const mod = normalizeMod360(angle);
    return mod > 180 ? mod - 360 : mod;
}

function finishPanopticonReroll() {
    eyeMode = 'idle';
    eyeAngle = 0;
    angularVelocity = 0;
    rerollPhase = 'active';
    panopticonEl?.classList.remove('dizzy', 'flash-anim');
    if (panopticonInnerEl) panopticonInnerEl.style.transform = '';
    panopticonGazeX += (panopticonTargetX - panopticonGazeX) * 0.2;
    panopticonGazeY += (panopticonTargetY - panopticonGazeY) * 0.2;
}

function beginPanopticonLand(displayAngle, gazeX, gazeY) {
    rerollPhase = 'land';
    landStart = performance.now();
    landFromAngle = horizontalOffset(displayAngle);
    landFromGazeX = gazeX;
    landFromGazeY = gazeY;
    angularVelocity = 0;
}

export function syncPanopticonRainbow() {
    const offset = parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue('--rainbow-offset')
    ) || 0;
    const cycle = (offset / 2) % 100;
    const transform = `translate(${-cycle}, 0)`;
    if (panopticonRainbowGradEl) {
        panopticonRainbowGradEl.setAttribute('gradientTransform', transform);
    }
    const godRainbow = document.getElementById('god-mode-rainbow') ?? godModeRainbowGradEl;
    if (godRainbow) {
        godRainbow.setAttribute('gradientTransform', transform);
    }
}

function panopticonLidPath(shut) {
    if (shut >= 0.98) return PANOPTICON_LID_CLOSED;

    const yTop = 12 + 38 * shut;
    const yBot = 88 - 38 * shut;
    return `M 8 50 C 28 ${yTop}, 72 ${yTop}, 92 50 C 72 ${yBot}, 28 ${yBot}, 8 50 Z`;
}

function setPanopticonScaleAtCenter(el, sx, sy, cx = 50, cy = 50) {
    if (!el) return;

    if (Math.abs(sx - 1) < 0.001 && Math.abs(sy - 1) < 0.001) {
        el.removeAttribute('transform');
        return;
    }

    el.setAttribute('transform', `translate(${cx} ${cy}) scale(${sx} ${sy}) translate(${-cx} ${-cy})`);
}

function resetPanopticonCatMorph() {
    panopticonIrisOuterEl?.removeAttribute('transform');
    panopticonIrisMidEl?.removeAttribute('transform');
    panopticonPupilEl?.removeAttribute('transform');
    panopticonIrisOuterEl?.style.removeProperty('opacity');
    panopticonIrisMidEl?.style.removeProperty('opacity');
}

function applyPanopticonCatMorph(morph) {
    const m = Math.max(0, Math.min(1, morph));

    if (m <= 0.001) {
        resetPanopticonCatMorph();
        return;
    }

    setPanopticonScaleAtCenter(panopticonIrisOuterEl, 1 - m * 0.48, 1 + m * 0.18);
    setPanopticonScaleAtCenter(panopticonIrisMidEl, 1 - m * 0.58, 1 + m * 0.42);
    setPanopticonScaleAtCenter(panopticonPupilEl, 1 - m * 0.68, 1 + m * 2.8);

    if (panopticonIrisOuterEl) {
        panopticonIrisOuterEl.style.opacity = String(0.55 * (1 - m));
    }
    if (panopticonIrisMidEl) {
        panopticonIrisMidEl.style.opacity = String(0.85 * (1 - m));
    }
}

function cancelPanopticonCatEye() {
    if (catEyeAudioEl) {
        catEyeAudioEl.removeEventListener('ended', onCatEyeAudioEnded);
        catEyeAudioEl = null;
    }
    catEyePhase = null;
    resetPanopticonCatMorph();
}

function animatePanopticonCatEye(now) {
    if (!catEyePhase) return;

    const morphMs = perf.prefersReducedMotion ? 280 : PANOPTICON_CAT_MORPH_MS;
    const holdMs = perf.prefersReducedMotion ? 520 : PANOPTICON_CAT_HOLD_MS;
    const elapsed = now - catEyeStart;

    if (catEyePhase === 'in') {
        applyPanopticonCatMorph(elapsed / morphMs);
        if (elapsed >= morphMs) {
            catEyePhase = 'hold';
            catEyeStart = now;
        }
        return;
    }

    if (catEyePhase === 'hold') {
        applyPanopticonCatMorph(1);
        if (catEyeAudioEl) {
            const d = catEyeAudioEl.duration;
            if (
                catEyeAudioEl.ended
                || (Number.isFinite(d) && d > 0 && catEyeAudioEl.currentTime >= d - 0.05)
                || elapsed > 15000
            ) {
                onCatEyeAudioEnded();
            }
            return;
        }
        if (elapsed >= holdMs) {
            catEyePhase = 'out';
            catEyeStart = now;
        }
        return;
    }

    if (catEyePhase === 'out') {
        applyPanopticonCatMorph(1 - smoothstep(Math.min(1, elapsed / morphMs)));
        if (elapsed >= morphMs) cancelPanopticonCatEye();
    }
}

function resetPanopticonLidGeometry() {
    cancelPanopticonCatEye();
    cancelPanopticonAuxLoop();
    panopticonEl?.classList.remove('panopticon-sleeping', 'panopticon-zzz');
    lidShutNow = 0;
    panopticonLidEl?.setAttribute('d', PANOPTICON_LID_OPEN);
    panopticonClipPathEl?.setAttribute('d', PANOPTICON_LID_OPEN);
    if (panopticonGazeEl) panopticonGazeEl.style.opacity = '1';
    if (panopticonInnerEl) panopticonInnerEl.style.transform = '';
}

function applyPanopticonLidShut(shut) {
    const path = panopticonLidPath(shut);
    panopticonLidEl?.setAttribute('d', path);

    if (shut >= 0.98) {
        panopticonClipPathEl?.setAttribute('d', 'M 8 50 L 92 50 L 92 50 L 8 50 Z');
        if (panopticonGazeEl) panopticonGazeEl.style.opacity = '0';
        return;
    }

    panopticonClipPathEl?.setAttribute('d', path);
    if (panopticonGazeEl) {
        const fade = shut <= 0.45 ? 1 : 1 - smoothstep((shut - 0.45) / 0.4);
        panopticonGazeEl.style.opacity = String(fade);
    }
}

function resetPanopticonGodStyling() {
    panopticonEl?.classList.remove('god-active', 'god-rainbow');
    hideGodModeTriangle();
    if (panopticonPupilEl) panopticonPupilEl.style.display = '';
    if (panopticonGodPupilEl) {
        panopticonGodPupilEl.style.display = 'none';
        resetGodPupilPosition(panopticonGodPupilEl);
    }
}

function resetPanopticonNormalPupil() {
    resetPanopticonGodStyling();
    resetPanopticonLidGeometry();
}

function enablePanopticonGodPupil() {
    panopticonEl?.classList.add('god-active', 'god-rainbow');
    showGodModeTriangle();
    if (panopticonPupilEl) panopticonPupilEl.style.display = 'none';
    if (panopticonGodPupilEl) {
        applyGodPupilSymbol(panopticonGodPupilEl, drawGodSymbol());
        panopticonGodPupilEl.style.display = 'block';
    }
    document.dispatchEvent(new CustomEvent('panopticon-god-active'));
    requestAnimationFrame(() => {
        syncGodModeTriangleSize();
        requestAnimationFrame(syncGodModeTriangleSize);
    });
}

export function setPanopticonGodMode(active) {
    if (active) {
        cancelPanopticonCatEye();
        panopticonGodActive = true;
        godEyeSequence = 'closing';
        godEyeSeqStart = performance.now();
        resetGodSymbolBag();
        godSymbolTick = 0;
        syncPanopticonCodeSequenceComments();
        return;
    }

    panopticonGodActive = false;
    if (godEyeSequence === 'open') {
        godEyeSequence = 'deactivating';
        godEyeSeqStart = performance.now();
        syncPanopticonCodeSequenceComments();
        return;
    }

    resetPanopticonNormalPupil();
    godEyeSequence = null;
    syncPanopticonCodeSequenceComments();
}

function animatePanopticonGodEye(now) {
    if (!godEyeSequence || !panopticonEl) return false;

    const closeMs = perf.prefersReducedMotion ? 300 : PANOPTICON_GOD_CLOSE_MS;
    const holdMs = perf.prefersReducedMotion ? 140 : PANOPTICON_GOD_HOLD_MS;
    const openMs = perf.prefersReducedMotion ? 300 : PANOPTICON_GOD_OPEN_MS;
    const elapsed = now - godEyeSeqStart;

    syncPanopticonRainbow();
    panopticonInnerEl.style.transform = '';

    if (godEyeSequence === 'closing') {
        const shut = smoothstep(Math.min(1, elapsed / closeMs));
        applyPanopticonLidShut(shut);
        applyPanopticonGazeEase();

        if (elapsed >= closeMs) {
            panopticonEl.classList.add('god-rainbow');
            godEyeSequence = 'closed';
            godEyeSeqStart = now;
        }
        return true;
    }

    if (godEyeSequence === 'closed') {
        applyPanopticonLidShut(1);
        panopticonEl.classList.add('god-rainbow');
        applyPanopticonGazeEase();

        if (elapsed >= holdMs) {
            godEyeSequence = 'opening';
            godEyeSeqStart = now;
        }
        return true;
    }

    if (godEyeSequence === 'opening') {
        const shut = 1 - smoothstep(Math.min(1, elapsed / openMs));
        applyPanopticonLidShut(shut);
        panopticonEl.classList.add('god-rainbow');
        applyPanopticonGazeEase();

        if (elapsed >= openMs) {
            enablePanopticonGodPupil();
            godEyeSequence = 'open';
            godSymbolTick = now;
        }
        return true;
    }

    if (godEyeSequence === 'open' && panopticonGodActive) {
        applyPanopticonLidShut(0);
        syncPanopticonRainbow();
        syncGodModeTriangleSize();

        if (now - godSymbolTick >= (perf.prefersReducedMotion ? 380 : PANOPTICON_GOD_SYMBOL_MS)) {
            if (panopticonGodPupilEl) {
                applyGodPupilSymbol(panopticonGodPupilEl, drawGodSymbol());
            }
            godSymbolTick = now;
        }

        applyPanopticonGazeEase();
        return true;
    }

    if (godEyeSequence === 'deactivating') {
        if (elapsed < closeMs) {
            const shut = smoothstep(elapsed / closeMs);
            applyPanopticonLidShut(shut);
            applyPanopticonGazeEase();
            return true;
        }

        if (elapsed < closeMs + holdMs) {
            applyPanopticonLidShut(1);
            resetPanopticonGodStyling();
            applyPanopticonGazeEase();
            return true;
        }

        const openElapsed = elapsed - closeMs - holdMs;
        const shut = 1 - smoothstep(Math.min(1, openElapsed / openMs));
        applyPanopticonLidShut(shut);
        applyPanopticonGazeEase();

        if (openElapsed >= openMs) {
            resetPanopticonNormalPupil();
            godEyeSequence = null;
        }
        return true;
    }

    return false;
}

/** @returns {boolean} true when sleep/wake consumed this frame */
function updatePanopticonSleepWake(now) {
    if (!panopticonGazeEl || !panopticonInnerEl) return false;

    if (eyeMode === 'sleeping') {
        const closeMs = panopticonSleepCloseMs();
        const elapsed = now - sleepStart;

        if (elapsed >= closeMs) {
            lidShutNow = PANOPTICON_SLEEP_REST_SHUT;
            applyPanopticonSleepVisual(lidShutNow);
            if (panopticonInnerEl) panopticonInnerEl.style.transform = '';
            panopticonEl?.classList.add('panopticon-zzz');
            return true;
        }

        panopticonEl?.classList.remove('panopticon-zzz');
        const shut = smoothstep(elapsed / closeMs) * PANOPTICON_SLEEP_REST_SHUT;
        lidShutNow = shut;
        applyPanopticonSleepVisual(shut);
        if (panopticonInnerEl) panopticonInnerEl.style.transform = '';
        return true;
    }

    if (eyeMode === 'waking') {
        panopticonEl?.classList.remove('panopticon-zzz');
        const elapsed = now - wakeStart;
        const { peekMs, blinkMs, yawnMs, settleMs } = panopticonWakeTimings();
        easePanopticonWakeGaze();

        if (elapsed < peekMs) {
            const t = smoothstep(elapsed / peekMs);
            const shut = wakeFromShut + (PANOPTICON_WAKE_HALF_SHUT - wakeFromShut) * t;
            lidShutNow = shut;
            applyPanopticonSleepVisual(shut);
            return true;
        }

        const blinkElapsed = elapsed - peekMs;
        if (blinkElapsed < blinkMs) {
            const wave = Math.abs(Math.sin((blinkElapsed / blinkMs) * PANOPTICON_WAKE_BLINK_COUNT * Math.PI));
            const shut = PANOPTICON_WAKE_HALF_SHUT
                + (PANOPTICON_WAKE_BLINK_SHUT - PANOPTICON_WAKE_HALF_SHUT) * wave;
            lidShutNow = shut;
            applyPanopticonSleepVisual(shut);
            return true;
        }

        const yawnElapsed = blinkElapsed - blinkMs;
        if (yawnElapsed < yawnMs) {
            applyPanopticonYawnShape(yawnElapsed / yawnMs);
            return true;
        }

        const settleElapsed = yawnElapsed - yawnMs;
        if (settleElapsed < settleMs) {
            const shut = PANOPTICON_WAKE_HALF_SHUT * (1 - smoothstep(settleElapsed / settleMs));
            lidShutNow = shut;
            applyPanopticonSleepVisual(shut);
            return true;
        }

        lidShutNow = 0;
        applyPanopticonSleepVisual(0);
        eyeMode = 'idle';
        panopticonEl?.classList.remove('panopticon-sleeping', 'panopticon-zzz');
        cancelPanopticonAuxLoop();
        if (!panopticonIdleCommentTimer) schedulePanopticonIdleCommentTimer();
        return true;
    }

    return false;
}

export function animatePanopticon() {
    if (!panopticonGazeEl || !panopticonInnerEl) return;

    updatePanopticonVisibility();
    if (!panopticonEl?.classList.contains('visible')) return;

    if (panopticonEl.classList.contains('god-rainbow')) {
        syncPanopticonRainbow();
    }

    if (animatePanopticonGodEye(performance.now())) return;

    if (updatePanopticonSleepWake(performance.now())) return;

    if (panopticonEl.classList.contains('pong-active')) return;

    animatePanopticonCatEye(performance.now());

    if (eyeMode === 'reading') {
        updatePanopticonReadingScan(performance.now());
        return;
    }

    if (eyeMode === 'away-lookup') {
        updatePanopticonAwayLookup(performance.now());
        return;
    }

    if (eyeMode === 'eyeroll') {
        if (isApril420()) applyPanopticonLidShut(0);
        const elapsed = performance.now() - eyerollStart;
        const duration = perf.prefersReducedMotion ? 900 : PANOPTICON_EYEROLL_MS;
        const p = Math.min(1, elapsed / duration);
        const rollTargetX = 5;
        const rollTargetY = -14;

        let towardRoll = 0;
        if (p <= 0.38) towardRoll = smoothstep(p / 0.38);
        else if (p <= 0.58) towardRoll = 1;
        else towardRoll = 1 - smoothstep((p - 0.58) / 0.42);

        const rolledX = eyerollFromX + (rollTargetX - eyerollFromX) * towardRoll;
        const rolledY = eyerollFromY + (rollTargetY - eyerollFromY) * towardRoll;
        const returnT = p > 0.58 ? smoothstep((p - 0.58) / 0.42) : 0;

        panopticonGazeX = rolledX + (panopticonTargetX - rolledX) * returnT;
        panopticonGazeY = rolledY + (panopticonTargetY - rolledY) * returnT;
        panopticonInnerEl.style.transform = '';
        panopticonGazeEl.setAttribute('transform', `translate(${panopticonGazeX}, ${panopticonGazeY})`);

        if (p >= 1) eyeMode = 'idle';
        return;
    }

    if (eyeMode === 'stare') {
        if (isApril420()) applyPanopticonLidShut(0);
        const elapsed = performance.now() - stareStart;
        const duration = perf.prefersReducedMotion ? 1800 : PANOPTICON_STARE_MS;
        const arriveT = smoothstep(Math.min(1, elapsed / 320));
        const leaveStart = duration * 0.62;
        const leaveT = elapsed > leaveStart ? smoothstep((elapsed - leaveStart) / (duration - leaveStart)) : 0;

        if (leaveT === 0) {
            panopticonGazeX = stareFromX * (1 - arriveT);
            panopticonGazeY = stareFromY * (1 - arriveT);
        } else {
            panopticonGazeX = panopticonTargetX * leaveT;
            panopticonGazeY = panopticonTargetY * leaveT;
        }

        panopticonInnerEl.style.transform = '';
        panopticonGazeEl.setAttribute('transform', `translate(${panopticonGazeX}, ${panopticonGazeY})`);

        if (elapsed >= duration) eyeMode = 'idle';
        return;
    }

    if (eyeMode === 'reroll') {
        if (isApril420()) applyPanopticonLidShut(0);
        const now = performance.now();

        if (rerollPhase === 'land') {
            const landMs = perf.prefersReducedMotion ? 320 : PANOPTICON_LAND_MS;
            const landT = smoothstep((now - landStart) / landMs);
            const angle = landFromAngle * (1 - landT);

            panopticonInnerEl.style.transform = landT < 1 ? `rotate(${angle}deg)` : '';
            panopticonGazeX = landFromGazeX * (1 - landT);
            panopticonGazeY = landFromGazeY * (1 - landT);
            panopticonGazeEl.setAttribute('transform', `translate(${panopticonGazeX}, ${panopticonGazeY})`);

            if (landT >= 1) finishPanopticonReroll();
            return;
        }

        const elapsed = now - rerollStart;
        const duration = rerollUntil - rerollStart;
        const t = elapsed / 1000;
        const durationSec = duration / 1000;

        eyeAngle += angularVelocity;
        angularVelocity *= perf.prefersReducedMotion ? 0.965 : 0.978;

        const speedNorm = rerollInitialVelocity > 0
            ? Math.min(1, Math.abs(angularVelocity) / rerollInitialVelocity)
            : 0;
        const envelope = rerollWobbleEnvelope(t, durationSec, speedNorm);

        const settleT = speedNorm < 0.1 && elapsed > duration * 0.4
            ? smoothstep((elapsed - duration * 0.4) / (duration * 0.6))
            : 0;
        const baseAngle = eyeAngle + (rerollSettleTarget - eyeAngle) * settleT * 0.15;

        const wobbleDeg =
            Math.sin(t * 8.5) * 13 * envelope +
            Math.sin(t * 12.8) * 5.5 * envelope +
            angularVelocity * 1.25;
        const displayAngle = baseAngle + wobbleDeg;
        panopticonInnerEl.style.transform = `rotate(${displayAngle}deg)`;

        const wobbleX = (Math.sin(t * 11.2) * 7.5 + Math.cos(t * 7.8) * 5) * envelope;
        const wobbleY = (Math.cos(t * 9.8) * 7.5 + Math.sin(t * 7.1) * 5) * envelope;
        const gazeEase = perf.prefersReducedMotion ? 0.08 : 0.11;
        panopticonGazeX += (0 - panopticonGazeX) * gazeEase;
        panopticonGazeY += (0 - panopticonGazeY) * gazeEase;
        const gazeX = panopticonGazeX + wobbleX;
        const gazeY = panopticonGazeY + wobbleY;
        panopticonGazeEl.setAttribute('transform', `translate(${gazeX}, ${gazeY})`);

        const readyToLand = elapsed > 700 && Math.abs(angularVelocity) < 0.4;
        const timedOut = now >= rerollUntil;

        if (readyToLand || timedOut) {
            beginPanopticonLand(displayAngle, gazeX, gazeY);
        }
        return;
    }

    if (
        isApril420() &&
        eyeMode === 'idle' &&
        !panopticonGodActive &&
        !panopticonEl.classList.contains('pong-active')
    ) {
        animatePanopticonHighIdle(performance.now());
        return;
    }

    panopticonInnerEl.style.transform = '';
    applyPanopticonGazeEase();
}


export function playMeow() {
    triggerPanopticonCatEye(sfx.meow);
    playSound(sfx.meow);
}
