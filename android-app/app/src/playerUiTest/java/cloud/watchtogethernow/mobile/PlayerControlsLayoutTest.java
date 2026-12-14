package cloud.watchtogethernow.mobile;

import android.app.Activity;
import android.graphics.Rect;
import android.os.SystemClock;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;

import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import java.lang.reflect.Proxy;

import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.Robolectric;
import org.robolectric.shadows.ShadowLooper;
import org.robolectric.annotation.Config;

import static org.junit.Assert.*;

/** Exercise actual View measurement, hit testing and visibility, not just the width budget. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk=35, qualifiers="w360dp-h787dp-xxhdpi")
public class PlayerControlsLayoutTest {
    private ComparePlayerView video;
    private PlayerControls controls;
    private boolean fullscreen;

    @Before public void setUp() {
        Activity app=Robolectric.buildActivity(Activity.class).setup().get();
        video=new ComparePlayerView(app);
        NativePlayerController engine=new NativePlayerController(app,video,message->{},(reason,position)->{});
        controls=new PlayerControls(video,engine,new PlayerControls.Actions() {
            public void fullscreen(boolean value) { fullscreen=value; }
            public void step(EpisodePickerController.Step step) {}
            public void episodes() {}
            public void send(String text) {}
        });
        video.installControls(controls);
        // This order matters: the room can send episode privileges before layout.
        controls.setEpisodes(true,true,true);
        controls.bind((Player)Proxy.newProxyInstance(Player.class.getClassLoader(),new Class[]{Player.class},
            (proxy,method,args)->switch(method.getName()) {
                case "getPlaybackState" -> Player.STATE_READY;
                case "getPlayWhenReady" -> true;
                case "getPlaybackParameters" -> PlaybackParameters.DEFAULT;
                case "getDuration" -> 1421000L;
                case "getCurrentPosition", "getBufferedPosition" -> 696000L;
                case "addListener", "removeListener" -> null;
                default -> throw new AssertionError(method.getName());
            }));
        app.setContentView(video);
    }
    private void layout(int width,int height) {
        video.measure(View.MeasureSpec.makeMeasureSpec(width,View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(height,View.MeasureSpec.EXACTLY));
        video.layout(0,0,width,height);
    }
    private View find(View parent,String label) {
        if(label.contentEquals(String.valueOf(parent.getContentDescription()))
            || parent instanceof TextView text && label.contentEquals(text.getText()))return parent;
        if(parent instanceof ViewGroup group)for(int i=0;i<group.getChildCount();i++){
            View match=find(group.getChildAt(i),label);
            if(match!=null)return match;
        }
        return null;
    }
    private Rect bounds(String name) {
        View button=find(controls,name);
        assertNotNull(name,button);
        assertTrue(name+" hidden",button.isShown());
        Rect r=new Rect(0,0,button.getWidth(),button.getHeight());
        video.offsetDescendantRectToMyCoords(button,r);
        assertTrue(name+" empty or clipped: "+r,!r.isEmpty() && r.left>=0 && r.right<=video.getWidth()
            && r.top>=0 && r.bottom<=video.getHeight());
        return r;
    }
    private void tap(int x,int y) {
        long t=SystemClock.uptimeMillis();
        for(int a:new int[]{MotionEvent.ACTION_DOWN,MotionEvent.ACTION_UP}) {
            MotionEvent e=MotionEvent.obtain(t,t,a,x,y,0);
            assertTrue(video.dispatchTouchEvent(e));
            e.recycle();
        }
        ShadowLooper.idleMainLooper();
    }

    @Test public void portraitFirstFrameAndTapAfterHiding() {
        layout(1080,1038);
        for(String label:new String[]{"全屏","暂停","上一集","下一集","弹","倍速","选集"})bounds(label);
        controls.hide();
        layout(1080,1038);
        tap(540,500);
        layout(1080,1038);
        Rect expand=bounds("全屏");
        tap(expand.centerX(),expand.centerY());
        assertTrue(fullscreen);
    }

    @Test public void rotateResizeAndRestoreWithoutLosingActions() {
        layout(1080,1038);
        controls.setFullscreenButtonState(true);
        controls.setPadding(96,0,0,32);
        layout(2362,1080);
        for(String label:new String[]{"退出全屏","清晰度","暂停","弹","倍速","选集","锁屏"})bounds(label);
        assertFalse(find(controls,"全屏").isShown());
        controls.setPadding(0,0,0,0);
        controls.setFullscreenButtonState(false);
        layout(960,930);
        for(String label:new String[]{"全屏","暂停","下一集","弹","倍速","选集"})bounds(label);
        controls.setEpisodes(false,false,true);
        layout(1080,1038);
        assertFalse(find(controls,"选集").isShown());
        assertFalse(find(controls,"下一集").isShown());
        bounds("全屏");
    }
}
