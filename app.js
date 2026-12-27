import {
    saveRomToCache,
    getCachedRom,
    getRomByName,
    listCachedRoms,
    touchRomLastPlayed,
    loadSram,
    saveSram,
    saveQuickState,
    loadQuickState,
    loadLatestQuickState,
    listQuickStateSlots,
    deleteQuickState,
    exportSaveFile,
    importSaveFile
} from './storage.js';

let currentRomName = '';
let isEmulatorInitialized = false;

// 0. Non-blocking inline status toast
const statusToastEl = document.getElementById('status-toast');
let statusToastTimer = null;

export function showStatus(message, isAccent = false, duration = 2600) {
    if (!statusToastEl) return;
    if (statusToastTimer) {
        clearTimeout(statusToastTimer);
        statusToastTimer = null;
    }
    statusToastEl.textContent = message;
    statusToastEl.classList.toggle('accent', Boolean(isAccent));
    statusToastEl.classList.add('visible');

    if (duration > 0) {
        statusToastTimer = setTimeout(() => {
            statusToastEl.classList.remove('visible', 'accent');
            statusToastTimer = null;
        }, duration);
    }
}
window.__ndsShowStatus = showStatus;

// 1. Service Worker registration (auto-refresh once when a new SW takes over)
if ('serviceWorker' in navigator) {
    let swRefreshing = false;
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (hadController && !swRefreshing) {
            swRefreshing = true;
            window.location.reload();
        }
    });
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch(err => console.error(err));
    });
}

// 2. Audio mute control (Mute / Unmute)
window.__ndsMuted = localStorage.getItem('nds_muted') === 'true';
const btnMute = document.getElementById('btn-mute');

function updateMuteUI() {
    if (!btnMute) return;
    btnMute.textContent = window.__ndsMuted ? 'Muted' : 'Sound';
    btnMute.classList.toggle('muted', window.__ndsMuted);
    if (window.__desmondSetMute) {
        window.__desmondSetMute(window.__ndsMuted);
    }
}
updateMuteUI();

if (btnMute) {
    btnMute.addEventListener('click', () => {
        window.__ndsMuted = !window.__ndsMuted;
        localStorage.setItem('nds_muted', window.__ndsMuted);
        updateMuteUI();
    });
}

// 2.5 Haptic feedback (Vibration API — supported on Android, silent no-op on iOS)
window.__ndsHaptics = localStorage.getItem('nds_haptics') !== 'false';
const btnHaptics = document.getElementById('btn-haptics');
let lastVibrateAt = 0;

window.__ndsVibrate = (duration = 12) => {
    if (!window.__ndsHaptics || typeof navigator.vibrate !== 'function') return;
    const now = performance.now();
    if (now - lastVibrateAt < 25) return;
    lastVibrateAt = now;
    try {
        navigator.vibrate(duration);
    } catch (_) {
        // Ignore browsers that block vibration
    }
};

function updateHapticsUI() {
    if (!btnHaptics) return;
    btnHaptics.textContent = window.__ndsHaptics ? 'Haptics: On' : 'Haptics: Off';
    btnHaptics.classList.toggle('off', !window.__ndsHaptics);
}
updateHapticsUI();

if (btnHaptics) {
    btnHaptics.addEventListener('click', () => {
        window.__ndsHaptics = !window.__ndsHaptics;
        localStorage.setItem('nds_haptics', window.__ndsHaptics);
        updateHapticsUI();
        if (window.__ndsHaptics) {
            window.__ndsVibrate(15);
        }
    });
}

// 2.6 Theme toggle (Dark / Light)
const btnTheme = document.getElementById('btn-theme');
const metaThemeColor = document.getElementById('meta-theme-color');
let currentTheme = localStorage.getItem('nds_theme') === 'light' ? 'light' : 'dark';

function applyTheme(theme) {
    currentTheme = theme;
    if (theme === 'light') {
        document.documentElement.setAttribute('data-theme', 'light');
    } else {
        document.documentElement.removeAttribute('data-theme');
    }
    if (btnTheme) {
        btnTheme.textContent = theme === 'light' ? 'Dark' : 'Light';
    }
    if (metaThemeColor) {
        metaThemeColor.setAttribute('content', theme === 'light' ? '#f7f6f2' : '#02060c');
    }
}
applyTheme(currentTheme);

if (btnTheme) {
    btnTheme.addEventListener('click', () => {
        const nextTheme = currentTheme === 'light' ? 'dark' : 'light';
        localStorage.setItem('nds_theme', nextTheme);
        applyTheme(nextTheme);
    });
}

