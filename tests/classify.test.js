// TV Order Voice v2.7 — regression tests built from REAL captured toasts.
// Fixtures: ../toast-capture-20261203.json (37 toasts from a live session).
// Run: node tests/classify.test.js
'use strict';

const assert = require('assert');
const path = require('path');
const fs = require('fs');

const ext = require(path.join(__dirname, '..', 'content.js'));
const { classify, createToastProcessor, migrateSettings, soundFileFor, PAIR_WINDOW_MS, nativeSoundGuard, nativeToggleTargetKind } = ext;

const capture = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'toast-capture-20261203.json'), 'utf8'));
const byLabel = {};
for (const t of capture.toasts) {
  (byLabel[t.event_label] = byLabel[t.event_label] || []).push(t.text);
}

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('ok - ' + name);
}

// A processor wired to fakes: controllable clock, recorded plays + log rows.
// Default settings are the v2.7 ones (schema v3, ALL event toggles ON).
function makeProcessor(settingsOverride) {
  const state = { now: 1000000, plays: [], records: [] };
  const settings = settingsOverride || migrateSettings(null);
  const proc = createToastProcessor({
    settings: () => settings,
    play: (kind) => state.plays.push(kind),
    record: (text, hit, outcome) => state.records.push({ text, kind: hit ? hit.kind : null, outcome }),
    now: () => state.now,
    scheduleFlush: () => {}
  });
  return { proc, state, settings };
}

function feed(proc, texts) {
  for (const text of texts) proc.process(text, classify(text));
}

// Inferred trigger-fill texts (not captured verbatim; built on TradingView's
// uniform "... order executed on" pattern, same shape as the captured ones).
const SL_EXEC = 'Stop Loss order executed on \nOANDA:XAUUSD\nClose\nSell 5 at 3,649.500';
const TP_EXEC = 'Take Profit order executed on \nOANDA:XAUUSD\nClose\nSell 5 at 3,655.500';

// ---- classify: every captured toast classifies by its headline -------------
test('classify: all 37 captured toasts match their headline', () => {
  assert.strictEqual(capture.toasts.length, 37);
  for (const t of capture.toasts) {
    const hit = classify(t.text);
    assert.ok(hit, 'unclassified: ' + t.text);
    if (/Stop Loss order cancelled/.test(t.text)) {
      assert.strictEqual(hit.kind, 'order-cancelled'); assert.strictEqual(hit.bracket, 'stop');
    } else if (/Take Profit order cancelled/.test(t.text)) {
      assert.strictEqual(hit.kind, 'order-cancelled'); assert.strictEqual(hit.bracket, 'target');
    } else if (/Market order executed/.test(t.text)) {
      assert.strictEqual(hit.kind, 'order-filled'); assert.strictEqual(hit.market, true);
    } else if (/order executed/.test(t.text)) {
      assert.strictEqual(hit.kind, 'order-filled');
    } else if (/order cancelled/.test(t.text)) {
      assert.strictEqual(hit.kind, 'order-cancelled'); assert.ok(!hit.bracket);
    } else if (/Limit order placed/.test(t.text)) {
      assert.strictEqual(hit.kind, 'order-pending'); // v2.7 pending mapping
    } else if (/order (placed|modified)/.test(t.text)) {
      assert.strictEqual(hit.kind, 'order-placed');
    } else {
      assert.fail('unexpected headline: ' + t.text);
    }
  }
});

test('classify: "Market order placed" is NOT a fill', () => {
  const hit = classify('Market order placed on \nOANDA:XAUUSD\nClose\nBuy 1');
  assert.strictEqual(hit.kind, 'order-placed');
});

test('classify: "Limit order placed" is order-pending', () => {
  const hit = classify(byLabel['run2:C_limit_place'][0]);
  assert.strictEqual(hit.kind, 'order-pending');
});

// ---- (g) market entry pair -> order-filled only, no pending voice -----------
test('(g) market entry pair -> one order-filled, no pending', () => {
  const { proc, state } = makeProcessor();
  feed(proc, byLabel['run2:A_market_buy']);
  assert.deepStrictEqual(state.plays, ['order-filled']);
});

// ---- bracket submission -> one order-filled, legs silent --------------------
test('bracket submission -> one order-filled, rest silent', () => {
  const { proc, state } = makeProcessor();
  const texts = byLabel['E_bracket_submit'];
  assert.strictEqual(texts.length, 6);
  feed(proc, texts);
  assert.deepStrictEqual(state.plays, ['order-filled']);
  const silent = state.records.filter((r) => r.outcome === 'silent');
  assert.strictEqual(silent.length, 5); // market placed + SL/TP placed+modified
});

