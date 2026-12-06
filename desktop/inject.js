// TV Order Voice — Desktop (CDP) injected script v0.1
//
// Same toast classification / pair-gate / processor logic as the Chrome
// extension (content.js v2.7.2), adapted for injection into the
// TradingView Desktop app over CDP:
//   - settings come from window.__TVOV_SETTINGS__ (injected by the
//     watcher before this script; defaults below otherwise)
//   - playback is delegated to the watcher process through the CDP
//     binding window.__tvovPlay(JSON string {kind})
//   - the toast log goes through window.__tvovLog(JSON string)
// No chrome.* APIs, no settings-panel injection (prototype scope).

(function () {
  'use strict';
  if (window.__tvovInstalled) return;
  window.__tvovInstalled = true;

  var EVENT_KINDS = ['order-filled', 'target-filled', 'stop-filled', 'order-cancelled', 'order-pending'];

  var DEFAULT_SETTINGS = {
    v: 3,
    enabled: true,
    volume: 0.9,
    filled: '1',
    events: {
      'order-filled': true,
      'target-filled': true,
      'stop-filled': true,
      'order-cancelled': true,
      'order-pending': true
    }
  };

  function currentSettings() {
    var s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    var w = window.__TVOV_SETTINGS__;
    if (w) {
      if (typeof w.enabled === 'boolean') s.enabled = w.enabled;
      if (typeof w.volume === 'number') s.volume = w.volume;
      if (w.filled === '1' || w.filled === '2') s.filled = w.filled;
      if (w.events) EVENT_KINDS.forEach(function (k) {
        if (typeof w.events[k] === 'boolean') s.events[k] = w.events[k];
      });
    }
    return s;
  }

  // ---- classify: verbatim from content.js v2.7.2 ----
  function classify(rawText) {
    if (!rawText) return null;
    var text = String(rawText).replace(/\s+/g, ' ').trim();
    if (text.length < 3 || text.length > 250) return null;
    var t = text.toLowerCase();
    if (t.indexOf('stop loss order executed') !== -1) return { kind: 'stop-filled', strong: true };
    if (t.indexOf('take profit order executed') !== -1) return { kind: 'target-filled', strong: true };
    if (t.indexOf('stop loss order cancelled') !== -1) return { kind: 'order-cancelled', strong: true, bracket: 'stop' };
    if (t.indexOf('take profit order cancelled') !== -1) return { kind: 'order-cancelled', strong: true, bracket: 'target' };
    if (t.indexOf('market order executed') !== -1) return { kind: 'order-filled', strong: true, market: true };
    if (t.indexOf('limit order executed') !== -1) return { kind: 'order-filled', strong: true };
    if (/\border executed\b/.test(t)) return { kind: 'order-filled', strong: true };
    if (/\border cancelled\b/.test(t) || /\border canceled\b/.test(t)) return { kind: 'order-cancelled', strong: true };
    if (t.indexOf('limit order placed') !== -1) return { kind: 'order-pending', strong: true };
    if (/\border (placed|modified)\b/.test(t)) return { kind: 'order-placed', strong: true };
    return null;
  }

  // ---- pair gate: verbatim from content.js v2.7.2 ----
  var PAIR_WINDOW_MS = 1000;
  function createPairGate(windowMs) {
    var pending = [];
    var lastExecAt = null;
    return {
      onCancel: function (entry, now) {
        if (lastExecAt !== null && now - lastExecAt <= windowMs) return 'suppressed';
        for (var i = 0; i < pending.length; i++) {
          if (pending[i].text === entry.text) return 'buffered';
        }
        pending.push({ text: entry.text, hit: entry.hit, at: now });
        return 'buffered';
      },
      onExec: function (now) {
        lastExecAt = now;
        var out = pending;
        pending = [];
        return out;
      },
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

  // ---- toast processor: verbatim logic from content.js v2.7.2 ----
  function createToastProcessor(env) {
    var gate = createPairGate(PAIR_WINDOW_MS);
    var lastFired = {};
    var lastAnyAt = 0;

    function emit(text, hit) {
      var s = env.settings();
      var h = hit;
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
      if (hit.kind === 'order-filled' || hit.kind === 'stop-filled' || hit.kind === 'target-filled') {
        var suppressed = gate.onExec(now);
        for (var i = 0; i < suppressed.length; i++) {
          env.record(suppressed[i].text, suppressed[i].hit, 'suppressed-pair');
        }
      }
      emit(text, hit);
    }

    function flushExpired() {
      var out = gate.expire(env.now());
      for (var i = 0; i < out.length; i++) emit(out[i].text, out[i].hit);
    }

    return { process: process, flushExpired: flushExpired, gate: gate };
  }

  // ---- DOM helpers: from content.js v2.7.2 ----
  function hasClassPrefix(el, prefix) {
    if (!el || !el.classList) return false;
    for (var i = 0; i < el.classList.length; i++) {
      if (el.classList[i].indexOf(prefix) === 0) return true;
    }
    return false;
  }

  function isToastLike(node) {
    var el = node;
    for (var i = 0; i < 5 && el; i++) {
      var cls = (el.className && typeof el.className === 'string') ? el.className : '';
      var role = (el.getAttribute && el.getAttribute('role')) || '';
      if (/toast|notif|alert/i.test(cls) || role === 'alert' || role === 'status') return true;
      el = el.parentElement;
    }
    return false;
  }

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

  // ---- wiring ----
  function send(binding, obj) {
    try {
      var fn = binding === 'play' ? window.__tvovPlay : window.__tvovLog;
      if (typeof fn === 'function') fn(JSON.stringify(obj));
    } catch (e) { /* ignore */ }
  }

  var processor = createToastProcessor({
    settings: currentSettings,
    play: function (kind) { send('play', { kind: kind }); },
    record: function (text, hit, outcome) {
      send('log', { text: String(text).slice(0, 160), kind: hit ? hit.kind : null, outcome: outcome });
    },
    now: function () { return Date.now(); },
    scheduleFlush: function (ms) {
      setTimeout(function () { processor.flushExpired(); }, ms);
    }
  });

  var ORDERISH = /order|注文|約定|limit|stop|market|target|指値|逆指値/i;

  function handleToastText(text) {
    var hit = classify(text);
    if (!hit) return;
    processor.process(text.replace(/\s+/g, ' ').trim(), hit);
  }

  function consider(node) {
    if (node.nodeType !== 1) return;
    if (node.closest && node.closest('[role="dialog"]')) return;
    var items = findToastItems(node);
    if (items.length) {
      items.forEach(function (li) { handleToastText(toastTextOf(li)); });
      return;
    }
    var text = node.innerText || node.textContent || '';
    var hit = classify(text);
    if (!hit) {
      if (isToastLike(node) && ORDERISH.test(text)) {
        send('log', { text: String(text).replace(/\s+/g, ' ').trim().slice(0, 160), kind: null, outcome: 'unmatched' });
      }
      return;
    }
    if (!hit.strong && !isToastLike(node)) {
      if (ORDERISH.test(text)) send('log', { text: String(text).replace(/\s+/g, ' ').trim().slice(0, 160), kind: hit.kind, outcome: 'not-toast' });
      return;
    }
    processor.process(text.replace(/\s+/g, ' ').trim(), hit);
  }

  function start() {
    var observer = new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i++) {
        var added = mutations[i].addedNodes;
        for (var j = 0; j < added.length; j++) consider(added[j]);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    send('log', { text: 'injected', kind: null, outcome: 'ready' });
  }

  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);
})();
