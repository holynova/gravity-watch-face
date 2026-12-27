# Gravity Watch Face

[简体中文](README.md) · [Open the site](https://gravity-watch-face.xiaosang.cc/) · [GitHub](https://github.com/holynova/gravity-watch-face)

Gravity Watch opens on the tennis court. Tilt your phone, drag a ball, or press play to let the balls roll on their own. Select the scene name to see all 12 scenes or use the arrows to browse them one at a time.

<img src="assets/screenshot.png" width="360" alt="Tennis court and scene picker on a phone">

On desktop, use the arrow keys or WASD to steer gravity. Press `[` and `]` to switch scenes. Double-click an empty spot to shake the scene. Open settings to adjust tilt, toggle haptics, or reset the scene.

Collision sounds come from Kenney Impact Sounds and Meta Open Sound (CC0). Direct links like [Diamonds](https://gravity-watch-face.xiaosang.cc/?theme=diamonds) still open the selected scene.

The [Android app](android/README.md) works offline. In settings, turn on 视角光照 and grant front camera access to see parallax and reflections respond to head movement.

## Run locally

```sh
pnpm install
pnpm run dev
```

For mobile sensor testing on your local network, run `pnpm run dev:https`.

## Deployment

Check Cloudflare Workers Builds after pushing to `main`. For a manual deployment, run `pnpm run build`, `pnpm run deploy:check`, and `pnpm exec wrangler deploy` from the same commit.

<a href="https://gravity-watch-face.xiaosang.cc/"><img src="assets/qr.png" width="112" alt="Scan to open the site"></a>
