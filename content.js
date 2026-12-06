// TV Order Voice — content script (v2.7.2)
//
// 1) Watches TradingView for order-event notification toasts and plays the
//    matching voice clip (Order Filled 1/2, Target Filled, Stop Filled,
//    Order Cancelled, Order Pending).
//    v2.6: the classifier is keyed on REAL toast headlines captured from a
//    live TradingView session (toast-capture-20261203.json): every fill is
//    "... order executed on", placements/modifications are always silent,
//    and the Stop Loss / Take Profit "cancelled" toasts that precede a
//    manual position close are suppressed as a bracket pair (see
//    createPairGate below).
//    v2.7: with classification grounded in the captured texts, ALL five
//    event voices are enabled by default (schema v3 one-time migration).
//    The pair gate now treats ANY execution as the claim for buffered
//    bracket-leg cancels (an SL trigger cancels its sibling TP, and vice
//    versa), and a resting "Limit order placed" maps to Order Pending.
//    v2.7.1: pair window 3000 -> 1000 ms (measured cancel->executed gaps
//    were <= 86 ms across 7 real sequences; lone leg cancels now resolve
//    at ~1.1 s instead of ~3.1 s), and executions are exempt from the
//    800 ms global debounce (a limit filling 29 ms after its Order
//    Pending lost its Order Filled sound — measured live).
//    v2.7.2: native-sound guard in the injected panel. We hide TradingView's
//    "Execution sound" block but never touched its state, so a native sound
//    left ON doubled with our voices and could not be turned off from the
//    hidden UI. The panel now detects the native state (the checkbox, else
//    the ON-only slider/melody cells) and — only when it is ON — shows a
//    warning with a button that clicks the native control OFF, the way a
//    user click would. Nothing is toggled without that button press.
// 2) Injects an "Order voice" section into TradingView's own Settings dialog
//    (Trading tab, right under "Execution sound") so the controls live where
//    the native execution-sound setting lives. Best effort: if TradingView
//    changes its dialog DOM, the injection silently skips and the extension
//    popup remains the control panel.
//
// Settings live in chrome.storage.local under 'tvOrderVoiceSettings':
//   { enabled, volume (0..1), filled: '1'|'2',
//     events: { 'order-filled': bool, 'target-filled': bool,
//               'stop-filled': bool, 'order-cancelled': bool,
//               'order-pending': bool } }

'use strict';

var EVENT_KINDS = ['order-filled', 'target-filled', 'stop-filled', 'order-cancelled', 'order-pending'];

var DEFAULT_SETTINGS = {
  v: 3,
  enabled: true,
  volume: 0.9,
  filled: '1',
  // v2.7: all five event voices ON by default — classification is now
  // grounded in real captured toast texts, so the v2.5-era misfire risk
  // that kept Stop/Target/Cancelled/Pending off no longer applies. Exit
  // fills still fall back to the Order Filled clip if their own toggle is
  // turned off later; any toggle can be changed in the popup / panel.
  events: {
    'order-filled': true,
    'target-filled': true,
    'stop-filled': true,
    'order-cancelled': true,
    'order-pending': true
  }
};

// Merge stored settings (incl. the v1 schema) into the current schema.
function migrateSettings(stored) {
  var s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  if (!stored) return s;
  if (typeof stored.enabled === 'boolean') s.enabled = stored.enabled;
  if (typeof stored.volume === 'number') s.volume = stored.volume;
  if (stored.filled === '1' || stored.filled === '2') s.filled = stored.filled;
  // v1 -> v2: filledVoice 'nt' -> '1', 'video' -> '2'
  if (stored.filledVoice === 'nt') s.filled = '1';
  if (stored.filledVoice === 'video') s.filled = '2';
  // Schema v2: one-time reset of the event toggles to "Order Filled only"
  // (applied when migrating v1 settings; v2 settings kept their toggles).
  // Schema v3: one-time reset of the event toggles to ALL ON, preserving
  // enabled / volume / filled. Settings saved by v3+ (stored.v === 3)
  // keep their toggles as-is, so this migration runs exactly once.
  if (stored.v === 3 && stored.events) {
    EVENT_KINDS.forEach(function (k) {
      if (typeof stored.events[k] === 'boolean') s.events[k] = stored.events[k];
    });
  }
  return s;
}

function soundFileFor(kind, settings) {
  if (kind === 'order-filled') return 'sounds/order-filled-' + settings.filled + '.wav';
  return 'sounds/' + kind + '.wav';
}

