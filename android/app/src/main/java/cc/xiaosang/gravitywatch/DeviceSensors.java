package cc.xiaosang.gravitywatch;

import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.view.Display;

/** Device coordinates to screen coordinates. Values use m/s², positive toward right/top/user. */
final class DeviceSensors implements SensorEventListener {
    private final SensorManager manager;
    private final Display display;
    private final float[] down = new float[3], drift = new float[3];
    private long lastTime;
    private boolean hasGravity;
    private float lux = -1;
    private volatile String sample = "null";

    DeviceSensors(SensorManager manager, Display display) {
        this.manager = manager;
        this.display = display;
    }

    void start() {
        lastTime = 0;
        hasGravity = false;
        lux = -1;
        for (int type : new int[]{Sensor.TYPE_ACCELEROMETER, Sensor.TYPE_GRAVITY, Sensor.TYPE_LIGHT}) {
            Sensor sensor = manager.getDefaultSensor(type);
            if (sensor != null) manager.registerListener(this, sensor, type == Sensor.TYPE_LIGHT ? 200000 : 10000);
        }
    }

    void stop() {
        manager.unregisterListener(this);
        sample = "null";
    }

    String read() { return sample; }

    @Override public void onSensorChanged(SensorEvent e) {
        int type = e.sensor.getType();
        if (type == Sensor.TYPE_LIGHT) {
            if (Float.isFinite(e.values[0])) lux = Math.max(0, e.values[0]);
            return;
        }
        for (int i = 0; i < 3; i++) if (!Float.isFinite(e.values[i])) return;
        if (type == Sensor.TYPE_GRAVITY) {
            hasGravity = true;
            for (int i = 0; i < 3; i++) down[i] = -e.values[i];
            return;
        }
        float dt = Math.max(0.001f, Math.min(0.1f, (e.timestamp - lastTime) * 1e-9f));
        float slow = lastTime == 0 ? 1 : 1 - (float) Math.exp(-dt / .18);
        float fast = 1 - (float) Math.exp(-dt / .022);
        for (int i = 0; i < 3; i++) {
            // Android's specific force is opposite to apparent gravity. Remove the
            // steady part only once, including when gravity is estimated in software.
            float g = -e.values[i];
            if (!hasGravity) down[i] += (g - down[i]) * slow;
            if (lastTime == 0) drift[i] = 0;
            drift[i] += (g - down[i] - drift[i]) * fast;
        }
        lastTime = e.timestamp;
        int r = display.getRotation();
        sample = "[" + FrameMath.axes(down, r) + "," + FrameMath.axes(drift, r) + "," + lux + "]";
    }

    @Override public void onAccuracyChanged(Sensor sensor, int accuracy) {}
}
