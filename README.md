# book-scan

本を開いてめくるだけで、1ページずつのきれいなデータにするスキャンアプリ（将来 App Store で配布予定）。

## spike（第0段階：実機計測）
iPhone（iOS 18.4以上）の Safari で、Web の技術だけで印刷に足りる撮影・画像処理ができるかを測る試験ページ。
- 開き方：`spike\` を https で公開（カメラは https 必須。PC では `localhost` 可）して iPhone で開く。上のボタンから順に押し、最後に「結果をぜんぶコピー」。
- PC での自動確認：`node scripts\check_spike.js`（Chrome が必要。playwright-core は `_work\npm` に入れる）。
- OpenCV.js は `spike\vendor\opencv.js`（@techstark/opencv-js 5.0.0-release.1 から取得）。
