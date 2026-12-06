# TV Order Voice — Desktop版 (CDP) v0.3

Chrome拡張 (content.js v2.7.2) と同じ判定ロジック・同じWAV音声を、
TradingView デスクトップ版に CDP (Chrome DevTools Protocol) 経由で移植した版。

## インストール（ダブルクリックだけ）

1. 配布 zip を展開する
2. **`install.bat` をダブルクリック** する
   - PowerShell の実行ポリシーは自動で回避される（管理者権限は不要）
   - `%LOCALAPPDATA%\TVOrderVoice` にコピーされ、ウォッチャーが
     Windows ログイン時に自動起動するようになる
   - デスクトップに **「TradingView Order Voice」ショートカット** ができる
   - 最後にウォッチャーが起動し、成功したかどうかが画面に表示される
3. 以後はそのショートカットから TradingView を起動するだけ。
   ウォッチャーは常駐していて、TradingView に自動で接続し、
   接続できたらバルーンで知らせる

- 再度 install.bat を実行すればそのまま上書き更新される
  （古いウォッチャーは自動で停止・再起動するので音が二重にならない）
- やめたいときは **`uninstall.bat`**（ショートカット削除＋ウォッチャー
  停止。本体フォルダの削除は確認してから）

通常のアイコンから TradingView を起動してしまった場合は、後から接続
できないため、ウォッチャーがバルーン通知で知らせる。その場合は
TradingView を完全に閉じて、専用ショートカットから起動し直す。

## Node.js は不要

- 配布版の `watcher.exe` は Node.js ランタイム同梱の単体 exe
  （Node SEA でビルド）。Node.js が入っていない PC でも動く
- 開発者向けに `watcher.cjs`（Node 24 で直接実行）も同梱
- exe は署名がないため、初回実行時に Windows SmartScreen の警告が
  出ることがある（「詳細情報」→「実行」）

## 構成

- `install.bat` / `install.ps1` — 初回セットアップ
- `uninstall.bat` / `uninstall.ps1` — アンインストール
- `watcher.cjs` / `watcher.exe` — ウォッチャー本体。CDP
  `http://127.0.0.1:9222` を監視し、ページに inject.js を注入。
  `__tvovPlay` バインドでイベントを受け、sounds/*.wav を
  PowerShell System.Media.SoundPlayer で再生。ログは watcher.log
- `inject.js` — ページ側スクリプト。content.js から classify /
  pair gate / toast processor / トーストDOM抽出を移植
- `settings.json` — v2.7 デフォルト（全イベントON、filled=1、
  volume 0.9）。編集してウォッチャーを再起動すれば反映
- `start-tv-voice.ps1` — TradingView を
  `--remote-debugging-port=9222` 付きで起動するランチャー
  （デスクトップショートカットの実体。黒い画面は出ない）
- `build-exe.ps1` — watcher.exe のビルド（要 Node 24、開発者向け）
- `sounds/` — 拡張と同じ6個のWAV

## 確認済み (2026-12-06)

- **MSIX (Store) 版でも CDP は使える** — 公式サイトの exe
  インストーラーは配布終了（tvd-packages の exe/msi は 403）。
  `C:\Program Files\WindowsApps\TradingView.Desktop_*\TradingView.exe`
  を直接 `--remote-debugging-port=9222` 付きで起動すると、ポートが
  開き `/json/version` が応答する
- **セルフテスト PASS**: 偽トースト ("Market order executed on" +
  Buy 1 at 3,655.310) を注入 → `order-filled-1.wav` 再生
  （node 版・exe 版の両方で確認）
- **install.bat のダブルクリック相当の実行を実機確認**: 日本語表示、
  自動起動登録、ショートカット作成、ウォッチャー起動まで全ステップ
  [OK]。再インストール（上書き更新）も確認済み

## 開発メモ

- .ps1 は **UTF-8 BOM 付き** で保存すること。BOM なし UTF-8 は
  Windows PowerShell 5.1 が Shift-JIS と誤読し、日本語文字列が
  壊れて構文エラーになる（v0.3 で実際に踏んだ）
- .bat は **CRLF 改行** で保存すること（LF のみだと cmd.exe が
  ラベルや行を誤読することがある）

## 残りの確認

- 実ログイン状態での本物トースト（デスクトップ版にログインすると
  **Chrome 側の TV セッションが切れる**＝TV は単一セッション制）

## 注意

- ポートは localhost 限定。TV のアップデートで CDP/内部DOMが
  変わると壊れる可能性がある（非公式の仕組み）
- TV の自動更新で再起動されると、ポートなしで起動し直すことが
  ある。その場合は専用ショートカットから起動し直す