// Classify a toast by its headline. Patterns are the verbatim headlines
// captured from TradingView (toast-capture-20261203.json):
//   fills:        "Market order executed on" / "Limit order executed on"
//   placements:   "... order placed on" / "... order modified on"
//   cancels:      "... order cancelled on"
// The word "filled" never appears in a real toast. The input may be the
// reconstructed toast text ("<headline> <body>") or the raw innerText
// (headline first, then symbol, "Close", body) — the headline phrases are
// matched anywhere in the normalized text.
// Returns { kind, strong, market?, bracket? } or null. 'order-placed' is a
// silent class: placements/modifications never produce a voice event (in
// particular "Market order placed" is NOT a fill). Sole exception (v2.7):
// "Limit order placed" — a resting limit order — is 'order-pending'.
function classify(rawText) {
  if (!rawText) return null;
  var text = String(rawText).replace(/\s+/g, ' ').trim();
  if (text.length < 3 || text.length > 250) return null;
  var t = text.toLowerCase();

  // Bracket-exit trigger fills were not captured verbatim; these two
  // patterns are INFERRED from TradingView's uniform "... order executed
  // on" rule and will match when such a fill first occurs in real use.
  if (t.indexOf('stop loss order executed') !== -1) return { kind: 'stop-filled', strong: true };
  if (t.indexOf('take profit order executed') !== -1) return { kind: 'target-filled', strong: true };
  // Bracket-leg cancels: candidates for pair suppression (see createPairGate).
  if (t.indexOf('stop loss order cancelled') !== -1) return { kind: 'order-cancelled', strong: true, bracket: 'stop' };
  if (t.indexOf('take profit order cancelled') !== -1) return { kind: 'order-cancelled', strong: true, bracket: 'target' };
  if (t.indexOf('market order executed') !== -1) return { kind: 'order-filled', strong: true, market: true };
  if (t.indexOf('limit order executed') !== -1) return { kind: 'order-filled', strong: true };
  if (/\border executed\b/.test(t)) return { kind: 'order-filled', strong: true };
  if (/\border cancelled\b/.test(t) || /\border canceled\b/.test(t)) return { kind: 'order-cancelled', strong: true };
  // Pending mapping (v2.7 choice): a resting limit order — "Limit order
  // placed" — is the 'order-pending' event. "Market order placed" stays
  // silent (transient: its execution follows immediately) and Stop Loss /
  // Take Profit placed/modified stay silent (bracket attachment noise).
  if (t.indexOf('limit order placed') !== -1) return { kind: 'order-pending', strong: true };
  if (/\border (placed|modified)\b/.test(t)) return { kind: 'order-placed', strong: true };
  return null;
}

// ---- Bracket-pair suppression ----------------------------------------------
// A position exit fires the sibling bracket leg's "cancelled" toast around
// the exit's own execution: a manual close fires "Stop Loss order cancelled
// on" and "Take Profit order cancelled on" FIRST, then the close's "Market
// order executed on"; an SL trigger fires "Take Profit order cancelled on"
// alongside "Stop Loss order executed on" (and vice versa for TP). Those
// cancels belong to the exit, not to the user, so they must not be treated
// as cancels. Rule (deterministic, no heuristics): a bracket-leg cancel is
// buffered for PAIR_WINDOW_MS; if ANY execution (order-filled / stop-filled
// / target-filled) arrives within the window the buffered cancel is dropped
// (logged 'suppressed-pair'); if the window expires unclaimed it is
// processed as a normal cancel (the user removed an exit leg by hand). A
// cancel that arrives just AFTER an execution (within the window) is
// suppressed immediately.
// 1000 ms (v2.7.1): across 7 real close/trigger sequences the gap between
// a bracket-leg cancel and its claiming execution was at most 86 ms, so
// 1000 ms keeps >10x margin while a lone leg cancel resolves at ~1.1 s
// (window + the 100 ms flush offset) instead of ~3.1 s.
var PAIR_WINDOW_MS = 1000;

function createPairGate(windowMs) {
  var pending = []; // [{ text, hit, at }]
  var lastExecAt = null;
  return {
    // Returns 'suppressed' (an execution was seen within the window before
    // this cancel) or 'buffered'.
    onCancel: function (entry, now) {
      if (lastExecAt !== null && now - lastExecAt <= windowMs) return 'suppressed';
      for (var i = 0; i < pending.length; i++) {
        if (pending[i].text === entry.text) return 'buffered'; // duplicate sighting
      }
      pending.push({ text: entry.text, hit: entry.hit, at: now });
      return 'buffered';
    },
    // An execution arrived: returns the buffered cancels to suppress.
    onExec: function (now) {
      lastExecAt = now;
      var out = pending;
      pending = [];
      return out;
    },
    // Returns (and removes) buffered cancels whose window has expired.
    expire: function (now) {
      var out = [], keep = [];
      for (var i = 0; i < pending.length; i++) {
        if (now - pending[i].at >= windowMs) out.push(pending[i]); else keep.push(pending[i]);
      }
      pending = keep;
      return out;
    },
    pendingCount: function () { return pending.length; }
  };
}