// 2.7 Gameplay controls: Pause, Speed (1x / 2x), Mic, Background Auto-State
const btnPause = document.getElementById('btn-pause');
const btnSpeed = document.getElementById('btn-speed');
const btnMic = document.getElementById('btn-mic');
const btnAutoState = document.getElementById('btn-autostate');
const btnScreenLayout = document.getElementById('btn-screen-layout');
const btnHideGamepad = document.getElementById('btn-hide-gamepad');
const btnGamepadLayout = document.getElementById('btn-gamepad-layout');
const gamepadStatusEl = document.getElementById('gamepad-status');
const hintPadAB = document.getElementById('hint-pad-ab');
const hintPadXY = document.getElementById('hint-pad-xy');

const SCREEN_LAYOUTS = [
    { id: 'stacked', label: 'Stacked' },
    { id: 'side', label: 'Side-by-Side' },
    { id: 'focus-bottom', label: 'Focus Bottom' },
    { id: 'focus-top', label: 'Focus Top' }
];

let isPaused = false;
let speedMultiplier = 1;
let isMicActive = false;
let autoStateEnabled = localStorage.getItem('nds_autostate') !== 'false';
let screenLayout = SCREEN_LAYOUTS.some((l) => l.id === localStorage.getItem('nds_screen_layout'))
    ? localStorage.getItem('nds_screen_layout')
    : 'stacked';
let isGamepadHidden = localStorage.getItem('nds_hide_gamepad') === 'true';
let gamepadLayout = localStorage.getItem('nds_gamepad_layout') === 'xbox' ? 'xbox' : 'nintendo';
let layoutRafId = null;
window.__ndsGamepadLayout = gamepadLayout;

function updatePauseUI() {
    if (!btnPause) return;
    btnPause.disabled = !currentRomName;
    btnPause.textContent = isPaused ? 'Resume' : 'Pause';
    btnPause.classList.toggle('paused', isPaused);
    if (window.__desmondSetPause && currentRomName) {
        window.__desmondSetPause(isPaused);
    }
}

function updateSpeedUI() {
    if (!btnSpeed) return;
    btnSpeed.textContent = speedMultiplier >= 2 ? 'Speed: 2×' : 'Speed: 1×';
    btnSpeed.classList.toggle('fast', speedMultiplier >= 2);
    if (window.__desmondSetSpeed) {
        window.__desmondSetSpeed(speedMultiplier);
    }
}

function updateMicUI() {
    if (!btnMic) return;
    btnMic.textContent = isMicActive ? 'Mic: On' : 'Mic: Off';
    btnMic.classList.toggle('active', isMicActive);
    window.__ndsKeys = window.__ndsKeys || {};
    window.__ndsKeys['mic'] = isMicActive;
    if (window.__desmondSetMic) {
        window.__desmondSetMic(isMicActive);
    }
}

function updateAutoStateUI() {
    if (!btnAutoState) return;
    btnAutoState.textContent = autoStateEnabled ? 'Auto-State: On' : 'Auto-State: Off';
    btnAutoState.classList.toggle('off', !autoStateEnabled);
}

function updateScreenLayoutUI() {
    if (btnScreenLayout) {
        const current = SCREEN_LAYOUTS.find((l) => l.id === screenLayout) || SCREEN_LAYOUTS[0];
        btnScreenLayout.textContent = `Layout: ${current.label}`;
        btnScreenLayout.classList.toggle('custom', screenLayout !== 'stacked');
    }
    scheduleLayoutUpdate();
}

function updateHideGamepadUI() {
    document.body.classList.toggle('gamepad-hidden', isGamepadHidden);
    if (btnHideGamepad) {
        btnHideGamepad.textContent = isGamepadHidden ? 'Gamepad: Hidden' : 'Gamepad: Shown';
        btnHideGamepad.classList.toggle('hidden-pad', isGamepadHidden);
    }
    scheduleLayoutUpdate();
}

function updateGamepadLayoutUI() {
    const isXbox = gamepadLayout === 'xbox';
    window.__ndsGamepadLayout = gamepadLayout;
    if (btnGamepadLayout) {
        btnGamepadLayout.textContent = isXbox ? 'Pad: Xbox' : 'Pad: Nintendo';
        btnGamepadLayout.classList.toggle('xbox', isXbox);
    }
    if (hintPadAB) {
        hintPadAB.textContent = isXbox ? 'A / B (South / East)' : 'B / A (East / South)';
    }
    if (hintPadXY) {
        hintPadXY.textContent = isXbox ? 'X / Y (West / North)' : 'Y / X (North / West)';
    }
    if (window.__desmondSetGamepadLayout) {
        window.__desmondSetGamepadLayout(gamepadLayout);
    }
}

