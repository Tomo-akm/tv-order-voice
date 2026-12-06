# TV Order Voice — Desktop版 (CDP) 試作 v0.1

Chrome拡張 (content.js v2.7.2) と同じ判定ロジック・同じWAV音声を、
TradingView デスクトップ版に CDP (Chrome DevTools Protocol) 経由で移植した試作。

## 構成 (C:\Users\tomon\tv-order-voice-desktop\)

- `watcher.mjs` — Node 24 製ウォッチャー。`http://127.0.0.1:9222/json/list` を
  3秒ごとにポーリングし、ページターゲットに inject.js を注入。`__tvovPlay`
  バインドでイベントを受け、同じ sounds/*.wav を PowerShell
  System.Media.SoundPlayer で再生。ログは watcher.log。
- `inject.js` — ページ側スクリプト。content.js から classify / pair gate /
  toast processor / トーストDOM抽出を移植（chrome.* API と設定パネルはなし）。
- `settings.json` — v2.7 デフォルト（全イベントON、filled=1、volume 0.9）。
  手で編集して watcher を再起動すれば反映。
- `start-tv-voice.ps1` — ランチャー。TradingView を
  `--remote-debugging-port=9222` 付きで起動し、watcher を最小化ウィンドウで
  起動する。TV が既にポートなしで起動中の場合は、そのままでは付け直せない
  ため「完全に閉じてから再実行」と案内して終了する。
- `sounds/` — 拡張と同じ6個のWAV。

## 確認済み (2026-12-06)

- **MSIX (Store) 版でも CDP は使える** — 公式サイトの exe インストーラーは
  既に配布終了（tvd-packages の exe/msi は 403）。`C:\Program Files\WindowsApps\TradingView.Desktop_*\TradingView.exe`
  を直接 `--remote-debugging-port=9222` 付きで起動すると、ポートが開き
  `/json/version` が `Chrome/156.0.8078.75` を返す。MSIX はダメという
  ネット情報は、この起動方法では当てはまらなかった。
- **セルフテスト PASS** (2026-12-06 11:07 JST): 偽トースト
  ("Market order executed on" + Buy 1 at 3,655.310) を注入 →
  `PLAY order-filled -> order-filled-1.wav`。watcher は常駐中
  （タスク TVOVWatcherTest 経由で session 1 で起動）。

## 残りの確認

- Win 本体で音が実際に聞こえるか（PlaySync は session 1 で実行済みのはず）。
- 実ログイン状態での本物トースト（要：本人がデスクトップ版にログイン。
  **ログインすると Chrome 側の TV セッションが切れる**＝TV は単一セッション制）。
- 設定変更は settings.json 手編集（パネル移植は未対応）。

## 注意

- ポートは localhost 限定。TV のアップデートで CDP/内部DOMが変わると壊れる
  可能性がある（非公式の仕組み）。
- TV の自動更新で再起動されると、ポートなしで起動し直すことがある。
  その場合はランチャーから起動し直す。