// ---- (c) manual close under all-on defaults ---------------------------------
test('(c) manual close -> one order-filled, cancelled pair suppressed, no cancelled voice', () => {
  const { proc, state } = makeProcessor();
  feed(proc, byLabel['E_timeout_close']);
  assert.deepStrictEqual(state.plays, ['order-filled']);
  const suppressed = state.records.filter((r) => r.outcome === 'suppressed-pair');
  assert.strictEqual(suppressed.length, 2);
  assert.ok(suppressed.every((r) => r.kind === 'order-cancelled'));
});

// ---- (a) SL trigger: sibling TP cancel suppressed, only Stop voice ----------
test('(a) SL trigger (cancel first) -> one stop-filled, TP cancel suppressed', () => {
  const { proc, state } = makeProcessor();
  const tpCancel = byLabel['E_timeout_close'][1];
  assert.ok(/Take Profit order cancelled/.test(tpCancel));
  feed(proc, [tpCancel]);
  assert.deepStrictEqual(state.plays, []);
  assert.strictEqual(state.records.length, 0); // buffered, unlogged so far
  state.now += 100;
  feed(proc, [SL_EXEC]);
  assert.deepStrictEqual(state.plays, ['stop-filled']);
  const suppressed = state.records.filter((r) => r.outcome === 'suppressed-pair');
  assert.strictEqual(suppressed.length, 1);
  assert.strictEqual(suppressed[0].text, tpCancel);
});

test('(a-rev) SL trigger (execution first) -> one stop-filled, late TP cancel suppressed', () => {
  const { proc, state } = makeProcessor();
  feed(proc, [SL_EXEC]);
  assert.deepStrictEqual(state.plays, ['stop-filled']);
  state.now += 500;
  feed(proc, [byLabel['E_timeout_close'][1]]); // TP cancelled just after
  const suppressed = state.records.filter((r) => r.outcome === 'suppressed-pair');
  assert.strictEqual(suppressed.length, 1);
  state.now += PAIR_WINDOW_MS + 1000;
  proc.flushExpired();
  assert.deepStrictEqual(state.plays, ['stop-filled']); // no cancelled voice ever
});

// ---- (b) TP trigger: mirror image --------------------------------------------
test('(b) TP trigger -> one target-filled, SL cancel suppressed', () => {
  const { proc, state } = makeProcessor();
  const slCancel = byLabel['E_timeout_close'][0];
  assert.ok(/Stop Loss order cancelled/.test(slCancel));
  feed(proc, [slCancel]);
  state.now += 100;
  feed(proc, [TP_EXEC]);
  assert.deepStrictEqual(state.plays, ['target-filled']);
  const suppressed = state.records.filter((r) => r.outcome === 'suppressed-pair');
  assert.strictEqual(suppressed.length, 1);
  assert.strictEqual(suppressed[0].text, slCancel);
});

// ---- reverse order with a market execution still suppresses ------------------
test('cancel right after a market execution -> suppressed at once', () => {
  const { proc, state } = makeProcessor();
  feed(proc, [byLabel['run2:A_market_buy'][1]]); // market executed
  assert.deepStrictEqual(state.plays, ['order-filled']);
  state.now += 500;
  feed(proc, [byLabel['E_timeout_close'][0]]); // SL cancelled
  const suppressed = state.records.filter((r) => r.outcome === 'suppressed-pair');
  assert.strictEqual(suppressed.length, 1);
  state.now += PAIR_WINDOW_MS + 1000;
  proc.flushExpired();
  assert.strictEqual(state.records.filter((r) => r.outcome === 'suppressed-pair').length, 1);
  assert.deepStrictEqual(state.plays, ['order-filled']);
});

// ---- (d) user cancels a lone resting limit -> cancelled voice ----------------
test('(d) user limit cancel -> order-cancelled voice, not suppressed', () => {
  const { proc, state } = makeProcessor();
  const limitCancel = byLabel['CLEANUP_cancel_orders'][0];
  assert.ok(/Limit order cancelled/.test(limitCancel));
  feed(proc, [limitCancel]);
  state.now += PAIR_WINDOW_MS + 1000;
  proc.flushExpired();
  assert.deepStrictEqual(state.plays, ['order-cancelled']);
  assert.strictEqual(state.records.length, 1);
  assert.strictEqual(state.records[0].kind, 'order-cancelled');
  assert.strictEqual(state.records[0].outcome, 'played');
});

// ---- (e) user removes a lone SL leg -> cancelled voice after the window -----
test('(e) lone SL cancel -> order-cancelled voice after window expires', () => {
  const { proc, state } = makeProcessor();
  const slCancel = byLabel['E_timeout_close'][0];
  assert.ok(/Stop Loss order cancelled/.test(slCancel));
  feed(proc, [slCancel]);
  assert.strictEqual(state.records.length, 0); // buffered, nothing logged yet
  assert.deepStrictEqual(state.plays, []);
  state.now += PAIR_WINDOW_MS + 1;
  proc.flushExpired();
  assert.deepStrictEqual(state.plays, ['order-cancelled']);
  assert.strictEqual(state.records.length, 1);
  assert.strictEqual(state.records[0].kind, 'order-cancelled');
  assert.strictEqual(state.records[0].outcome, 'played');
});