// ---- Toast processor ---------------------------------------------------------
// The decision pipeline for one classified toast: pair gate, exit-fill
// fallback, settings gates, debounce, record + play. Kept free of DOM and
// chrome APIs (env injects them) so the Node tests can drive it with the
// captured toast texts and a fake clock.
// env: { settings(), play(kind), record(text, hit, outcome), now(),
//        scheduleFlush(ms) }
function createToastProcessor(env) {
  var gate = createPairGate(PAIR_WINDOW_MS);
  var lastFired = {};
  var lastAnyAt = 0;

  function emit(text, hit) {
    var s = env.settings();
    var h = hit;
    // Exit fills fall back to Order Filled while their own toggle is off:
    // an SL/TP exit still plays the fill clip, just not its dedicated one.
    // (Under the v2.7 defaults all toggles are on; this only bites when a
    // user turns a stop/target toggle off.) Cancelled/placed never fall back.
    if ((h.kind === 'stop-filled' || h.kind === 'target-filled') &&
        s.events[h.kind] === false && s.events['order-filled'] !== false) {
      h = { kind: 'order-filled', strong: h.strong };
    }
    if (h.kind === 'order-placed') { env.record(text, hit, 'silent'); return; }
    if (!s.enabled) { env.record(text, h, 'disabled'); return; }
    if (s.events[h.kind] === false) { env.record(text, h, 'event-off'); return; }
    var now = env.now();
    var key = h.kind + '|' + text.replace(/\s+/g, ' ').trim().slice(0, 80);
    if (lastFired[key] && now - lastFired[key] < 6000) { env.record(text, h, 'debounced'); return; }
    // v2.7.1: executions are exempt from the global debounce. The debounce
    // guards against duplicate/chorus plays, but a fill landing <800 ms
    // after another sound (live case: a limit filling 29 ms after its
    // Order Pending) must never be swallowed. The per-key dedupe above
    // still prevents the same toast from playing twice.
    var isExec = h.kind === 'order-filled' || h.kind === 'stop-filled' || h.kind === 'target-filled';
    if (!isExec && now - lastAnyAt < 800) { env.record(text, h, 'debounced'); return; }
    lastFired[key] = now;
    lastAnyAt = now;
    env.record(text, h, 'played');
    env.play(h.kind);
  }

  function process(text, hit) {
    if (!hit) return;
    var now = env.now();
    if (hit.kind === 'order-cancelled' && hit.bracket) {
      var res = gate.onCancel({ text: text, hit: hit }, now);
      if (res === 'suppressed') { env.record(text, hit, 'suppressed-pair'); return; }
      env.scheduleFlush(PAIR_WINDOW_MS + 100);
      return;
    }
    // Any execution (a plain fill or an SL/TP trigger fill) claims the
    // buffered bracket-leg cancels: they belong to that exit.
    if (hit.kind === 'order-filled' || hit.kind === 'stop-filled' || hit.kind === 'target-filled') {
      var suppressed = gate.onExec(now);
      for (var i = 0; i < suppressed.length; i++) {
        env.record(suppressed[i].text, suppressed[i].hit, 'suppressed-pair');
      }
    }
    emit(text, hit);
  }

  // Called (via env.scheduleFlush) once the pair window has passed: buffered
  // cancels that no execution claimed become normal cancels.
  function flushExpired() {
    var out = gate.expire(env.now());
    for (var i = 0; i < out.length; i++) emit(out[i].text, out[i].hit);
  }

  return { process: process, flushExpired: flushExpired, gate: gate };
}

function isToastLike(node) {  var el = node;
  for (var i = 0; i < 5 && el; i++) {
    var cls = (el.className && typeof el.className === 'string') ? el.className : '';
    var role = (el.getAttribute && el.getAttribute('role')) || '';
    if (/toast|notif|alert/i.test(cls) || role === 'alert' || role === 'status') return true;
    el = el.parentElement;
  }
  return false;
}

// ---- Native execution-sound guard: pure decision helpers (v2.7.2) ----------
// The settings panel hides TradingView's native "Execution sound" block but
// never touches its state; these helpers decide, from a plain DOM snapshot,
// whether the panel must warn about a native sound left ON. Kept pure (no
// DOM, no chrome APIs) so the Node tests can drive them with stub snapshots.
// snap = { controlFound, checked, onOnlyParts }:
//   controlFound — the native checkbox control (input or its label) was found
//   checked      — the checkbox state, or null when it could not be read
//   onOnlyParts  — the slider/melody cells exist; TradingView renders those
//                  ONLY while the native sound is ON, so their presence is a
//                  reliable secondary ON signal when `checked` is unreadable.
function nativeSoundGuard(snap) {
  if (!snap || !snap.controlFound) return { state: 'unknown', warn: false };
  var on = null;
  if (typeof snap.checked === 'boolean') on = snap.checked;
  else if (snap.onOnlyParts) on = true;
  if (on === null) return { state: 'unknown', warn: false };
  return on ? { state: 'on', warn: true } : { state: 'off', warn: false };
}

// Which element a programmatic click should target to toggle the native
// checkbox the way a user click would: the label first (it is what a user
// clicks, and it forwards to the input with full activation behaviour, so
// TradingView's own state/persistence updates), then the input itself,
// then the checkable title cell.
function nativeToggleTargetKind(found) {
  if (!found) return null;
  if (found.label) return 'label';
  if (found.input) return 'input';
  if (found.cell) return 'cell';
  return null;
}

