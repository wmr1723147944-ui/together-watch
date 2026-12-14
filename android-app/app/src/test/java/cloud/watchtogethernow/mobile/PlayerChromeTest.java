package cloud.watchtogethernow.mobile;

import org.junit.Test;
import static org.junit.Assert.*;

public class PlayerChromeTest {
    @Test public void bottomRowFitsPhonesAndSplitScreen() {
        for(int width=180;width<=1024;width++)
            for(boolean full:new boolean[]{true,false})
                for(boolean owner:new boolean[]{true,false}) {
                    PlayerChrome ui=new PlayerChrome(width,full,owner,owner);
                    int cells=2+(full?0:1)+(owner?1:0)+(ui.speed?1:0)+(ui.next?1:0)+(ui.previous?1:0);
                    int used=16+cells*ui.buttonWidth+(ui.composer?132:0)+(ui.quality?72:0);
                    assertTrue(used<=width);
                    if(width>=208)assertEquals(48,ui.buttonWidth);
                    if(!owner)assertFalse(ui.previous || ui.next);
                    if(!full)assertFalse(ui.quality || ui.composer);
                }
    }
    @Test public void prioritizeNextAndKeepFullSizeControls() {
        PlayerChrome narrow=new PlayerChrome(320,false,true,true);
        assertTrue(narrow.next && narrow.speed);
        assertFalse(narrow.previous);
        PlayerChrome phone=new PlayerChrome(360,false,true,true);
        assertTrue(phone.previous && phone.next);
        PlayerChrome wide=new PlayerChrome(640,true,true,true);
        assertTrue(wide.quality && wide.composer && wide.previous && wide.next);
        assertFalse(new PlayerChrome(360,true,false,true).next);
    }
    @Test public void clockAndRateAreCompactAndLocaleIndependent() {
        assertEquals("00:00",PlayerChrome.clock(Long.MIN_VALUE));
        assertEquals("09:58",PlayerChrome.clock(598999));
        assertEquals("1:00:01",PlayerChrome.clock(3601000));
        assertEquals("2×",PlayerChrome.rate(2));
        assertEquals("1.25×",PlayerChrome.rate(1.25f));
    }
    @Test public void headerUsesEpisodeMetadataNotAnAddressOrOpaqueId() {
        assertEquals("星空 · 第5集",PlayerChrome.title(" 星空 ","第5集"));
        assertEquals("星空 第5集",PlayerChrome.title("星空 第5集","第5集"));
        assertEquals("同看放映厅",PlayerChrome.title("https://example.org/path","av_abcdefghijklmnopqrstuvwxyz"));
    }
}
