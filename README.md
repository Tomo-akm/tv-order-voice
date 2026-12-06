# TV Order Voice

TradingView の約定通知を検知して、NinjaTrader 風の音声アナウンスを再生するツール。
ブラウザ版向けの **Chrome 拡張機能** と、デスクトップ版向けの **CDP ウォッチャー** の2形態があります。

鳴る音声: Order Filled（1 / 2 の2種から選択） / Target Filled / Stop Filled / Order Cancelled / Order Pending
音声ファイルは `sounds/` に収録。Order Filled 1 が標準セット、2 が動画から切り出した声。
他の音声を差し替える場合は同じファイル名で上書きする。

※ 個人制作・非商用のツールです。TradingView 公式とは関係ありません。

## Chrome 拡張（ブラウザ版）

### インストール

1. このリポジトリをダウンロード（Code → Download ZIP）して展開し、PC 上の分かりやすい場所に置く（例: ドキュメント直下。削除すると拡張が消えるので置きっぱなしにする）
2. Chrome で `chrome://extensions` を開く
3. 右上の「デベロッパーモード」を ON
4. 「パッケージ化されていない拡張機能を読み込む」→ 展開したフォルダを選択

### 使い方

- TradingView のタブを開いてトレードするだけ。約定通知トーストが出ると音声が鳴る
- ブラウザの仕様で、ページを一度クリックした後でないと音が鳴らないことがある
- 設定は2か所から変更できる（どちらも即時同期する）:
  - 拡張アイコンのポップアップ（有効/無効、音量、Order Filled 1/2、アナウンス別の ON/OFF、テスト再生）
  - TradingView の Settings → Trading タブ、Execution sound の下に組み込まれる「Order voice」欄
    （TradingView 側の UI が変わると組み込みが効かなくなることがある。その場合はポップアップ側を使う）

## デスクトップ版（CDP ウォッチャー）

TradingView デスクトップアプリは拡張機能を入れる仕組みがないため、アプリを
デバッグポート（CDP）付きで起動し、外部の Node.js ウォッチャーが約定トーストを
監視して同じ音声を再生する方式です。詳しくは [desktop/README-desktop.md](desktop/README-desktop.md)。

- 必要環境: Windows + TradingView Desktop + Node.js 24
- 起動: `desktop/start-tv-voice.ps1` を実行（TradingView をポート付きで起動し、ウォッチャーを常駐）
- 非公式の仕組みなので、TradingView のアップデートで動かなくなることがあります

## 仕組みと注意

- 画面に追加される通知要素のテキストを監視し、「... order executed on」等の実トースト文面パターンを分類して再生する（分類ロジックは実セッションで採取した文面に基づく）
- ブラケット注文の片脚キャンセル（手動決済に付随する Stop Loss / Take Profit の cancelled）は、約定本体とペアで抑制される
- TradingView 側の UI が変わると検知パターンが合わなくなることがある。その場合は content.js / desktop/inject.js の classify() を直す
- 検知はベストエフォート。注文パネル側の再描画などで稀に誤検知・取りこぼしがありうる
- スマホアプリでは使えません
