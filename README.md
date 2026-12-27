# 物理重力交互表盘

[English](README.en.md) · [安卓版介绍与下载](https://gravity-watch-face.xiaosang.cc/android/) · [打开网站](https://gravity-watch-face.xiaosang.cc/) · [GitHub](https://github.com/holynova/gravity-watch-face)

打开就是网球场。倾斜手机、拖动画面，或点播放让网球自动滚动。点顶部场景名可以在 12 个场景之间切换，也可以用两侧的箭头逐个浏览。

<img src="assets/screenshot.png" width="360" alt="网球场首页和顶部场景切换按钮">

在电脑上用方向键或 WASD 改变重力方向，按 `[` 和 `]` 切换场景。双击空白处摇一摇。点右上角的设置可以调整重力、震动或重置场景。

碰撞音效取自 Kenney Impact Sounds 和 Meta Open Sound（CC0）。可用 [钻石库](https://gravity-watch-face.xiaosang.cc/?theme=diamonds) 等场景链接直接打开对应场景。

[Android 版](android/README.md) 可离线运行。打开右上角设置里的「视角光照」，允许使用前置摄像头后，轻轻移动头部就能看到视差和反光变化。

[下载签名 APK v1.0.0](https://gravity-watch-face.xiaosang.cc/android/GravityWatch-1.0.0.apk) · [SHA-256](https://gravity-watch-face.xiaosang.cc/android/GravityWatch-1.0.0.apk.sha256) · [安装、隐私与测试记录](android/README.md)

[![Gravity Watch 安卓版，扫码下载](public/android/share.png)](https://gravity-watch-face.xiaosang.cc/android/)

## 本地运行

```sh
pnpm install
pnpm run dev
```

本地入口为 `http://localhost:5174/`，安卓介绍页为 `http://localhost:5174/android/`。局域网真机测试运动传感器时，运行 `pnpm run dev:https`。

## 发布

推送到 `main` 后检查 Cloudflare Workers Builds 的部署状态。手动发布时，在同一提交上运行 `pnpm run build`、`pnpm run deploy:check` 和 `pnpm exec wrangler deploy`。

<a href="https://gravity-watch-face.xiaosang.cc/"><img src="assets/qr.png" width="112" alt="扫码打开网站"></a>


## 素材来源

介绍页演示视频与场景预览取自本项目的实时渲染。网球插图使用 Blender 建模渲染，设置界面截自 Android 15 模拟器。音效使用上文列出的 CC0 素材。仓库未单独指定项目许可证。