function formatGamepadName(id) {
    if (!id) return 'Controller';
    return id.replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+/g, ' ').trim() || 'Controller';
}

function refreshGamepadStatus() {
    if (!gamepadStatusEl) return;
    let activePad = null;
    if (typeof navigator.getGamepads === 'function') {
        const pads = navigator.getGamepads();
        if (pads) {
            for (let i = 0; i < pads.length; i++) {
                if (pads[i] && pads[i].connected) {
                    activePad = pads[i];
                    if (pads[i].mapping === 'standard') break;
                }
            }
        }
    }
    if (activePad) {
        gamepadStatusEl.textContent = `Connected: ${formatGamepadName(activePad.id)}`;
        gamepadStatusEl.classList.add('connected');
    } else {
        gamepadStatusEl.textContent = 'No controller connected';
        gamepadStatusEl.classList.remove('connected');
    }
}

window.addEventListener('gamepadconnected', (e) => {
    refreshGamepadStatus();
    const name = formatGamepadName(e.gamepad && e.gamepad.id);
    showStatus(`Controller connected: ${name}`, true, 3000);
});

window.addEventListener('gamepaddisconnected', () => {
    refreshGamepadStatus();
    showStatus('Controller disconnected.', false, 2400);
});

window.__onDesmondToggleSpeed = () => {
    speedMultiplier = speedMultiplier >= 2 ? 1 : 2;
    updateSpeedUI();
    showStatus(speedMultiplier >= 2 ? 'Fast-forward 2×.' : 'Normal speed 1×.', speedMultiplier >= 2, 1600);
};

updatePauseUI();
updateSpeedUI();
updateMicUI();
updateAutoStateUI();
updateScreenLayoutUI();
updateHideGamepadUI();
updateGamepadLayoutUI();
refreshGamepadStatus();

if (btnPause) {
    btnPause.addEventListener('click', () => {
        if (!currentRomName) {
            showStatus('Start a game first.');
            return;
        }
        isPaused = !isPaused;
        updatePauseUI();
        showStatus(isPaused ? 'Paused.' : 'Resumed.', !isPaused, 1600);
    });
}

if (btnSpeed) {
    btnSpeed.addEventListener('click', () => {
        speedMultiplier = speedMultiplier >= 2 ? 1 : 2;
        updateSpeedUI();
        showStatus(speedMultiplier >= 2 ? 'Fast-forward 2×.' : 'Normal speed 1×.', speedMultiplier >= 2, 1600);
    });
}

if (btnMic) {
    btnMic.addEventListener('click', () => {
        isMicActive = !isMicActive;
        updateMicUI();
        showStatus(isMicActive ? 'Microphone active.' : 'Microphone off.', isMicActive, 1600);
    });
}

if (btnAutoState) {
    btnAutoState.addEventListener('click', () => {
        autoStateEnabled = !autoStateEnabled;
        localStorage.setItem('nds_autostate', autoStateEnabled);
        updateAutoStateUI();
    });
}

if (btnScreenLayout) {
    btnScreenLayout.addEventListener('click', () => {
        const idx = SCREEN_LAYOUTS.findIndex((l) => l.id === screenLayout);
        const next = SCREEN_LAYOUTS[(idx + 1) % SCREEN_LAYOUTS.length];
        screenLayout = next.id;
        localStorage.setItem('nds_screen_layout', screenLayout);
        updateScreenLayoutUI();
        showStatus(`Screen layout: ${next.label}.`, screenLayout !== 'stacked', 1800);
    });
}

if (btnHideGamepad) {
    btnHideGamepad.addEventListener('click', () => {
        isGamepadHidden = !isGamepadHidden;
        localStorage.setItem('nds_hide_gamepad', isGamepadHidden);
        updateHideGamepadUI();
        showStatus(isGamepadHidden ? 'Virtual gamepad hidden.' : 'Virtual gamepad shown.', isGamepadHidden, 1800);
    });
}

if (btnGamepadLayout) {
    btnGamepadLayout.addEventListener('click', () => {
        gamepadLayout = gamepadLayout === 'xbox' ? 'nintendo' : 'xbox';
        localStorage.setItem('nds_gamepad_layout', gamepadLayout);
        updateGamepadLayoutUI();
        showStatus(
            gamepadLayout === 'xbox' ? 'Controller layout: Xbox (A/B matched).' : 'Controller layout: Nintendo (positional).',
            true,
            2200
        );
    });
}

