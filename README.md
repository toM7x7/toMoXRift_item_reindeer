# トナカイ

首輪に鈴をつけた、実物大のトナカイ。[XRift](https://xrift.net) のワールドに置いて使うアイテムです。

![ソリを引く、赤い鼻のトナカイ](public/thumbnail.png)

## 遊び方

| すること | どうなるか |
|---|---|
| 放っておく | 置いた場所のまわりを歩き、雪を掘って食べたり、伏せたりする |
| 近づく | そちらを向いて見る |
| 体を押す | 自分がトナカイになる。ジャンプやフライで空を駆ける |
| 鞍を押す | 背中に乗る |
| ソリを押す | ソリに乗る |

歩くのは W/S/A/D、駆けるのは Shift、飛ぶのは見上げて W。トナカイになった人がいれば、乗っている人を運びます。いなければ、背中かソリの人が走らせます。

キーが効くのは、トナカイになっている人と、背中・ソリに乗っている人です。

| キー | VR | すること |
|---|---|---|
| R | 左手の X | ソリを出す・しまう（人が乗っている間はしまわない） |
| N | 左手の Y | 赤い鼻をつける・消す |
| B | 右手の B | 元の姿に戻る（離れた所からでも） |

トナカイになってしゃがむと、伏せます。同じ人が出せるのは 1 頭までです。

## 中身

| 場所 | 役割 |
|---|---|
| `src/Item.tsx` | 押す・座る・キー・部屋での共有。画面の言葉は `src/words.ts` |
| `src/press.tsx` | 鞍とソリの、押すための見えない箱 |
| `src/deer/` | トナカイの体。骨と姿勢（`rig.ts`）、動き（`motions.ts`）、ふるまい（`brain.ts` `actor.ts`）、鈴（`bells.ts`）、音（`audio.ts`）、空を駆けた跡の光（`trail.ts`）、遠目の形（`detail.ts`）、押せる所（`hit.ts`） |
| `src/ride/` | 背中とソリの座席、走る・飛ぶ、ソリの追従、乗り手の脚 |
| `src/wear.ts` | トナカイになったときの動きと、一人称の見え方 |
| `src/henshin/` `src/canon.ts` | アバターの骨格の読み取り。[gorilla-morph-system](https://github.com/toM7x7/gorilla-morph-system) から |
| `src/pose-lib/` | 骨格の推定と姿勢の計算。[xrift-avatar-pose-control](https://github.com/toM7x7/xrift-avatar-pose-control) から |
| `public/` | 配信するモデル・鈴の音・サムネイル |
| `making/` | モデルの作り方と、作るスクリプト（[making/README.md](making/README.md)） |

作るときの決まり：

- 公式の `Interactable` と `Seat` は、置かれた瞬間に中にある物だけを押せるようにする。後から足した物は押せないので、押すための箱は最初から置いたままにし、使えないときは光線を素通しにする。
- 乗り手の腰は、描く間だけ、鞍とソリの座面の今の位置に合わせる。
- 歩き回りとしぐさは、共有時計から全員が同じ計算をする。送り合うのは「誰がなっているか」「ソリ」「赤い鼻」だけ。
- 9 m より遠くと影は、粗い三角形で描く。

## 動かす

```powershell
npm install
```

```powershell
npm run dev
```

- `http://127.0.0.1:5345/`：歩いて試す
- `?lab`：確認用。動きを 1 つ選んで止められる
- `?lab&wear`：木のマネキン 2 体をアバターの代わりにして、変身を試す
- `?lab&wear&ride`：坂・台・壁のある場所で、背中とソリを試す

検査は、開発サーバーを動かしたまま別の端末画面で流します。Playwright と Chromium が別に要ります（Windows 用。Chromium の場所は各スクリプトの先頭の `exe`）。

- `node scripts/capture.mjs`：全部の検査。`ride` `sled` `hits` のように名前を付けると、その場面だけ
- `node scripts/perf.mjs 名前`：重さの計測
- `node scripts/thumbnail.mjs`：サムネイル

## 分かっていないこと

VR・スマホ・複数人での動きは、本番の部屋ではまだ確かめていません。体をぶつける当たりはなく、ソリは壁を通り抜けます。

## 鈴の音

Freesound の JoshuaPomeroy さんの録音です。6 本とも CC0 1.0 で、頭の無音を切り、終わりを短く絞って使っています。

| ファイル | 元の音 |
|---|---|
| `bell-short-1.mp3` | [Sleigh Bell Short 01](https://freesound.org/people/JoshuaPomeroy/sounds/541360/) |
| `bell-short-2.mp3` | [Sleigh Bell Short 02](https://freesound.org/people/JoshuaPomeroy/sounds/541359/) |
| `bell-mid-1.mp3` | [Sleigh Bell Mid 01](https://freesound.org/people/JoshuaPomeroy/sounds/541358/) |
| `bell-mid-2.mp3` | [Sleigh Bell Mid 02](https://freesound.org/people/JoshuaPomeroy/sounds/541357/) |
| `bell-long-1.mp3` | [Sleigh Bell Long 01](https://freesound.org/people/JoshuaPomeroy/sounds/541354/) |
| `bell-long-2.mp3` | [Sleigh Bell Long 02](https://freesound.org/people/JoshuaPomeroy/sounds/541353/) |

## ライセンス

[MIT](LICENSE)
