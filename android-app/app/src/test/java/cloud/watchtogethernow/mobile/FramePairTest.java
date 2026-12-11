package cloud.watchtogethernow.mobile;

import static org.junit.Assert.*;
import org.junit.Test;

public class FramePairTest {
    @Test public void packsOnShortAxisAndRespectsDeviceBudget(){
        assertEquals(FramePair.VERTICAL,FramePair.axis(1920,1080,4096,18));
        assertEquals(FramePair.HORIZONTAL,FramePair.axis(1080,1920,4096,18));
        assertEquals(FramePair.NONE,FramePair.axis(1080,1080,2160,18));
        assertEquals(FramePair.NONE,FramePair.axis(1920,1080,4096,25));
    }
    @Test public void heldCropMapsOriginalEdgesToViewportEvenForOddSizes(){
        for(int display:new int[]{360,543,720,1081,1920}){
            int surface=FramePair.surfaceSpan(display);
            float scale=FramePair.originalScale(display,surface), offset=FramePair.originalOffset(display);
            assertEquals(0,scale*(surface*2f/3)+offset,.001f);
            assertEquals(display,scale*surface+offset,.001f);
            assertTrue(Math.abs(surface*2f/3-display)<1);
        }
    }
}
