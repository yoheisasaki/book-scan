# 第0段階の実測（要約）

端末：iPhone、iOS 18.7 Safari ／ 日付：2026-12-18

| 項目 | 結果 |
|---|---|
| getUserMedia | 背面 ideal 4032x3024 → 3024x4032・30fps が取れた。focusMode は制御不可、torch あり、zoom 0.5〜10 |
| ImageCapture.takePhoto | {imageWidth:4032,imageHeight:3024} 指定で 3024x4032 の JPEG 約9.6MB、初回1.6秒・以降約0.4秒 |
| Wake Lock | 成功 |
| OPFS | 3MB×200個を2.6秒（quota 約39GB、persist() は許可されず） |
| DeviceMotion | 許可後 約60回/秒。静止時の回転の標準偏差 0.5〜1.3（deg/s） |
| 320px に縮めた映像の前コマ差分 | requestVideoFrameCallback で 22.9回/秒。差分値は 最小2.0・平均3.9・最大12.7（条件不明の参考値。しきい値は固定せず調整可能にする） |
