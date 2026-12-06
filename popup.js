'use strict';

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

// Keep in sync with migrateSettings in content.js.
function migrateSettings(stored) {
  var s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  if (!stored) return s;
  if (typeof stored.enabled === 'boolean') s.enabled = stored.enabled;
  if (typeof stored.volume === 'number') s.volume = stored.volume;
  if (stored.filled === '1' || stored.filled === '2') s.filled = stored.filled;
  if (stored.filledVoice === 'nt') s.filled = '1';
  if (stored.filledVoice === 'video') s.filled = '2';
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

var settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));

function save() {
  chrome.storage.local.set({ tvOrderVoiceSettings: settings });
}

function playFile(file) {
  var a = new Audio(chrome.runtime.getURL(file));
  a.volume = settings.volume;
  a.play();
}

function applyToUI() {
  document.getElementById('enabled').checked = settings.enabled;
  document.getElementById('volume').value = settings.volume;
  document.getElementById('volpct').textContent = Math.round(settings.volume * 100) + '%';
  document.getElementById('voice1').classList.toggle('selected', settings.filled === '1');
  document.getElementById('voice2').classList.toggle('selected', settings.filled === '2');
  document.querySelectorAll('[data-event]').forEach(function (el) {
    el.checked = settings.events[el.getAttribute('data-event')] !== false;
  });
}

chrome.storage.local.get('tvOrderVoiceSettings', function (res) {
  settings = migrateSettings(res && res.tvOrderVoiceSettings);
  applyToUI();
});

document.getElementById('enabled').addEventListener('change', function (e) {
  settings.enabled = e.target.checked; save();
});
document.getElementById('volume').addEventListener('input', function (e) {
  settings.volume = parseFloat(e.target.value);
  document.getElementById('volpct').textContent = Math.round(settings.volume * 100) + '%';
  save();
});

['voice1', 'voice2'].forEach(function (id, i) {
  document.getElementById(id).addEventListener('click', function (e) {
    if (e.target.closest('.play')) return;
    settings.filled = String(i + 1);
    save(); applyToUI();
  });
});

document.querySelectorAll('[data-play]').forEach(function (btn) {
  btn.addEventListener('click', function (e) {
    e.stopPropagation();
    playFile('sounds/order-filled-' + btn.getAttribute('data-play') + '.wav');
  });
});
document.querySelectorAll('[data-play-kind]').forEach(function (btn) {
  btn.addEventListener('click', function () {
    playFile('sounds/' + btn.getAttribute('data-play-kind') + '.wav');
  });
});
document.querySelectorAll('[data-event]').forEach(function (el) {
  el.addEventListener('change', function () {
    settings.events[el.getAttribute('data-event')] = el.checked;
    save();
  });
});

// ---- Toast log ---------------------------------------------------------------
var toastLog = [];

function fmtTime(t) {
  var d = new Date(t);
  function p(n) { return (n < 10 ? '0' : '') + n; }
  return p(d.getMonth() + 1) + '/' + p(d.getDate()) + ' ' +
    p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function renderLog() {
  var box = document.getElementById('toastlog');
  if (!toastLog.length) {
    box.textContent = 'まだ記録がありません。TradingView で注文・決済をすると、通知の文面がここに残ります。';
    return;
  }
  box.innerHTML = toastLog.slice().reverse().map(function (e) {
    var kind = e.kind || 'unmatched';
    return '<div class="row"><span class="lt">' + fmtTime(e.t) + '</span> ' +
      '<span class="lk">' + esc(kind) + '</span> (' + esc(e.outcome) + ') ' +
      esc(e.text) + '</div>';
  }).join('');
}

function loadLog() {
  chrome.storage.local.get('tvOrderVoiceToastLog', function (res) {
    toastLog = (res && Array.isArray(res.tvOrderVoiceToastLog)) ? res.tvOrderVoiceToastLog : [];
    renderLog();
  });
}
loadLog();

chrome.storage.onChanged.addListener(function (changes, area) {
  if (area === 'local' && changes.tvOrderVoiceToastLog) {
    toastLog = changes.tvOrderVoiceToastLog.newValue || [];
    renderLog();
  }
});

document.getElementById('copylog').addEventListener('click', function () {
  var btn = this;
  var lines = toastLog.map(function (e) {
    return new Date(e.t).toISOString() + '\t' + (e.kind || 'unmatched') + '\t' +
      e.outcome + '\t' + e.text;
  }).join('\n');
  navigator.clipboard.writeText(lines || '(empty)').then(function () {
    btn.textContent = 'Copied';
    setTimeout(function () { btn.textContent = 'Copy log'; }, 1200);
  });
});

document.getElementById('clearlog').addEventListener('click', function () {
  toastLog = [];
  chrome.storage.local.set({ tvOrderVoiceToastLog: [] });
  renderLog();
});
