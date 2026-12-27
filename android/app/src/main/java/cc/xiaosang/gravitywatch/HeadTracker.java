package cc.xiaosang.gravitywatch;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.*;
import android.hardware.camera2.*;
import android.hardware.camera2.params.Face;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.FaceDetector;
import android.media.Image;
import android.media.ImageReader;
import android.os.*;
import android.util.Size;
import android.view.Display;
import java.nio.ByteBuffer;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;

/** Only the coarse position, relative size, and light imbalance reach the renderer. */
final class HeadTracker {
    private final CameraManager manager;
    private final Display display;
    private final HandlerThread thread = new HandlerThread("Viewpoint");
    private final Handler handler;
    private volatile Session current;
    private volatile String error = "null";

    HeadTracker(Context context, Display display) {
        manager = context.getSystemService(CameraManager.class);
        this.display = display;
        thread.start();
        handler = new Handler(thread.getLooper());
    }

    String read() {
        Session s = current;
        if (s == null) return error;
        if (s.lastSeen != 0 && SystemClock.elapsedRealtime() - s.lastSeen > 380) return "[\"searching\"]";
        return s.output;
    }

    void start() {
        if (current != null) return;
        error = "null";
        Session s = new Session();
        current = s;
        handler.post(s::open);
    }

    void stop() {
        Session s = current;
        current = null;
        error = "null";
        if (s != null) handler.post(s::close);
    }

    void destroy() {
        stop();
        thread.quitSafely();
    }

    private final class Session extends CameraDevice.StateCallback {
        private volatile String output = "[\"starting\"]";
        private volatile long lastSeen;
        private long lastHardware, lastFrame;
        private int sensorOrientation;
        private Rect active;
        private CameraDevice device;
        private CameraCaptureSession capture;
        private ImageReader reader;
        private boolean hardware;
        private Bitmap bitmap;
        private int[] pixels;
        private FaceDetector detector;
        private final FaceDetector.Face[] faces = new FaceDetector.Face[3];
        private final PointF eyes = new PointF();
        private float balance;

        @SuppressLint("MissingPermission") // MainActivity checks CAMERA before constructing a session.
        void open() {
            if (current != this) return;
            try {
                for (String id : manager.getCameraIdList()) {
                    CameraCharacteristics c = manager.getCameraCharacteristics(id);
                    if (!Integer.valueOf(CameraCharacteristics.LENS_FACING_FRONT).equals(c.get(CameraCharacteristics.LENS_FACING))) continue;
                    StreamConfigurationMap map = c.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
                    if (map == null) continue;
                    Size[] sizes = map.getOutputSizes(ImageFormat.YUV_420_888);
                    if (sizes == null || sizes.length == 0) continue;
                    Size chosen = Collections.min(Arrays.asList(sizes), Comparator.comparingInt(
                        size -> Math.abs(size.getWidth() - 480) + Math.abs(size.getHeight() - 360)));
                    sensorOrientation = c.get(CameraCharacteristics.SENSOR_ORIENTATION);
                    active = c.get(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE);
                    int[] modes = c.get(CameraCharacteristics.STATISTICS_INFO_AVAILABLE_FACE_DETECT_MODES);
                    hardware = active != null && modes != null &&
                        Arrays.stream(modes).anyMatch(m -> m == CaptureRequest.STATISTICS_FACE_DETECT_MODE_SIMPLE);
                    reader = ImageReader.newInstance(chosen.getWidth(), chosen.getHeight(), ImageFormat.YUV_420_888, 3);
                    reader.setOnImageAvailableListener(this::frame, handler);
                    manager.openCamera(id, this, handler);
                    return;
                }
                fail("unavailable");
            } catch (CameraAccessException | RuntimeException ex) { fail("failed"); }
        }

        @Override public void onOpened(CameraDevice camera) {
            if (current != this) { camera.close(); return; }
            device = camera;
            try {
                device.createCaptureSession(Collections.singletonList(reader.getSurface()), new CameraCaptureSession.StateCallback() {
                    @Override public void onConfigured(CameraCaptureSession session) {
                        if (current != Session.this) { session.close(); return; }
                        capture = session;
                        try {
                            CaptureRequest.Builder builder = device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
                            builder.addTarget(reader.getSurface());
                            if (hardware) builder.set(CaptureRequest.STATISTICS_FACE_DETECT_MODE, CaptureRequest.STATISTICS_FACE_DETECT_MODE_SIMPLE);
                            capture.setRepeatingRequest(builder.build(), hardware ? metadata : null, handler);
                            output = "[\"searching\"]";
                        } catch (CameraAccessException | RuntimeException ex) { fail("failed"); }
                    }
                    @Override public void onConfigureFailed(CameraCaptureSession session) { fail("failed"); }
                }, handler);
            } catch (CameraAccessException | RuntimeException ex) { fail("failed"); }
        }

