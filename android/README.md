# Gravity Watch 安卓版 1.0.0

在手机浏览器里打开[安卓版介绍页](https://gravity-watch-face.xiaosang.cc/android/)，[下载 APK](https://gravity-watch-face.xiaosang.cc/android/GravityWatch-1.0.0.apk) 后打开。可用 [SHA-256 文件](https://gravity-watch-face.xiaosang.cc/android/GravityWatch-1.0.0.apk.sha256) 校验。首次安装时，Android 可能需要你允许当前文件管理器安装应用。需要 Android 8.0 或更高版本、支持 OpenGL ES 3.0 的设备及支持 WebGL 2 的 Android System WebView。

<img src="docs/tennis.png" width="235" alt="网球场首页"> <img src="docs/tracking.png" width="235" alt="允许前摄并检测到脸"> <img src="docs/paused.png" width="235" alt="切到后台返回后，视角光照保持关闭">

## 怎么体验

1. 打开后是网球场。倾斜或平移手机，观察网球的滚动、惯性和回弹。点击场景名切换 12 个场景。
2. 点击右上角设置，开启「视角光照」，允许使用相机。看到「已跟随」后，固定手机，左右移动头部或稍微靠近屏幕。球面反光、补光和视差会随之变化。切换到钻石库更容易看清反光。
3. 关闭开关或将应用切到后台，前摄会断开。再次进入时需要主动开启。拒绝相机权限仍能用重力、触摸和自动演示。

## 实现和隐私

- 安卓原生层负责相机、传感器、震动和窗口。WebView 只加载 APK 内的 Three.js 场景、碰撞音效及物理引擎。发布包关闭 WebView 调试，移除网站统计和外链，只声明 CAMERA 和 VIBRATE。相机可选。
- 重力方向控制房间主光。环境光传感器提供曝光参考。前摄优先读取人脸框，缺失时用系统 FaceDetector 分析降采样的灰度帧。取最大人脸的位置、相对大小和全画面左右亮度差，平滑调整离轴投影、补光、轮廓光及主光偏向。超过 380 毫秒没检测到脸时逐渐回中。光源和距离是估计值。
- 相机帧仅在设备内存中处理，不保存、不上传、不识别身份。没有摄像头或看不到脸时，重力感应和基础光照照常工作。
- 网球以 67 毫米直径和 57.7 克质量换算物理尺度。按厚壳计算转动惯量，使用速度平方阻力和按接触载荷计算的滚动阻力。每秒 240 个固定步，单帧最多补算 125 毫秒。其它场景沿用各自的材质参数。球场和球网是背景纹理。
- 安卓端渲染分辨率受屏幕像素比、3.5 倍上限和 380 万像素预算共同限制。直接绘制到抗锯齿缓冲，省去全屏泛光。球面采用 1024 × 512 的颜色和凹凸贴图。

## 构建

在项目根目录运行。使用 Node 24 或更高版本、pnpm、JDK 17、Android SDK 36 和 Build Tools 35.0.0。设置好 JAVA_HOME、ANDROID_HOME，让 pnpm 和 JDK 命令在 PATH 中可用。首次构建需下载依赖。

```sh
pnpm install
pnpm run build
node --test android/tests/*.test.mjs
(cd android && ./gradlew testDebugUnitTest lintRelease assembleDebug)
```

Gradle 自动调用 Vite 的 android 模式。调试包使用不同的应用 ID。正式构建使用 keytool、openssl、apksigner、zipalign、aapt、unzip 和 shasum。

```sh
android/release.sh
(cd android/releases && shasum -a 256 -c GravityWatch-1.0.0.apk.sha256)
adb install -r android/releases/GravityWatch-1.0.0.apk
```

签名身份保存在仓库外的 `~/.android/gravity-watch/`，请将该目录加密备份。迁移机器时恢复同一套文件，也可通过 GRAVITY_SIGNING_DIR 指定位置。仅首次创建新应用身份时用 `android/release.sh --init-key`。后续升级保留签名，递增 app/build.gradle 的 versionCode 和 gradle.properties 的 gravityVersion。依赖已缓存时可用 `android/release.sh --offline`。

## 验证记录

2026-12-27，Android 15 / API 35 ARM64 模拟器，1080 × 2400，WebView 124。未连接实体手机。

| 检查项 | 结果 |
| --- | --- |
| 正式包 | APK v2 和 v3 签名、对齐、SHA-256、权限及离线入口检查通过。安装后进入网球场，可切换到钻石库。 |
| 授权和生命周期 | 启动时不申请相机。拒绝后可重新申请。授权后显示「已跟随」。系统相机日志记录连接与断开，返回应用或重启均未自动连接。 |
| 人脸与亮度 | 模拟器前摄使用 [scikit-image 的 NASA 测试照片](https://scikit-image.org/docs/stable/api/skimage.data.html#skimage.data.astronaut)。调试版实测能检测到脸，模拟倾斜和 0 至 900 lux 的环境变化可分别改变重力和曝光。照片不在安装包内。尚未验证真实人脸连续移动、弱光、发热和续航。 |
| 物理 | 0.1 秒自由下落约 5.10 厘米，首次回弹约为落差的 52.9%。同一输入下 10、30、60、90、120、144 Hz 在一秒后的位置和速度相同。 |
| 渲染 | 调试版遍历 12 个场景，WebGL 上下文正常。1081 × 2202 渲染、前摄跟随时，两秒内采到 120 次动画回调。该短测不代表真机持续帧率。高负载模拟器上首次启动曾超时，重试冷启动成功，部分场景首次加载会有等待。 |
| 自动检查 | 5 项 Node 测试、2 项 Java 测试、网页生产构建与桌面和触屏交互检查通过。Android Lint 无错误，保留 WebView 启用 JavaScript 与低版本备份配置两项提醒。 |

### 本地文件与重建

- 成品在 `android/releases/`，包含 APK 和同名 SHA-256 文件。签名身份不属于缓存。
- `android/app/build/`、`android/.gradle/` 和 `dist/` 为构建输出或缓存。运行上述构建和签名命令可重建。
- `.audit/android-v1/` 保存本次测试输入、构建日志、调试脚本和原始截图。使用只读模拟器、上面的测试照片作为前摄输入，重复授权、切换、退后台及重启步骤可生成新记录。用 `adb exec-out screencap -p` 保存截图。原始时间戳和历史日志无法完全复现。
- 公开安装包与校验文件在 `public/android/`。更新时复制签名后的同名文件并同步修改 `index.html`（本目录）、`../public/_headers`、下载信息及文档。安卓离线构建只复制音效、图标和 manifest，不包含介绍页与安装包。
