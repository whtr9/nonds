# Changelog

All notable changes to **nonds** (NDS Web Emulator) are documented here.

## Unreleased

### Added
- **Touchscreen-Focused Screen Layouts & Hide Gamepad:** Added persistent `Layout` (`Stacked`, `Side-by-Side`, `Focus Bottom`, `Focus Top`, `localStorage` `nds_screen_layout`) and `Gamepad: Shown/Hidden` (`localStorage` `nds_hide_gamepad`) toggles inside `Settings` for stylus-first games and Bluetooth controller play.
- **Thumb-Rolling 8-Way D-Pad:** Added `pointermove` tracking on `.d-pad-container` in `core/desmond.js` using 8-sector angular detection so sliding a thumb across the D-pad smoothly triggers cardinals and diagonals (`up+right`, `down+left`, etc.) with light haptic feedback only on direction changes and clean multi-direction release on `pointerup` / `pointercancel`.
- **Responsive 4:3 Screen Scaling:** Replaced hardcoded `358×269` / `358×538` sizing across `style.css`, `core/desmond.js` Shadow DOM, and `app.js` with dynamic CSS-variable-driven 4:3 (`256:192`) scaling that adapts cleanly to portrait phones, landscape phones, tablets, and desktop windows on `resize`, `orientationchange`, and `visualViewport` changes.
- **Bluetooth / USB Controller Support (Xbox, DualSense, Pro Controller, 8BitDo):**
  - Overhauled Web Gamepad handling in `core/desmond.js` with auto-detection of already-connected controllers via `navigator.getGamepads()`, safe bounds checking (fixing crashes on 16-button Bluetooth controllers where `buttons[16]` is undefined), isolated `gamepadKeyState` so keyboard and touch controls keep working alongside a controller, standard W3C mapping (`View`/`Select` = 8, `Menu`/`Start` = 9, `LB`/`LT` = L, `RB`/`RT` = R, D-Pad + Left Stick with `0.35` deadzone), audio unlock on first button press, `L3` hold-for-Mic, and `R3` fast-forward (`1×`/`2×`) toggle.
  - Added a persistent `Pad: Nintendo` / `Pad: Xbox` face-button layout toggle (`localStorage` `nds_gamepad_layout`) inside `Settings`, live connect/disconnect status toasts, and a live controller status indicator inside `Settings` → `Controls`.
- **Fast-Forward (2×) & Pause:** Added `window.__desmondSetSpeed(multiplier)` in `core/desmond.js` (stepping an extra frame and draining its audio buffer to avoid distortion at `2×`), guarded audio resume while paused, and added `Pause` / `Resume` and `Speed: 1×` / `2×` toggles inside `Settings`.
- **Decoupled Microphone Input:** Separated DS Mic (`keyMask |= 1 << 14`) from the `R` shoulder button in `core/desmond.js`, exposing `window.__desmondSetMic(active)` and `window.__ndsKeys['mic']` wired to a `Mic: Off` / `On` toggle inside `Settings`.
- **Multi-Slot Save States & Background Auto-State:** Extended `storage.js` to support 3 named slots (`slot-1`–`slot-3`) plus an `auto` slot per ROM with timestamps and legacy single-state fallback; converted `Save` into a borderless slot picker drawer (`#states-drawer`), made `Continue` restore the most recent state, and added optional background auto-state capture on `visibilitychange` (`Auto-State: On/Off` in `Settings`).
- **Multi-ROM Library:** Updated `storage.js` to store multiple recently played ROMs keyed by filename with `lastPlayed` timestamps (backward-compatible with legacy `'lastGame'`), and added a clean vertical ROM library list (`#rom-library`) on `#idle-screen`.
- **Inline Status Toasts:** Added a non-blocking `#status-toast` (`aria-live="polite"`) element and `showStatus(message, isAccent, duration)` helper in `app.js`, replacing all `alert()` calls across `app.js` and `storage.js` (keeping `confirm()` for the back-gesture exit prompt).
- **Self-Hosted `Didact Gothic` Fonts:** Bundled `latin`, `latin-ext`, and `cyrillic` `.woff2` subsets under `fonts/` with local `@font-face` declarations (`font-display: swap`) in `style.css`, removing external Google Fonts dependencies for true offline PWA rendering.
- **Desktop Keyboard & Gamepad Hints:** Added a collapsible `Controls` panel inside the `Settings` dropdown listing exact keyboard (`emuKeyboradMapping`) and Web Gamepad (`gamePadKeyMap` / `processGamepadInput`) mappings from `core/desmond.js`.
- **`.gitignore`:** Created `.gitignore` excluding the local `instructions/` folder from version control.
- **Dark / Light Theme Toggle:** Added persistent theme switching (`localStorage` key `nds_theme`, `data-theme="light"`, and dynamic `<meta name="theme-color">`) using the 60–30–10 palette from `instructions/style.md`.
- **Haptic Feedback:** Added `window.__ndsVibrate(duration = 12)` powered by the Web Vibration API (`navigator.vibrate`) with feature detection (silent no-op on iOS/unsupported browsers), a `25ms` deduplication guard, and `localStorage` persistence (`nds_haptics`). Hooked into both `app.js` and `core/desmond.js` capture-phase `pointerdown` handling for virtual gamepad buttons.
- **Settings Dropdown Menu:** Grouped `Sound`, `Haptics: On/Off`, and `Light/Dark` inside a new borderless `Settings` dropdown (`#settings-drawer`), mutually exclusive with the `.sav` drawer and dismissible on outside clicks.
- **Minimal Idle Screen:** Added `#idle-screen` (`nonds` title + italic prompt) that hides automatically once a ROM loads.
- **Upgrade Roadmap Briefs:** Added standalone implementation guides in `instructions/`:
  - `gameplay-features.md`
  - `touchscreen-and-controls.md`
  - `polish-and-pwa.md`