// ---- Browser-only part ------------------------------------------------------
if (typeof window !== 'undefined' && typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL) {
  var settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));

  function saveSettings() {
    try { chrome.storage.local.set({ tvOrderVoiceSettings: settings }); } catch (e) { /* ignore */ }
  }

  function loadSettings() {
    try {
      chrome.storage.local.get(['tvOrderVoiceSettings', 'tvOrderVoiceToastLog'], function (res) {
        settings = migrateSettings(res && res.tvOrderVoiceSettings);
        if (res && Array.isArray(res.tvOrderVoiceToastLog)) toastLog = res.tvOrderVoiceToastLog.slice(-40);
        refreshInjectedPanel();
      });
      chrome.storage.onChanged.addListener(function (changes, area) {
        if (area === 'local' && changes.tvOrderVoiceSettings) {
          settings = migrateSettings(changes.tvOrderVoiceSettings.newValue);
          refreshInjectedPanel();
        }
      });
    } catch (e) { /* defaults apply */ }
  }

  // Browsers require a user gesture before audio; TV is clicked constantly,
  // so the first pointer/key event primes playback for the session.
  var primed = false;
  function prime() { primed = true; }
  window.addEventListener('pointerdown', prime, true);
  window.addEventListener('keydown', prime, true);

  function play(kind) {
    try {
      var a = new Audio(chrome.runtime.getURL(soundFileFor(kind, settings)));
      a.volume = settings.volume;
      a.play();
    } catch (e) { /* ignore */ }
  }

  // ---- Toast log -------------------------------------------------------------
  // Every order-ish toast the page shows is recorded (raw text, classified
  // kind, and what happened to it) into chrome.storage.local under
  // 'tvOrderVoiceToastLog'. The popup renders the log with a Copy button, so
  // real TradingView toast wording can be captured without DevTools and the
  // classify patterns can be fixed against facts, not guesses.
  var toastLog = [];
  var lastRecorded = {};

  function recordToast(rawText, hit, outcome) {
    try {
      var text = String(rawText || '').replace(/\s+/g, ' ').trim().slice(0, 250);
      if (text.length < 3) return;
      var now = Date.now();
      var rk = text.slice(0, 80);
      if (lastRecorded[rk] && now - lastRecorded[rk] < 3000) return;
      lastRecorded[rk] = now;
      toastLog.push({
        t: now,
        text: text,
        kind: hit ? hit.kind : null,
        strong: hit ? !!hit.strong : false,
        outcome: outcome // played | debounced | not-toast | unmatched | disabled | event-off | silent | suppressed-pair
      });
      if (toastLog.length > 40) toastLog.splice(0, toastLog.length - 40);
      chrome.storage.local.set({ tvOrderVoiceToastLog: toastLog });
    } catch (e) { /* ignore */ }
  }

  var ORDERISH = /order|注文|約定|limit|stop|market|target|指値|逆指値/i;

  var processor = createToastProcessor({
    settings: function () { return settings; },
    play: function (kind) { play(kind); },
    record: function (text, hit, outcome) { recordToast(text, hit, outcome); },
    now: function () { return Date.now(); },
    scheduleFlush: function (ms) {
      setTimeout(function () { processor.flushExpired(); }, ms);
    }
  });

  // ---- Toast DOM extraction --------------------------------------------------
  // Real order toasts (captured 2026-12-03): the orders toast group
  // (data-name="toast-group-expand-button-orders") holds li elements with
  // hashed item-* classes. Each li has a header-* div whose first span is
  // the headline ("Market order executed on ") plus a symbol tag, a close
  // button ("Close"), and a body line ("Buy 1 at 3,655.310"). Class hash
  // suffixes change per build — match by prefix only.
  function isToastItem(el) {
    if (!el || el.tagName !== 'LI' || !el.classList) return false;
    var has = false;
    for (var i = 0; i < el.classList.length; i++) {
      if (el.classList[i].indexOf('item-') === 0) { has = true; break; }
    }
    if (!has) return false;
    var p = el.parentElement;
    for (var d = 0; d < 6 && p; d++, p = p.parentElement) {
      if (p.getAttribute && p.getAttribute('role') === 'log') return true;
      if (hasClassPrefix(p, 'toastGroup-') || hasClassPrefix(p, 'toastList')) return true;
    }
    return false;
  }

  function findToastItems(node) {
    var items = [];
    if (isToastItem(node)) items.push(node);
    if (node.querySelectorAll) {
      var groups = node.querySelectorAll('[class*="toastGroup-"], [class*="toastList"]');
      for (var g = 0; g < groups.length; g++) {
        var lis = groups[g].querySelectorAll('li');
        for (var i = 0; i < lis.length; i++) {
          if (isToastItem(lis[i]) && items.indexOf(lis[i]) === -1) items.push(lis[i]);
        }
      }
    }
    return items;
  }

  // Reconstruct "<headline> <body>" from a toast li, skipping the symbol tag
  // line and the close button's "Close" label. Falls back to the raw text.
  function toastTextOf(li) {
    var headline = '';
    var divs = li.querySelectorAll('div');
    for (var i = 0; i < divs.length; i++) {
      if (hasClassPrefix(divs[i], 'header-')) {
        var span = divs[i].querySelector('span');
        headline = span ? (span.textContent || '').trim() : '';
        break;
      }
    }
    var lines = (li.innerText || li.textContent || '').split('\n')
      .map(function (s) { return s.trim(); })
      .filter(function (s) { return s.length > 0; });
    var body = lines.length ? lines[lines.length - 1] : '';
    if (headline && body && body !== headline) return headline + ' ' + body;
    return li.innerText || li.textContent || '';
  }

  function handleToastText(text) {
    var hit = classify(text);
    if (hit) { try { console.debug('[TV Order Voice]', hit.kind, hit.strong ? 'strong' : 'weak', '|', text.replace(/\s+/g, ' ').trim().slice(0, 160)); } catch (e) { /* ignore */ } }
    if (!hit) return;
    processor.process(text.replace(/\s+/g, ' ').trim(), hit);
  }

  function consider(node) {
    if (node.nodeType !== 1) return;
    // Never announce from inside our own injected panel or any dialog
    // (the Settings dialog contains texts like "Order Filled 1/2" that
    // would otherwise match the fill patterns and play by themselves).
    if (node.id === PANEL_ID) return;
    if (node.closest && (node.closest('#' + PANEL_ID) || node.closest('[role="dialog"]'))) return;
    // Structural path: real toast items inside an added toast group.
    var items = findToastItems(node);
    if (items.length) {
      items.forEach(function (li) { handleToastText(toastTextOf(li)); });
      return;
    }
    // Text fallback for anything toast-shaped that is not a captured li.
    var text = node.innerText || node.textContent || '';
    var hit = classify(text);
    if (!hit && /order|注文|約定/i.test(text) && text.length < 250) { try { console.debug('[TV Order Voice] unmatched |', text.replace(/\s+/g, ' ').trim().slice(0, 160)); } catch (e) { /* ignore */ } }
    if (hit) { try { console.debug('[TV Order Voice]', hit.kind, hit.strong ? 'strong' : 'weak', '|', text.replace(/\s+/g, ' ').trim().slice(0, 160)); } catch (e) { /* ignore */ } }
    if (!hit) {
      if (isToastLike(node) && ORDERISH.test(text)) recordToast(text, null, 'unmatched');
      return;
    }
    if (!hit.strong && !isToastLike(node)) {
      if (ORDERISH.test(text)) recordToast(text, hit, 'not-toast');
      return;
    }
    processor.process(text.replace(/\s+/g, ' ').trim(), hit);
  }

  // ---- Settings-dialog injection -------------------------------------------
  // Strategy: take over the native "Execution sound" block. In TradingView's
  // Trading tab the block is three kinds of grid cells that sit flat under the
  // table container (not siblings of a label row):
  //   1) title cell   [data-qa-id="property-dialog-item tradingSoundVolume"]
  //   2) slider cell  [data-qa-id="property-dialog-item tradingSoundVolume"]
  //   3) wrapRowInner-* row holding two tradingSoundMelody cells
  // 2 and 3 only exist while the checkbox is ON and may render late.
  // We hide every tradingSound* element (only those) and put our panel right
  // before the first of them. Class-name hash suffixes change per build, so
  // classes are only ever matched by prefix.
  var PANEL_ID = 'tv-order-voice-panel';
  var QA_VOLUME = 'property-dialog-item tradingSoundVolume';
  var QA_MELODY = 'property-dialog-item tradingSoundMelody';

  function hasClassPrefix(el, prefix) {
    if (!el || !el.classList) return false;
    for (var i = 0; i < el.classList.length; i++) {
      if (el.classList[i].indexOf(prefix) === 0) return true;
    }
    return false;
  }

  function hideEl(el) {
    if (el.getAttribute('data-tvov-hidden') === '1') return false;
    el.setAttribute('data-tvov-hidden', '1');
    el.style.setProperty('display', 'none', 'important');
    return true;
  }

  // The melody cells live in a wrapRowInner-* row; hide the whole row so no
  // empty grid row is left. Only do so when the row holds nothing but
  // tradingSoundMelody cells; otherwise hide just the cells.
  function melodyHideTarget(cell) {
    var row = cell.parentElement;
    for (var d = 0; d < 3 && row; d++, row = row.parentElement) {
      if (hasClassPrefix(row, 'wrapRowInner-')) {
        var kids = row.children;
        for (var i = 0; i < kids.length; i++) {
          var qa = kids[i].getAttribute('data-qa-id');
          if (qa !== QA_MELODY && !(qa === null && !kids[i].querySelector('[data-qa-id]') &&
              (kids[i].textContent || '').trim() === '')) return cell;
        }
        return row;
      }
    }
    return cell;
  }

  // Primary anchor: data-qa-id. Returns the native elements to hide, in DOM order.
  function findNativeByQaId() {
    var panel = document.getElementById(PANEL_ID);
    var out = [];
    var vols = document.querySelectorAll('[data-qa-id="' + QA_VOLUME + '"]');
    var mels = document.querySelectorAll('[data-qa-id="' + QA_MELODY + '"]');
    var i;
    for (i = 0; i < vols.length; i++) out.push(vols[i]);
    for (i = 0; i < mels.length; i++) {
      var t = melodyHideTarget(mels[i]);
      if (out.indexOf(t) === -1) out.push(t);
    }
    return out.filter(function (el) { return !panel || (el !== panel && !el.contains(panel) && !panel.contains(el)); });
  }

  // Fallback: climb from the "Execution sound" label to its cell-* checkableTitle-*
  // cell, then take following siblings up to the next checkableTitle-/groupSeparator-.
  function findNativeByLabel() {
    var labels = document.querySelectorAll('div, span, label');
    for (var i = 0; i < labels.length; i++) {
      var el = labels[i];
      if (el.children.length !== 0 || (el.textContent || '').trim() !== 'Execution sound') continue;
      if (el.closest('#' + PANEL_ID)) continue;
      var cell = el;
      while (cell && !(hasClassPrefix(cell, 'cell-') && hasClassPrefix(cell, 'checkableTitle-'))) {
        cell = cell.parentElement;
      }
      if (!cell || !cell.parentElement) return [];
      var container = cell.parentElement;
      var inTable = false;
      for (var c = container, n = 0; c && n < 2; c = c.parentElement, n++) {
        if (hasClassPrefix(c, 'table-')) inTable = true;
      }
      if (!inTable) return [];
      var block = [cell];
      for (var sib = cell.nextElementSibling; sib; sib = sib.nextElementSibling) {
        if (hasClassPrefix(sib, 'checkableTitle-') || hasClassPrefix(sib, 'groupSeparator-')) break;
        block.push(sib);
        if (block.length > 6) return []; // runaway: anchor is wrong, hide nothing
      }
      return block;
    }
    return [];
  }

  function processSettingsDialog() {
    var native = findNativeByQaId();
    if (!native.length) native = findNativeByLabel();
    if (!native.length) return; // no anchor: touch nothing
    var panel = document.getElementById(PANEL_ID);
    if (!panel) {
      var first = native[0];
      if (!first.parentElement) return;
      panel = buildPanel();
      first.parentElement.insertBefore(panel, first);
    }
    native.forEach(hideEl);
    refreshInjectedPanel();
    updateNativeGuard(panel);
  }

  var processQueued = false;
  function scheduleProcess() {
    if (processQueued) return;
    processQueued = true;
    setTimeout(function () {
      processQueued = false;
      try { processSettingsDialog(); } catch (e) { /* ignore */ }
    }, 0);
  }

  var CHECK_SVG = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none">' +
    '<path d="M2 6.2 4.8 9 10 3.4" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function paintCheckbox(box, checked) {
    box.style.background = checked ? '#131722' : 'transparent';
    box.style.borderColor = checked ? '#131722' : '#9a9ea6';
    box.innerHTML = checked ? CHECK_SVG : '';
    box.setAttribute('aria-checked', checked ? 'true' : 'false');
  }

  var EVENT_LABELS = [
    ['order-filled', 'Order Filled'],
    ['target-filled', 'Target Filled'],
    ['stop-filled', 'Stop Filled'],
    ['order-cancelled', 'Order Cancelled'],
    ['order-pending', 'Order Pending']
  ];

  var SPK_LOW = '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"><path d="M3 7.2h2.6L9 4.5v9L5.6 10.8H3z"/></svg>';
  var SPK_HIGH = '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"><path d="M3 7.2h2.6L9 4.5v9L5.6 10.8H3z"/><path d="M11.5 6.5a3.5 3.5 0 0 1 0 5M13.6 4.6a6.2 6.2 0 0 1 0 8.8"/></svg>';
  var PLAY_SVG = '<svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><path d="M3 1.8v8.4L10 6z"/></svg>';

  var PANEL_CSS =
    '#' + PANEL_ID + ' .tvov-vol{-webkit-appearance:none;appearance:none;flex:1;min-width:120px;height:4px;border-radius:2px;outline:none;margin:0;cursor:pointer;' +
      'background:linear-gradient(to right,#2962ff var(--p,50%),rgba(128,128,128,.3) var(--p,50%));}' +
    '#' + PANEL_ID + ' .tvov-vol::-webkit-slider-thumb{-webkit-appearance:none;width:16px;height:16px;border-radius:50%;background:#fff;border:2px solid #2962ff;box-shadow:0 1px 3px rgba(0,0,0,.25);}' +
    '#' + PANEL_ID + ' .tvov-vol:hover::-webkit-slider-thumb{transform:scale(1.15);}' +
    '#' + PANEL_ID + ' .tvov-play{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:6px;border:1px solid #c3c6cf;background:#fff;color:#131722;cursor:pointer;padding:0;flex:none;}' +
    '#' + PANEL_ID + ' .tvov-play:hover{background:#f0f3fa;}' +
    '#' + PANEL_ID + ' .tvov-ngbtn{flex:none;height:28px;border-radius:6px;border:1px solid #c3c6cf;background:#fff;color:#131722;font:inherit;font-size:13px;padding:0 10px;cursor:pointer;}' +
    '#' + PANEL_ID + ' .tvov-ngbtn:hover{background:#f0f3fa;}' +
    '#' + PANEL_ID + ' select{height:28px;border-radius:6px;border:1px solid #c3c6cf;background:#fff;color:inherit;font:inherit;font-size:13px;padding:0 6px;cursor:pointer;}';

  function buildPanel() {
    var panel = document.createElement('div');
    panel.id = PANEL_ID;
    panel.style.cssText =
      'display:block;width:100%;max-width:100%;box-sizing:border-box;' +
      'grid-column:1 / -1;flex:none;float:none;clear:both;' +
      'font-size:14px;line-height:1.4;text-align:left;margin:10px 0;';
    var boxCss = 'width:18px;height:18px;border-radius:4px;border:1.5px solid #9a9ea6;' +
      'display:inline-flex;align-items:center;justify-content:center;flex:none;cursor:pointer;';
    var html =
      '<style>' + PANEL_CSS + '</style>' +
      '<div data-tvov="headrow" style="display:flex;align-items:center;gap:8px;margin-bottom:10px;cursor:pointer;">' +
        '<span data-tvov="enabled" role="checkbox" aria-checked="true" tabindex="0" style="' + boxCss + '"></span>' +
        '<span>Order voice</span>' +
      '</div>' +
      '<div data-tvov="body" style="padding-left:26px;">' +
        '<div data-tvov="nativeguard" style="display:none;margin-bottom:12px;padding:8px 10px;border:1px solid rgba(240,185,11,.6);border-radius:6px;align-items:center;gap:8px;"></div>' +
        '<div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;opacity:.75;">' +
          '<span style="display:inline-flex;">' + SPK_LOW + '</span>' +
          '<input type="range" class="tvov-vol" min="0" max="1" step="0.05" data-tvov="volume">' +
          '<span style="display:inline-flex;">' + SPK_HIGH + '</span>' +
        '</div>';
    EVENT_LABELS.forEach(function (ev) {
      html +=
        '<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;min-height:28px;">' +
          '<span data-tvov-ev="' + ev[0] + '" role="checkbox" aria-checked="true" tabindex="0" style="' + boxCss + '"></span>' +
          '<span data-tvov-evlabel="' + ev[0] + '" style="cursor:pointer;flex:1;">' + ev[1] + '</span>' +
          (ev[0] === 'order-filled'
            ? '<select data-tvov="filled"><option value="1">Order Filled 1</option><option value="2">Order Filled 2</option></select>'
            : '') +
          '<button type="button" class="tvov-play" data-tvov-play="' + ev[0] + '" title="Play">' + PLAY_SVG + '</button>' +
        '</div>';
    });
    html += '</div>';
    panel.innerHTML = html;

    function toggleEnabled() { settings.enabled = !settings.enabled; saveSettings(); refreshInjectedPanel(); }
    panel.querySelector('[data-tvov="headrow"]').addEventListener('click', toggleEnabled);
    panel.querySelector('[data-tvov="enabled"]').addEventListener('keydown', function (e) {
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggleEnabled(); }
    });
    EVENT_LABELS.forEach(function (ev) {
      var k = ev[0];
      function toggle() { settings.events[k] = !(settings.events[k] !== false); saveSettings(); refreshInjectedPanel(); }
      panel.querySelector('[data-tvov-ev="' + k + '"]').addEventListener('click', toggle);
      panel.querySelector('[data-tvov-evlabel="' + k + '"]').addEventListener('click', toggle);
      panel.querySelector('[data-tvov-play="' + k + '"]').addEventListener('click', function () { play(k); });
    });
    panel.querySelector('[data-tvov="filled"]').addEventListener('change', function (e) {
      settings.filled = e.target.value; saveSettings();
    });
    panel.querySelector('[data-tvov="volume"]').addEventListener('input', function (e) {
      settings.volume = parseFloat(e.target.value); saveSettings(); paintVolume(e.target);
    });
    return panel;
  }

  function paintVolume(el) {
    el.style.setProperty('--p', Math.round(parseFloat(el.value) * 100) + '%');
  }

  function refreshInjectedPanel() {
    var panel = document.getElementById(PANEL_ID);
    if (!panel) return;
    paintCheckbox(panel.querySelector('[data-tvov="enabled"]'), settings.enabled);
    EVENT_LABELS.forEach(function (ev) {
      paintCheckbox(panel.querySelector('[data-tvov-ev="' + ev[0] + '"]'), settings.events[ev[0]] !== false);
    });
    var fi = panel.querySelector('[data-tvov="filled"]');
    var vo = panel.querySelector('[data-tvov="volume"]');
    if (fi) fi.value = settings.filled;
    if (vo) { vo.value = settings.volume; paintVolume(vo); }
    var body = panel.querySelector('[data-tvov="body"]');
    if (body) { body.style.opacity = settings.enabled ? '1' : '.45'; }
  }

  // ---- Native execution-sound guard: DOM side (v2.7.2) ----------------------
  // Detection runs on every processSettingsDialog() pass, so the warning
  // reflects the native state as of this dialog render. If the state cannot
  // be determined, nothing extra is shown and nothing is changed. The native
  // control is only ever toggled by the warning row's own button.
  var NG_TEXT_ON = 'TV標準の約定音がONです。このままだと音が二重に鳴ります。';
  var NG_TEXT_DONE = 'TV標準の約定音をOFFにしました。';
  var NG_TEXT_FAIL = '自動でOFFにできませんでした。拡張機能を一時的に無効にして、TradingViewの設定（Trading）から標準の約定音をOFFにしてください。';

  // The native title cell: the tradingSoundVolume cell that is a
  // checkableTitle (fallback: first volume cell, then the label-based block).
  function findNativeTitleCell() {
    var vols = document.querySelectorAll('[data-qa-id="' + QA_VOLUME + '"]');
    for (var i = 0; i < vols.length; i++) {
      if (hasClassPrefix(vols[i], 'checkableTitle-')) return vols[i];
    }
    if (vols.length) return vols[0];
    var block = findNativeByLabel();
    return block.length ? block[0] : null;
  }

  // Snapshot the native block: the pure snapshot for nativeSoundGuard plus
  // the element references a toggle click may target.
  function snapshotNativeSound() {
    var out = {
      snap: { controlFound: false, checked: null, onOnlyParts: false },
      found: { input: false, label: false, cell: false },
      input: null, label: null, cell: null
    };
    var cell = findNativeTitleCell();
    if (!cell) return out;
    out.cell = cell;
    out.found.cell = true;
    var input = cell.querySelector('input[type="checkbox"]');
    if (input) { out.input = input; out.found.input = true; }
    var label = cell.querySelector('label');
    if (!label) {
      // Some builds root the checkbox at a div/span with a checkbox-* class.
      var els = cell.querySelectorAll('*');
      for (var i = 0; i < els.length; i++) {
        if (hasClassPrefix(els[i], 'checkbox-')) { label = els[i]; break; }
      }
    }
    if (label) { out.label = label; out.found.label = true; }
    out.snap.controlFound = !!(input || label);
    if (input) out.snap.checked = !!input.checked;
    // Slider (a second tradingSoundVolume cell) and melody cells render
    // ONLY while the native sound is ON (see DOM-NOTES.md).
    var vols = document.querySelectorAll('[data-qa-id="' + QA_VOLUME + '"]');
    var mels = document.querySelectorAll('[data-qa-id="' + QA_MELODY + '"]');
    out.snap.onOnlyParts = mels.length > 0 || vols.length > 1;
    return out;
  }

  function updateNativeGuard(panel) {
    if (!panel) panel = document.getElementById(PANEL_ID);
    if (!panel) return;
    var row = panel.querySelector('[data-tvov="nativeguard"]');
    if (!row) return;
    // Once the user acted in this panel instance, the outcome row (done /
    // failed) stays as rendered until the dialog (and panel) is rebuilt.
    var resolved = panel.getAttribute('data-tvov-ng');
    if (resolved === 'done' || resolved === 'failed') return;
    var guard = nativeSoundGuard(snapshotNativeSound().snap);
    if (!guard.warn) {
      if (row.getAttribute('data-tvov-ngrow') !== 'off') {
        row.setAttribute('data-tvov-ngrow', 'off');
        row.style.display = 'none';
        row.innerHTML = '';
      }
      return;
    }
    if (row.getAttribute('data-tvov-ngrow') === 'warn') return; // already painted
    row.setAttribute('data-tvov-ngrow', 'warn');
    row.style.display = 'flex';
    row.innerHTML =
      '<span style="flex:1;">' + NG_TEXT_ON + '</span>' +
      '<button type="button" class="tvov-ngbtn">標準の約定音をOFFにする</button>';
    row.querySelector('.tvov-ngbtn').addEventListener('click', function () {
      turnOffNativeSound(panel, row);
    });
  }

  function turnOffNativeSound(panel, row) {
    var info = snapshotNativeSound();
    var kind = nativeToggleTargetKind(info.found);
    var target = kind === 'label' ? info.label :
      kind === 'input' ? info.input :
      kind === 'cell' ? info.cell : null;
    if (target) { try { target.click(); } catch (e) { /* ignore */ } }
    // TradingView applies the toggle through its own state; re-read shortly
    // after and settle the row on the observed result.
    setTimeout(function () {
      var off = nativeSoundGuard(snapshotNativeSound().snap).state === 'off';
      panel.setAttribute('data-tvov-ng', off ? 'done' : 'failed');
      row.setAttribute('data-tvov-ngrow', off ? 'done' : 'failed');
      row.style.display = 'block';
      row.innerHTML = '<span>' + (off ? NG_TEXT_DONE : NG_TEXT_FAIL) + '</span>';
    }, 400);
  }

  // ---- Observer --------------------------------------------------------------
  function start() {
    loadSettings();
    var observer = new MutationObserver(function (mutations) {
      var maybeSettings = false;
      for (var i = 0; i < mutations.length; i++) {
        var added = mutations[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          consider(added[j]);
          var an = added[j];
          if (an.nodeType === 1 && !maybeSettings && an.id !== PANEL_ID) {
            if ((an.matches && an.matches('[data-qa-id*="tradingSound"]')) ||
                (an.querySelector && an.querySelector('[data-qa-id*="tradingSound"]'))) {
              maybeSettings = true;
            } else if (!document.getElementById(PANEL_ID)) {
              var t = an.textContent || '';
              if (t.indexOf('Execution sound') !== -1) maybeSettings = true;
            }
          }
        }
      }
      if (maybeSettings) scheduleProcess();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);
}

// Node export for local tests (ignored in the browser).
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    classify: classify,
    migrateSettings: migrateSettings,
    soundFileFor: soundFileFor,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    createPairGate: createPairGate,
    createToastProcessor: createToastProcessor,
    PAIR_WINDOW_MS: PAIR_WINDOW_MS,
    nativeSoundGuard: nativeSoundGuard,
    nativeToggleTargetKind: nativeToggleTargetKind
  };
}