// 3. Dropdown menus (Save States, .sav, and Settings)
const btnStatesToggle = document.getElementById('btn-states-toggle');
const statesDrawer = document.getElementById('states-drawer');
const statesListEl = document.getElementById('states-list');
const btnMenuToggle = document.getElementById('btn-menu-toggle');
const savDrawer = document.getElementById('sav-drawer');
const btnSettingsToggle = document.getElementById('btn-settings-toggle');
const settingsDrawer = document.getElementById('settings-drawer');
const btnControlsToggle = document.getElementById('btn-controls-toggle');
const controlsHints = document.getElementById('controls-hints');

const menuPairs = [
    { toggle: btnStatesToggle, drawer: statesDrawer },
    { toggle: btnMenuToggle, drawer: savDrawer },
    { toggle: btnSettingsToggle, drawer: settingsDrawer }
].filter((pair) => pair.toggle && pair.drawer);

function setControlsHintsOpen(isOpen) {
    if (!btnControlsToggle || !controlsHints) return;
    controlsHints.hidden = !isOpen;
    btnControlsToggle.classList.toggle('open', isOpen);
    btnControlsToggle.setAttribute('aria-expanded', String(isOpen));
}

function closeAllMenus(exceptDrawer = null) {
    menuPairs.forEach(({ toggle, drawer }) => {
        if (drawer !== exceptDrawer) {
            drawer.classList.remove('open');
            toggle.classList.remove('open');
            if (drawer === settingsDrawer) {
                setControlsHintsOpen(false);
            }
        }
    });
}

menuPairs.forEach(({ toggle, drawer }) => {
    toggle.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = !drawer.classList.contains('open');
        closeAllMenus(willOpen ? drawer : null);
        drawer.classList.toggle('open', willOpen);
        toggle.classList.toggle('open', willOpen);
        if (willOpen && drawer === statesDrawer) {
            renderStatesList();
        }
        if (!willOpen && drawer === settingsDrawer) {
            setControlsHintsOpen(false);
        }
    });
});

if (btnControlsToggle && controlsHints) {
    btnControlsToggle.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = controlsHints.hidden;
        setControlsHintsOpen(willOpen);
        if (willOpen) refreshGamepadStatus();
    });
}

// Close menus when clicking outside
document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.menu-container')) {
        closeAllMenus();
    }
});

// Automatically intercept in-game saves (.sav) from the Desmond core into IndexedDB
window.__onDesmondAutoSave = async (uint8Array) => {
    if (currentRomName && uint8Array && uint8Array.byteLength > 0) {
        await saveSram(currentRomName, uint8Array);
        console.log('In-game autosave (.sav) written to IndexedDB:', currentRomName);
    }
};