// ---- (f) limit placed -> pending voice; executed -> filled voice -------------
test('(f) limit placed then filled -> pending voice, then filled voice', () => {
  const { proc, state } = makeProcessor();
  const texts = byLabel['D_limit_fill'];
  assert.strictEqual(texts.length, 2);
  feed(proc, [texts[0]]); // placed
  assert.deepStrictEqual(state.plays, ['order-pending']);
  state.now += 2000; // stay clear of the cross-event debounce
  feed(proc, [texts[1]]); // executed
  assert.deepStrictEqual(state.plays, ['order-pending', 'order-filled']);
});

// ---- inferred SL/TP fills: dedicated clips by default, fallback when off ----
test('inferred stop/target fills -> dedicated clips; Order Filled fallback when toggles off', () => {
  assert.strictEqual(classify(SL_EXEC).kind, 'stop-filled');
  assert.strictEqual(classify(TP_EXEC).kind, 'target-filled');

  // v2.7 defaults (all toggles ON): dedicated clips.
  const dflt = makeProcessor();
  feed(dflt.proc, [SL_EXEC]);
  assert.deepStrictEqual(dflt.state.plays, ['stop-filled']);
  const dflt2 = makeProcessor();
  feed(dflt2.proc, [TP_EXEC]);
  assert.deepStrictEqual(dflt2.state.plays, ['target-filled']);

  // Toggles explicitly OFF: fall back to the Order Filled voice (kept rule).
  const offSettings = migrateSettings(null);
  offSettings.events['stop-filled'] = false;
  offSettings.events['target-filled'] = false;
  const off = makeProcessor(offSettings);
  feed(off.proc, [SL_EXEC]);
  assert.deepStrictEqual(off.state.plays, ['order-filled']);
  const off2 = makeProcessor(offSettings);
  feed(off2.proc, [TP_EXEC]);
  assert.deepStrictEqual(off2.state.plays, ['order-filled']);

  assert.strictEqual(soundFileFor('stop-filled', offSettings), 'sounds/stop-filled.wav');
  assert.strictEqual(soundFileFor('target-filled', offSettings), 'sounds/target-filled.wav');
  assert.strictEqual(soundFileFor('order-cancelled', offSettings), 'sounds/order-cancelled.wav');
  assert.strictEqual(soundFileFor('order-pending', offSettings), 'sounds/order-pending.wav');
});

// ---- (h) schema v3 migration --------------------------------------------------
test('(h) migration: v2 stored -> all toggles on, filled/volume preserved, runs once', () => {
  const storedV2 = {
    v: 2, enabled: true, volume: 0.5, filled: '2',
    events: {
      'order-filled': true, 'target-filled': false, 'stop-filled': false,
      'order-cancelled': false, 'order-pending': false
    }
  };
  const m = migrateSettings(storedV2);
  assert.strictEqual(m.v, 3);
  assert.strictEqual(m.filled, '2');
  assert.strictEqual(m.volume, 0.5);
  assert.strictEqual(m.enabled, true);
  for (const k of Object.keys(m.events)) assert.strictEqual(m.events[k], true, k);

  // Runs once only: a v3 object keeps the user's later toggle changes.
  m.events['stop-filled'] = false;
  const m2 = migrateSettings(m);
  assert.strictEqual(m2.v, 3);
  assert.strictEqual(m2.events['stop-filled'], false);
  assert.strictEqual(m2.events['order-filled'], true);
  assert.strictEqual(m2.filled, '2');
  assert.strictEqual(m2.volume, 0.5);

  // Fresh install: defaults are v3 with everything on.
  const fresh = migrateSettings(null);
  assert.strictEqual(fresh.v, 3);
  for (const k of Object.keys(fresh.events)) assert.strictEqual(fresh.events[k], true, k);
});

// ---- v2.7.1 fix 1: pair window is 1000 ms ------------------------------------
test('v2.7.1: PAIR_WINDOW_MS is 1000 (measured pair gaps were <= 86 ms)', () => {
  assert.strictEqual(PAIR_WINDOW_MS, 1000);
});

test('v2.7.1: manual close with ~90 ms cancel->exec gaps still suppresses both legs', () => {
  const { proc, state } = makeProcessor();
  const texts = byLabel['E_timeout_close']; // [SL cancel, TP cancel, market placed, market executed]
  feed(proc, texts.slice(0, 2)); // both bracket-leg cancels
  assert.deepStrictEqual(state.plays, []);
  state.now += 90; // widest gap class observed in real sequences (max 86 ms)
  feed(proc, texts.slice(2)); // placed (silent) + executed (claims the pair)
  assert.deepStrictEqual(state.plays, ['order-filled']);
  const suppressed = state.records.filter((r) => r.outcome === 'suppressed-pair');
  assert.strictEqual(suppressed.length, 2);
});

