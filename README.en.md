# Gravity Watch Face

[简体中文](README.md) · [Open the site](https://gravity-watch-face.xiaosang.cc/) · [GitHub](https://github.com/holynova/gravity-watch-face)

Tilt your phone or drag the desktop gimbal to tumble 12 curated 3D PBR physics scenes with tilt-driven dynamic lighting and realistic gravity: courts, diamonds, gold bars, white Mahjong dice on a felt Mahjong table, refractive crystal ice cubes, marbles, porcelain, balloons, Super Bounce, and a Paper · Wood · Stone mix.

<img src="assets/screenshot.png" width="360" alt="Gravity playground on a phone">

Features open-source CC0 recorded collision audio (Kenney Impact Sounds & Meta Open Sound), per-material haptics, unmistakable vector pictogram swatches, and one-tap Previous / Next scene controls.

## Run locally

```sh
npm install
npm run dev
```

For mobile sensor testing on your local network, run `npm run dev:https`.

Publish the Cloudflare Worker from `main` with `npm run deploy`.

<a href="https://gravity-watch-face.xiaosang.cc/"><img src="assets/qr.png" width="112" alt="Scan to open the site"></a>

Cloudflare Workers Builds runs `npm run build` and deploys the production Worker after `git push origin main`.