// 4. Continue button & Multi-ROM Library on startup
function formatTimestamp(ts) {
    if (!ts) return 'saved';
    const d = new Date(ts);
    const now = new Date();
    const sameDay =
        d.getFullYear() === now.getFullYear() &&
        d.getMonth() === now.getMonth() &&
        d.getDate() === now.getDate();
    if (sameDay) {
        return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function cleanRomTitle(romName) {
    return romName.replace(/\.nds$/i, '');
}

async function renderRomLibrary() {
    const libraryEl = document.getElementById('rom-library');
    const idleNoteEl = document.getElementById('idle-note');
    const btnContinue = document.getElementById('btn-continue');
    if (!libraryEl) return;

    try {
        const roms = await listCachedRoms();
        if (btnContinue) {
            btnContinue.disabled = roms.length === 0;
        }
        if (!roms.length) {
            libraryEl.hidden = true;
            libraryEl.replaceChildren();
            return;
        }

        if (idleNoteEl) {
            idleNoteEl.textContent = 'load a .nds file or pick a recent game';
        }

        libraryEl.replaceChildren();
        const heading = document.createElement('span');
        heading.className = 'rom-library-heading';
        heading.textContent = 'Library';
        libraryEl.appendChild(heading);

        roms.forEach((rom) => {
            const btn = document.createElement('button');
            btn.className = 'rom-library-item';
            btn.type = 'button';

            const nameSpan = document.createElement('span');
            nameSpan.className = 'rom-library-name';
            nameSpan.textContent = cleanRomTitle(rom.name);

            const metaSpan = document.createElement('span');
            metaSpan.className = 'rom-library-meta';
            metaSpan.textContent = rom.lastPlayed ? `last played ${formatTimestamp(rom.lastPlayed)}` : 'saved locally';

            btn.appendChild(nameSpan);
            btn.appendChild(metaSpan);
            btn.addEventListener('click', async () => {
                try {
                    const entry = await getRomByName(rom.name);
                    if (entry && entry.data) {
                        loadEmulatorAndRun(entry.name, entry.data, true);
                    } else {
                        showStatus('Failed to load saved ROM.');
                    }
                } catch (err) {
                    console.error('Failed to open ROM from library:', err);
                    showStatus('Failed to load saved ROM.');
                }
            });

            libraryEl.appendChild(btn);
        });

        libraryEl.hidden = false;
    } catch (error) {
        console.error('Failed to read ROM library from IndexedDB:', error);
    }
}

document.addEventListener('DOMContentLoaded', async () => {
    const btnContinue = document.getElementById('btn-continue');
    if (btnContinue) {
        btnContinue.addEventListener('click', async () => {
            try {
                const cachedRom = await getCachedRom();
                if (cachedRom && cachedRom.data) {
                    loadEmulatorAndRun(cachedRom.name, cachedRom.data, true);
                } else {
                    showStatus('No saved ROM found.');
                }
            } catch (error) {
                console.error('Failed to read ROM from IndexedDB:', error);
                showStatus('Failed to load saved ROM.');
            }
        });
    }
    await renderRomLibrary();
    scheduleLayoutUpdate();
});

// 5. Load a new ROM
document.getElementById('rom-input').addEventListener('change', async (event) => {
    const file = event.target.files[0];
    if (!file) return;

    try {
        const arrayBuffer = await file.arrayBuffer();
        await saveRomToCache(file.name, arrayBuffer);
        document.getElementById('btn-continue').disabled = false;
        loadEmulatorAndRun(file.name, arrayBuffer, true);
        event.target.value = '';
    } catch (error) {
        console.error('Failed to read ROM file:', error);
        showStatus('Failed to read ROM file.');
    }
});

// 6. Initialize desmond.js and start the game
async function loadEmulatorAndRun(romName, arrayBuffer, restoreQuickState = true) {
    currentRomName = romName;
    isPaused = false;
    isMicActive = false;
    closeAllMenus();
    enableExitGuard();
    touchRomLastPlayed(romName).catch(() => {});

    const displayArea = document.getElementById('display-area');
    if (displayArea) displayArea.classList.add('is-running');

    const [savedSram, savedQuickState] = await Promise.all([
        loadSram(romName),
        restoreQuickState ? loadLatestQuickState(romName) : Promise.resolve(null)
    ]);

    window.__pendingSaveData = savedSram || null;
    window.__pendingQuickState = savedQuickState || null;

    if (!isEmulatorInitialized) {
        await new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = 'core/desmond.js';
            script.onload = resolve;
            script.onerror = reject;
            document.body.appendChild(script);
        });
        isEmulatorInitialized = true;
    }

    updateMuteUI();
    updatePauseUI();
    updateSpeedUI();
    updateMicUI();
    updateGamepadLayoutUI();

    const blob = new Blob([arrayBuffer], { type: 'application/octet-stream' });
    const romUrl = URL.createObjectURL(blob);
    const player = document.getElementById('player');

    const startPlayer = () => {
        player.loadURL(romUrl, () => {
            fixDesmondLayout(player);
        });
        setTimeout(() => fixDesmondLayout(player), 300);
    };

    if (player && typeof player.loadURL === 'function') {
        startPlayer();
    } else {
        setTimeout(startPlayer, 350);
    }
}

// Responsive 4:3 screen scaling (exact 256:192 aspect ratio across all modes & viewports)
function scheduleLayoutUpdate() {
    if (layoutRafId !== null) return;
    layoutRafId = requestAnimationFrame(() => {
        layoutRafId = null;
        updateScreenLayout();
    });
}