test('v2.7.1: lone leg cancel resolves at ~1000 ms, not 3000 ms', () => {
  const { proc, state } = makeProcessor();
  feed(proc, [byLabel['E_timeout_close'][0]]); // SL cancelled, never claimed
  state.now += 999;
  proc.flushExpired();
  assert.deepStrictEqual(state.plays, []); // window not yet expired
  state.now += 1; // exactly 1000 ms after the cancel
  proc.flushExpired();
  assert.deepStrictEqual(state.plays, ['order-cancelled']);
  assert.strictEqual(state.records.length, 1);
  assert.strictEqual(state.records[0].outcome, 'played');
});

// ---- v2.7.1 fix 2: executions are never eaten by the global debounce ---------
test('v2.7.1: limit filling 29 ms after placement still plays Order Filled', () => {
  const { proc, state } = makeProcessor();
  const texts = byLabel['D_limit_fill'];
  feed(proc, [texts[0]]); // placed -> Order Pending plays, arms the debounce
  assert.deepStrictEqual(state.plays, ['order-pending']);
  state.now += 29; // the live-measured case that lost its Filled sound
  feed(proc, [texts[1]]); // executed
  assert.deepStrictEqual(state.plays, ['order-pending', 'order-filled']);
});

test('v2.7.1: limit filling 500 ms after placement still plays Order Filled', () => {
  const { proc, state } = makeProcessor();
  const texts = byLabel['D_limit_fill'];
  feed(proc, [texts[0]]);
  assert.deepStrictEqual(state.plays, ['order-pending']);
  state.now += 500; // still inside the old 800 ms global debounce
  feed(proc, [texts[1]]);
  assert.deepStrictEqual(state.plays, ['order-pending', 'order-filled']);
});

// ---- v2.7.2 native execution-sound guard (pure helpers) -----------------------
test('v2.7.2 guard: native ON (checkbox checked) -> warning data', () => {
  assert.deepStrictEqual(
    nativeSoundGuard({ controlFound: true, checked: true, onOnlyParts: true }),
    { state: 'on', warn: true });
  assert.deepStrictEqual(
    nativeSoundGuard({ controlFound: true, checked: true, onOnlyParts: false }),
    { state: 'on', warn: true });
});

test('v2.7.2 guard: native OFF -> no warning', () => {
  assert.deepStrictEqual(
    nativeSoundGuard({ controlFound: true, checked: false, onOnlyParts: false }),
    { state: 'off', warn: false });
  // A readable checkbox wins over ON-only parts that have not unmounted yet.
  assert.deepStrictEqual(
    nativeSoundGuard({ controlFound: true, checked: false, onOnlyParts: true }),
    { state: 'off', warn: false });
});

test('v2.7.2 guard: control missing -> unknown, no warning', () => {
  assert.deepStrictEqual(
    nativeSoundGuard({ controlFound: false, checked: null, onOnlyParts: false }),
    { state: 'unknown', warn: false });
  assert.deepStrictEqual(
    nativeSoundGuard({ controlFound: false, checked: null, onOnlyParts: true }),
    { state: 'unknown', warn: false });
  assert.deepStrictEqual(nativeSoundGuard(null), { state: 'unknown', warn: false });
  assert.deepStrictEqual(nativeSoundGuard(undefined), { state: 'unknown', warn: false });
});

test('v2.7.2 guard: unreadable checkbox falls back to ON-only parts', () => {
  // Slider/melody cells render only while the native sound is ON.
  assert.deepStrictEqual(
    nativeSoundGuard({ controlFound: true, checked: null, onOnlyParts: true }),
    { state: 'on', warn: true });
  // No parts and no readable state: cannot conclude OFF (parts render late),
  // so stay silent rather than guessing.
  assert.deepStrictEqual(
    nativeSoundGuard({ controlFound: true, checked: null, onOnlyParts: false }),
    { state: 'unknown', warn: false });
});

test('v2.7.2 toggle target: label > input > cell, nothing -> null', () => {
  assert.strictEqual(nativeToggleTargetKind({ label: true, input: true, cell: true }), 'label');
  assert.strictEqual(nativeToggleTargetKind({ label: false, input: true, cell: true }), 'input');
  assert.strictEqual(nativeToggleTargetKind({ label: false, input: false, cell: true }), 'cell');
  assert.strictEqual(nativeToggleTargetKind({ label: false, input: false, cell: false }), null);
  assert.strictEqual(nativeToggleTargetKind(null), null);
  assert.strictEqual(nativeToggleTargetKind(undefined), null);
});

console.log('\n' + passed + ' tests passed');