### Changed
- **Visual Redesign (`instructions/style.md`):**
  - Switched typography to `Didact Gothic` (`15px` body, `1.45` line-height, restrained `1.4rem` title, italic notes).
  - Applied strict Dark (`#02060c` / `#f7f6f2` / `#5da6d4`) and Light (`#f7f6f2` / `#040c1a` / `#2c6f9c`) color tokens across `style.css` and `manifest.webmanifest`.
  - Removed all visual boxes, borders, background slabs, `box-shadow`, `border-radius`, `backdrop-filter`, emojis, and visible scrollbars.
  - Added full-screen monochrome B&W SVG `<feTurbulence>` film grain overlay (`opacity: 0.09`, `mix-blend-mode: soft-light`, `pointer-events: none`).
  - Kept the centered DS dual-screen layout (intentionally skipping the `40/60` split rule).
- **Full English Translation:** Translated all Russian UI labels, alerts, `confirm()` dialogs, tooltips, console logs, comments, and `<html lang="ru">` → `lang="en"` across `index.html`, `app.js`, `storage.js`, `style.css`, `sw.js`, and `core/desmond.js`.
- **Service Worker Cache:** Bumped `CACHE_NAME` in `sw.js` from `nds-pwa-v4.6` → `nds-pwa-v5.5` and added `./fonts/*.woff2` to `ASSETS_TO_CACHE`.

### Fixed
- **Closed Dropdown Menus Catching Taps & Mobile Touch Interception:**
  - Added `visibility: hidden` and `.sav-drawer:not(.open) * { pointer-events: none !important; }` in `style.css` so `.top-bar button { pointer-events: auto; }` can no longer make hidden drawer buttons clickable while closed; added `touch-action: manipulation` on `.sav-drawer button` and `touch-action: pan-y` on `.sav-drawer`.
  - Normalized Text-node targets (`nodeType === 3`) and guarded `pointerdown`, `touchstart`, and `touchmove` stylus handlers in `core/desmond.js` when touching menus or when any drawer is open.
  - Added `controllerchange` auto-reload in `app.js` so installed mobile PWAs immediately pick up newly activated Service Worker caches.
- **Mobile Portrait Bottom Overflow:** Converted `html`/`body` to a `100dvh` flex-column shell with `.emulator-layout { flex: 1; min-height: 0; }` so `Select` and `Start` sit cleanly inside the viewport below the wrapped mobile top bar.
- **Hover State Stickiness on Touch Devices:** Scoped `:hover` accent rules inside `@media (hover: hover)` in `style.css`.

## Previous Baseline (`2515a0c`)
- Customized Desmond (DeSmuME) WASM core with bottom touchscreen input, multitouch pointer tracking, chunked `DSST` save states, and live SRAM extraction/injection.
- IndexedDB storage (`NDS_Emulator_DB` v2) with GZIP-compressed save states and `.sav` import/export.
- PWA manifest, cache-first Service Worker (`nds-pwa-v4.6`), mute toggle, back-gesture exit trap, and rotated `L`/`R` shoulder buttons.