function updateScreenLayout() {
    const layoutEl = document.querySelector('.emulator-layout');
    const displayArea = document.getElementById('display-area');
    if (!layoutEl || !displayArea) return;

    const isWide = window.matchMedia('(min-width: 650px), (orientation: landscape)').matches;
    const layoutRect = layoutEl.getBoundingClientRect();
    let maxW = Math.max(160, layoutRect.width - 16);
    let maxH = Math.max(160, layoutRect.height - 12);

    if (!isGamepadHidden) {
        if (isWide) {
            // Reserve horizontal space for side controls and bottom system buttons
            const sideReserve = Math.min(340, Math.max(220, layoutRect.width * 0.34));
            maxW = Math.max(180, layoutRect.width - sideReserve);
            maxH = Math.max(160, layoutRect.height - 52);
        } else {
            // Measure actual portrait controls + system buttons so Select/Start never clip
            const controlsEl = document.querySelector('.controls-overlay');
            const sysEl = document.querySelector('.system-buttons');
            const controlsH = (controlsEl ? controlsEl.getBoundingClientRect().height : 170) +
                (sysEl ? sysEl.getBoundingClientRect().height + 16 : 46);
            maxH = Math.max(160, layoutRect.height - controlsH - 12);
        }
    }

    let dir = 'column';
    let gap = 0;
    let topW = 256;
    let topH = 192;
    let botW = 256;
    let botH = 192;
    let totalW = 256;
    let totalH = 384;

    if (screenLayout === 'side') {
        dir = 'row';
        gap = 4;
        const w = Math.floor(Math.min((maxW - gap) / 2, maxH * (4 / 3)));
        const h = Math.floor(w * 0.75);
        topW = botW = w;
        topH = botH = h;
        totalW = w * 2 + gap;
        totalH = h;
    } else if (screenLayout === 'focus-bottom' || screenLayout === 'focus-top') {
        const secondaryRatio = 0.45;
        gap = 4;
        if (isWide) {
            dir = 'row';
            const primaryW = Math.floor(Math.min((maxW - gap) / (1 + secondaryRatio), maxH * (4 / 3)));
            const primaryH = Math.floor(primaryW * 0.75);
            const secW = Math.floor(primaryW * secondaryRatio);
            const secH = Math.floor(secW * 0.75);
            if (screenLayout === 'focus-bottom') {
                topW = secW; topH = secH;
                botW = primaryW; botH = primaryH;
            } else {
                topW = primaryW; topH = primaryH;
                botW = secW; botH = secH;
            }
            totalW = primaryW + secW + gap;
            totalH = primaryH;
        } else {
            dir = 'column';
            const primaryW = Math.floor(Math.min(maxW, (maxH - gap) / (0.75 * (1 + secondaryRatio))));
            const primaryH = Math.floor(primaryW * 0.75);
            const secW = Math.floor(primaryW * secondaryRatio);
            const secH = Math.floor(secW * 0.75);
            if (screenLayout === 'focus-bottom') {
                topW = secW; topH = secH;
                botW = primaryW; botH = primaryH;
            } else {
                topW = primaryW; topH = primaryH;
                botW = secW; botH = secH;
            }
            totalW = primaryW;
            totalH = primaryH + secH + gap;
        }
    } else {
        // Default 'stacked' (two equal 4:3 screens)
        dir = 'column';
        gap = 0;
        const w = Math.floor(Math.min(maxW, maxH / 1.5));
        const h = Math.floor(w * 0.75);
        topW = botW = w;
        topH = botH = h;
        totalW = w;
        totalH = h * 2;
    }

    const rootStyle = displayArea.style;
    rootStyle.setProperty('--display-dir', dir);
    rootStyle.setProperty('--display-gap', `${gap}px`);
    rootStyle.setProperty('--display-w', `${totalW}px`);
    rootStyle.setProperty('--display-h', `${totalH}px`);
    rootStyle.setProperty('--top-w', `${topW}px`);
    rootStyle.setProperty('--top-h', `${topH}px`);
    rootStyle.setProperty('--bot-w', `${botW}px`);
    rootStyle.setProperty('--bot-h', `${botH}px`);

    fixDesmondLayout(document.getElementById('player'));
}

window.addEventListener('resize', scheduleLayoutUpdate);
window.addEventListener('orientationchange', () => {
    scheduleLayoutUpdate();
    setTimeout(scheduleLayoutUpdate, 150);
});
if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', scheduleLayoutUpdate);
}

// Style both screens inside Shadow DOM using current responsive layout
function fixDesmondLayout(player) {
    if (!player || !player.shadowRoot) return;
    const canvases = player.shadowRoot.querySelectorAll('canvas');
    canvases.forEach((canvas) => {
        canvas.style.position = 'relative';
        canvas.style.top = 'auto';
        canvas.style.left = 'auto';
        canvas.style.display = 'block';
        canvas.style.pointerEvents = 'auto';
        canvas.style.touchAction = 'none';
    });
}

/* ==========================================
   Input: Direct writes to the global window.__ndsKeys object
   ========================================== */

window.__ndsKeys = window.__ndsKeys || {};