        private final CameraCaptureSession.CaptureCallback metadata = new CameraCaptureSession.CaptureCallback() {
            @Override public void onCaptureCompleted(CameraCaptureSession session, CaptureRequest request, TotalCaptureResult result) {
                if (current != Session.this) return;
                Face[] detected = result.get(CaptureResult.STATISTICS_FACES);
                if (detected == null) return;
                Rect best = null;
                for (Face f : detected) {
                    Rect b = f.getBounds();
                    if (f.getScore() >= 50 && (best == null || b.width() > best.width())) best = b;
                }
                if (best == null) return;
                Rect crop = result.get(CaptureResult.SCALER_CROP_REGION);
                if (crop == null || crop.isEmpty()) crop = active;
                float x = (best.exactCenterX() - crop.exactCenterX()) * 2 / crop.width();
                float y = (best.exactCenterY() - crop.exactCenterY()) * 2 / crop.height();
                float[] view = FrameMath.viewer(x, y, rotation());
                lastHardware = SystemClock.elapsedRealtime();
                publish(view[0], view[1], (float) Math.min(best.width(), best.height()) / Math.min(crop.width(), crop.height()));
            }
        };

        private int rotation() { return FrameMath.uprightRotation(sensorOrientation, display.getRotation()); }

        private void publish(float x, float y, float size) {
            if (size <= 0 || !Float.isFinite(x + y + size)) return;
            output = "[\"tracked\"," + x + "," + y + "," + size + "," + balance + "]";
            lastSeen = SystemClock.elapsedRealtime();
        }

        private void frame(ImageReader source) {
            if (current != this) return;
            try (Image image = source.acquireLatestImage()) {
                long now = SystemClock.elapsedRealtime();
                if (image == null || now - lastFrame < 90) return;
                lastFrame = now;
                Image.Plane luma = image.getPlanes()[0];
                ByteBuffer data = luma.getBuffer();
                int stride = luma.getRowStride(), step = luma.getPixelStride();
                int scale = Math.max(1, (Math.max(image.getWidth(), image.getHeight()) + 319) / 320);
                int w = image.getWidth() / scale & ~1, h = image.getHeight() / scale & ~1;
                int rotation = rotation();
                int width = rotation % 180 == 0 ? w : h, height = w * h / width;
                boolean software = now - lastHardware > 450;
                if (software && (bitmap == null || bitmap.getWidth() != width || bitmap.getHeight() != height)) {
                    if (bitmap != null) bitmap.recycle();
                    bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.RGB_565);
                    pixels = new int[width * height];
                    detector = new FaceDetector(width, height, faces.length);
                }
                long left = 0, right = 0;
                // Use luma only. No color conversion, frame history, preview, or file output.
                for (int y = 0; y < h; y++) {
                    int row = y * scale * stride;
                    for (int x = 0; x < w; x++) {
                        int value = data.get(row + x * scale * step) & 255;
                        int index = FrameMath.uprightIndex(x, y, w, h, rotation);
                        if (index % width < width / 2) right += value;
                        else left += value;
                        if (software) pixels[index] = 0xff000000 | value * 0x10101;
                    }
                }
                balance = (float) (right - left) / (right + left + 1);
                if (!software) return;
                bitmap.setPixels(pixels, 0, width, 0, 0, width, height);
                int count = detector.findFaces(bitmap, faces);
                FaceDetector.Face best = null;
                for (int i = 0; i < count; i++) {
                    if (faces[i].confidence() >= .4f && (best == null || faces[i].eyesDistance() > best.eyesDistance())) best = faces[i];
                }
                if (best != null) {
                    best.getMidPoint(eyes);
                    publish(1 - 2 * eyes.x / width, 1 - 2 * eyes.y / height,
                        2.3f * best.eyesDistance() / Math.min(width, height));
                }
            } catch (RuntimeException | LinkageError ex) { fail("failed"); }
        }

        private void fail(String state) {
            if (current == this) {
                error = "[\"" + state + "\"]";
                current = null;
            }
            close();
        }

        @Override public void onDisconnected(CameraDevice camera) { camera.close(); fail("failed"); }
        @Override public void onError(CameraDevice camera, int code) { camera.close(); fail("failed"); }

        void close() {
            if (capture != null) capture.close();
            if (device != null) device.close();
            if (reader != null) reader.close();
            if (bitmap != null) bitmap.recycle();
            bitmap = null;
            pixels = null;
            detector = null;
            capture = null;
            device = null;
            reader = null;
        }
    }
}
