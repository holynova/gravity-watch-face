package cc.xiaosang.gravitywatch;

final class FrameMath {
    static String axes(float[] v, int quarterTurns) {
        float x = v[0], y = v[1];
        switch (quarterTurns) {
            case 1: return -y + "," + x + "," + v[2];
            case 2: return -x + "," + -y + "," + v[2];
            case 3: return y + "," + -x + "," + v[2];
            default: return x + "," + y + "," + v[2];
        }
    }

    // Raw front camera -> clockwise rotation to upright. Mirror only the final horizontal coordinate.
    static int uprightRotation(int sensorDegrees, int displayQuarterTurns) {
        return (sensorDegrees + 90 * displayQuarterTurns) % 360;
    }

    static float[] viewer(float x, float y, int rotation) {
        switch (rotation) {
            case 90: return new float[]{y, -x};
            case 180: return new float[]{x, y};
            case 270: return new float[]{-y, x};
            default: return new float[]{-x, -y};
        }
    }

    static int uprightIndex(int x, int y, int w, int h, int rotation) {
        switch (rotation) {
            case 90: return x * h + h - 1 - y;
            case 180: return w * h - 1 - y * w - x;
            case 270: return (w - 1 - x) * h + y;
            default: return y * w + x;
        }
    }
}