document.querySelectorAll('button[data-key]').forEach(btn => {
    const key = btn.getAttribute('data-key');

    const press = (e) => {
        if (e.cancelable) e.preventDefault();
        btn.classList.add('active');
        window.__ndsKeys[key] = true;
        if (window.__ndsVibrate) {
            window.__ndsVibrate();
        }
        if (window.__desmondSetButton) {
            window.__desmondSetButton(key, true);
        }
    };

    const release = (e) => {
        if (e.cancelable) e.preventDefault();
        btn.classList.remove('active');
        window.__ndsKeys[key] = false;
        if (window.__desmondSetButton) {
            window.__desmondSetButton(key, false);
        }
    };

    btn.addEventListener('touchstart', press, { passive: false });
    btn.addEventListener('touchend', release, { passive: false });
    btn.addEventListener('touchcancel', release, { passive: false });

    btn.addEventListener('mousedown', press);
    btn.addEventListener('mouseup', release);
    btn.addEventListener('mouseleave', release);
});

/* ==========================================
   Saves: Multi-Slot Save States + Export/Import .sav
   ========================================== */

async function handleSaveSlot(slot, triggerBtn) {
    if (!currentRomName) {
        showStatus('Start a game first.');
        return;
    }

    const originalText = triggerBtn ? triggerBtn.textContent : '';
    if (triggerBtn) {
        triggerBtn.textContent = 'Saving...';
        triggerBtn.disabled = true;
    }

    try {
        const stateSnapshot = window.__desmondCaptureState ? window.__desmondCaptureState() : null;
        if (!stateSnapshot) {
            showStatus('Game is not loaded yet.');
            return;
        }
        await saveQuickState(currentRomName, stateSnapshot, slot);

        const liveSav = window.__desmondExtractSave ? await window.__desmondExtractSave() : null;
        if (liveSav && liveSav.byteLength > 0) {
            await saveSram(currentRomName, liveSav);
        }

        const label = slot === 'auto' ? 'Auto' : `Slot ${slot}`;
        showStatus(`Saved to ${label}.`, true);
        await renderStatesList();
    } catch (err) {
        console.error('Quick save failed:', err);
        showStatus('Failed to save state.');
    } finally {
        if (triggerBtn) {
            triggerBtn.textContent = originalText;
            triggerBtn.disabled = false;
        }
    }
}

async function handleLoadSlot(slot) {
    if (!currentRomName) {
        showStatus('Start a game first.');
        return;
    }

    try {
        const stateBuf = await loadQuickState(currentRomName, slot);
        if (!stateBuf) {
            showStatus('Save slot is empty.');
            return;
        }
        if (!window.__desmondRestoreState || !window.__desmondRestoreState(stateBuf)) {
            showStatus('Failed to restore state.');
            return;
        }
        if (isPaused) {
            isPaused = false;
            updatePauseUI();
        }
        closeAllMenus();
        const label = slot === 'auto' ? 'Auto' : `Slot ${slot}`;
        showStatus(`Loaded ${label}.`, true);
    } catch (err) {
        console.error('Quick load failed:', err);
        showStatus('Failed to load state.');
    }
}

async function renderStatesList() {
    if (!statesListEl) return;
    statesListEl.replaceChildren();

    if (!currentRomName) {
        const note = document.createElement('p');
        note.className = 'states-empty-note';
        note.textContent = 'Start a game first.';
        statesListEl.appendChild(note);
        return;
    }

    try {
        const slots = await listQuickStateSlots(currentRomName);
        slots.forEach(({ slot, hasData, timestamp }) => {
            if (slot === 'auto' && !hasData) return;

            const row = document.createElement('div');
            row.className = 'state-slot-row';

            const meta = document.createElement('div');
            meta.className = 'state-slot-meta';

            const nameEl = document.createElement('span');
            nameEl.className = 'state-slot-name';
            nameEl.textContent = slot === 'auto' ? 'Auto' : `Slot ${slot}`;

            const timeEl = document.createElement('span');
            timeEl.className = 'state-slot-time';
            timeEl.textContent = hasData ? formatTimestamp(timestamp) : 'empty';

            meta.appendChild(nameEl);
            meta.appendChild(timeEl);

            const actions = document.createElement('div');
            actions.className = 'state-slot-actions';

            if (slot !== 'auto') {
                const btnSave = document.createElement('button');
                btnSave.type = 'button';
                btnSave.textContent = 'Save';
                btnSave.addEventListener('click', (e) => {
                    e.stopPropagation();
                    handleSaveSlot(slot, btnSave);
                });
                actions.appendChild(btnSave);
            }

            const btnLoad = document.createElement('button');
            btnLoad.type = 'button';
            btnLoad.textContent = 'Load';
            btnLoad.disabled = !hasData;
            btnLoad.addEventListener('click', (e) => {
                e.stopPropagation();
                handleLoadSlot(slot);
            });
            actions.appendChild(btnLoad);

            row.appendChild(meta);
            row.appendChild(actions);
            statesListEl.appendChild(row);
        });
    } catch (err) {
        console.error('Failed to list save states:', err);
    }
}

