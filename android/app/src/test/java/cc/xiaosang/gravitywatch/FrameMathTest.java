package cc.xiaosang.gravitywatch;

import org.junit.Test;
import static org.junit.Assert.*;

public class FrameMathTest {
    @Test public void rotatesMotionWithDisplay() {
        float[] g = {1, 2, -3};
        assertEquals("1.0,2.0,-3.0", FrameMath.axes(g, 0));
        assertEquals("-2.0,1.0,-3.0", FrameMath.axes(g, 1));
        assertEquals("-1.0,-2.0,-3.0", FrameMath.axes(g, 2));
        assertEquals("2.0,-1.0,-3.0", FrameMath.axes(g, 3));
    }

    @Test public void hardwareAndSoftwareDetectorsAgreeAfterMirroring() {
        int w = 6, h = 4;
        for (int turn = 0; turn < 4; turn++) {
            int rotation = FrameMath.uprightRotation(270, turn);
            assertEquals(new int[]{270, 0, 90, 180}[turn], rotation);
            int width = rotation % 180 == 0 ? w : h;
            int height = w * h / width;
            boolean[] visited = new boolean[w * h];
            for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
                int index = FrameMath.uprightIndex(x, y, w, h, rotation);
                assertFalse(visited[index]);
                visited[index] = true;
                float[] actual = FrameMath.viewer((2f * x + 1) / w - 1, (2f * y + 1) / h - 1, rotation);
                assertEquals(1 - (2f * (index % width) + 1) / width, actual[0], .0001);
                assertEquals(1 - (2f * (index / width) + 1) / height, actual[1], .0001);
            }
        }
    }
}