// Export .sav while playing
document.getElementById('btn-export-sav').addEventListener('click', async () => {
    if (savDrawer) savDrawer.classList.remove('open');
    if (btnMenuToggle) btnMenuToggle.classList.remove('open');
    if (!currentRomName) {
        showStatus('Start a game first.');
        return;
    }

    const liveSav = window.__desmondExtractSave ? await window.__desmondExtractSave() : null;
    if (liveSav && liveSav.byteLength > 0) {
        await saveSram(currentRomName, liveSav);
    }
    const result = await exportSaveFile(currentRomName);
    if (result && result.ok) {
        showStatus(`Exported ${result.filename}`, true);
    } else if (result && result.message) {
        showStatus(result.message);
    }
});

// Import .sav
document.getElementById('sav-input').addEventListener('change', async (event) => {
    if (savDrawer) savDrawer.classList.remove('open');
    if (btnMenuToggle) btnMenuToggle.classList.remove('open');
    const file = event.target.files[0];
    if (!file) return;

    if (!currentRomName) {
        const cachedRom = await getCachedRom();
        if (cachedRom && cachedRom.name) {
            currentRomName = cachedRom.name;
        } else {
            showStatus('Load a game ROM first.');
            event.target.value = '';
            return;
        }
    }

    try {
        const sramData = await importSaveFile(currentRomName, file);
        await deleteQuickState(currentRomName);
        window.__pendingSaveData = sramData;
        if (window.__desmondInjectSave) {
            await window.__desmondInjectSave(sramData);
        }
        event.target.value = '';
        showStatus('.sav imported — reloading...', true, 1200);
        setTimeout(() => window.location.reload(), 900);
    } catch (err) {
        console.error('Import failed:', err);
        showStatus('Failed to import .sav file.');
    }

});

/* ==========================================
   Accidental back-swipe protection (Back Gesture Trap)
   ========================================== */

let isExitGuardActive = false;

function enableExitGuard() {
    if (isExitGuardActive) return;
    isExitGuardActive = true;
    // Push a buffer history entry so the Back gesture does not close the PWA
    history.pushState({ ndsGuard: true }, '', location.href);
}

// Enable guard on the first screen tap or game start
window.addEventListener('pointerdown', enableExitGuard, { once: true });

// Intercept edge-swipe Back gesture
window.addEventListener('popstate', async (event) => {
    if (!currentRomName) {
        // If no game is running yet, simply restore the history trap
        history.pushState({ ndsGuard: true }, '', location.href);
        return;
    }

    // Pause the emulator while the player decides
    if (window.__desmondSetPause) window.__desmondSetPause(true);

    const wantToSaveAndExit = confirm(
        'You performed the Back gesture.\n\nPress OK to SAVE this moment and exit.\nPress Cancel to CONTINUE playing.'
    );

    if (wantToSaveAndExit) {
        try {
            const stateSnapshot = window.__desmondCaptureState ? window.__desmondCaptureState() : null;
            if (stateSnapshot) {
                await saveQuickState(currentRomName, stateSnapshot, 'auto');
            }
            const liveSav = window.__desmondExtractSave ? await window.__desmondExtractSave() : null;
            if (liveSav && liveSav.byteLength > 0) {
                await saveSram(currentRomName, liveSav);
            }
        } catch (err) {
            console.error('Failed to save before exit:', err);
        }
        // Release the app (close or return to start menu)
        history.back();
    } else {
        // Player pressed Cancel — restore history barrier and resume game if not manually paused
        history.pushState({ ndsGuard: true }, '', location.href);
        if (window.__desmondSetPause && !isPaused) window.__desmondSetPause(false);
    }
});

// Extra safeguard for standard tab close
window.addEventListener('beforeunload', (e) => {
    if (currentRomName) {
        e.preventDefault();
        e.returnValue = '';
    }
});

// Autosave .sav (and optional auto-state) when the PWA is hidden (e.g., swiping home)
document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'hidden' && currentRomName) {
        try {
            const liveSav = window.__desmondExtractSave ? await window.__desmondExtractSave() : null;
            if (liveSav && liveSav.byteLength > 0) {
                await saveSram(currentRomName, liveSav);
            }
            if (autoStateEnabled && window.__desmondCaptureState) {
                const stateSnapshot = window.__desmondCaptureState();
                if (stateSnapshot) {
                    await saveQuickState(currentRomName, stateSnapshot, 'auto');
                }
            }
        } catch (err) {
            console.error('Background autosave failed:', err);
        }
    }
});