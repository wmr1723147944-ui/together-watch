package cloud.watchtogethernow.mobile;

import android.app.Activity;
import android.app.Dialog;
import android.graphics.Insets;
import android.graphics.Rect;
import android.os.SystemClock;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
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
import org.robolectric.shadows.ShadowDialog;
import org.robolectric.annotation.Config;

import static org.junit.Assert.*;

/** Exercise actual View measurement, hit testing and visibility, not just the width budget. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk=35, qualifiers="w360dp-h787dp-xxhdpi")
public class PlayerControlsLayoutTest {
    private ComparePlayerView video;
    private PlayerControls controls;
    private NativePlayerController engine;
    private boolean fullscreen;

    @Before public void setUp() {
        Activity app=Robolectric.buildActivity(Activity.class).setup().get();
        video=new ComparePlayerView(app);
        engine=new NativePlayerController(app,video,message->{},(reason,position)->{});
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
            || "播放进度".equals(label) && parent instanceof androidx.media3.ui.DefaultTimeBar
            || parent instanceof TextView text && (label.contentEquals(text.getText())
                || ("✓   "+label).contentEquals(text.getText())))return parent;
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

    @Test public void automaticStartKeepsManualOriginalAccessibleInPortrait() {
        View gate=View.inflate(video.getContext(),R.layout.playback_gate,null);
        gate.setVisibility(View.VISIBLE);
        TextView message=gate.findViewById(R.id.gateMessage);
        message.setText("正在尝试网页播放，识别到本集后会自动接回…");
        View retry=gate.findViewById(R.id.gateRetry);
        retry.setVisibility(View.VISIBLE);
        gate.measure(View.MeasureSpec.makeMeasureSpec(1080,View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(993,View.MeasureSpec.EXACTLY));
        gate.layout(0,0,1080,993);
        Rect hit=new Rect();retry.getDrawingRect(hit);
        ((ViewGroup)gate).offsetDescendantRectToMyCoords(retry,hit);
        assertTrue(hit.toString(),hit.top>=0 && hit.bottom<=993 && hit.left>=0 && hit.right<=1080);
        assertTrue(hit.toString(),hit.height()>=144 && hit.width()>0);
        View original=gate.findViewById(R.id.gateOriginal);
        Rect other=new Rect();original.getDrawingRect(other);
        ((ViewGroup)gate).offsetDescendantRectToMyCoords(original,other);
        assertTrue(other.toString(),other.top>=hit.bottom && other.bottom<=993);
    }

    @Test public void fullscreenBufferHintSurvivesControlTimeout() {
        controls.setFullscreenButtonState(true);
        video.loading("缓冲中  ·  3 秒\n已缓冲 1.5 秒");
        controls.hide();
        layout(2362,1080);
        View hint=find(video,"缓冲中  ·  3 秒\n已缓冲 1.5 秒");
        assertNotNull(hint);
        assertTrue(hint.isShown());
        assertTrue(hint.getWidth()>0 && hint.getHeight()>0);
        video.loading("");
        assertFalse(hint.isShown());
        controls.show();
        layout(2362,1080);
        bounds("退出全屏");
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

    @Test public void fullscreenTapWakesEntireRowAfterRepeatedTimeouts() {
        controls.setFullscreenButtonState(true);
        landscapeInsets(120,0);
        for(int i=0;i<2;i++){
            controls.hide();
            layout(2362,1080);
            assertFalse(controls.isShowing());
            tap(1180,540);
            layout(2362,1080);
            assertTrue(controls.isShowing());
            for(String label:new String[]{"退出全屏","播放进度","画质增强","暂停","弹","倍速","选集","锁屏"})bounds(label);
        }
    }

    private void selectSpeed(String rate) {
        Rect speed=bounds("倍速");
        tap(speed.centerX(),speed.centerY());
        Dialog sheet=ShadowDialog.getLatestDialog();
        assertTrue(sheet.isShowing());
        assertTrue(find(sheet.getWindow().getDecorView(),rate).performClick());
        assertFalse(sheet.isShowing());
    }

    @Test public void oldPollCannotUndoSpeedButLaterRoomChangeStillWorks() throws Exception {
        PlaybackParameters[] rate={PlaybackParameters.DEFAULT};
        boolean[] playing={true};
        Class<?> api=androidx.media3.exoplayer.ExoPlayer.class;
        Player target=(Player)Proxy.newProxyInstance(api.getClassLoader(),new Class[]{api},
            (proxy,method,args)->switch(method.getName()) {
                case "getPlaybackParameters" -> rate[0];
                case "setPlaybackParameters" -> {rate[0]=(PlaybackParameters)args[0];yield null;}
                case "getPlaybackState" -> Player.STATE_READY;
                case "getPlayWhenReady" -> playing[0];
                case "setPlayWhenReady" -> {playing[0]=(boolean)args[0];yield null;}
                case "getCurrentPosition", "getBufferedPosition" -> 5000L;
                case "getDuration" -> 600000L;
                case "getVideoSize" -> androidx.media3.common.VideoSize.UNKNOWN;
                case "getPlayerError","addListener","removeListener" -> null;
                case "isCommandAvailable","isCurrentMediaItemSeekable" -> true;
                case "isCurrentMediaItemLive" -> false;
                default -> throw new AssertionError(method.getName());
            });
        var field=NativePlayerController.class.getDeclaredField("player");
        field.setAccessible(true);field.set(engine,target);
        controls.bind(target);
        layout(1080,1038);
        selectSpeed("1.75×");
        var command=new org.json.JSONObject().put("session",engine.gestureSession()).put("id",1)
            .put("type","state").put("time",5).put("speed",1).put("playing",false);
        engine.apply(command);
        assertFalse(playing[0]);
        assertEquals(1.75f,rate[0].speed,0);
        assertEquals(1.75,engine.sample().getJSONArray("events").getJSONObject(0).getDouble("speed"),0);
        engine.apply(command.put("id",2).put("speed",1.25));
        assertEquals(1.25f,rate[0].speed,0);
        assertEquals(1f,rate[0].pitch,0);
    }

    @Test public void verifiedWebVideoUsesSameSpeedMenuAndControlsOnRotation() throws Exception {
        controls.bind(null);
        java.util.List<String> sent=new java.util.ArrayList<>();
        controls.bindSurface(new SurfacePlayback((action,value)->sent.add(action+":"+value)));
        controls.surfaceSample(new org.json.JSONObject().put("active",true).put("playing",true)
            .put("duration",1300).put("session","web-2-1").put("speed",1));
        layout(1080,1038);
        bounds("全屏");bounds("暂停");bounds("选集");
        selectSpeed("1.5×");
        assertEquals(java.util.Arrays.asList("attach:0.0","speed:1.5"),sent);
        controls.setFullscreenButtonState(true);
        layout(2362,1080);
        bounds("退出全屏");bounds("1.5×");bounds("播放进度");bounds("画质增强");
        controls.setFullscreenButtonState(false);
        layout(1080,1038);
        bounds("1.5×");bounds("全屏");
    }

    @Test public void pitchIsRepairedAndUnchangedSpeedIsNotReapplied() {
        PlaybackParameters[] current={new PlaybackParameters(1.25f,.9f)};
        int[] writes={0};
        Player target=(Player)Proxy.newProxyInstance(Player.class.getClassLoader(),new Class[]{Player.class},
            (proxy,method,args)->switch(method.getName()){
                case "getPlaybackParameters" -> current[0];
                case "setPlaybackParameters" -> {current[0]=(PlaybackParameters)args[0];writes[0]++;yield null;}
                default -> throw new AssertionError(method.getName());
            });
        for(float rate:new float[]{1.25f,1.25f,2f,1.25f,1.25f}){
            NativePlayerController.applyTempo(target,rate);
            assertEquals(rate,current[0].speed,0);
            assertEquals(1f,current[0].pitch,0);
        }
        assertEquals(3,writes[0]);
    }

    @Test public void rotateResizeAndRestoreWithoutLosingActions() {
        layout(1080,1038);
        controls.setFullscreenButtonState(true);
        landscapeInsets(120,0);
        layout(2362,1080);
        for(String label:new String[]{"退出全屏","画质增强","暂停","弹","倍速","选集","锁屏"})bounds(label);
        assertFalse(find(controls,"全屏").isShown());
        controls.setFullscreenButtonState(false);
        layout(960,930);
        for(String label:new String[]{"全屏","暂停","下一集","弹","倍速","选集"})bounds(label);
        controls.setEpisodes(false,false,true);
        layout(1080,1038);
        assertFalse(find(controls,"选集").isShown());
        assertFalse(find(controls,"下一集").isShown());
        bounds("全屏");
    }

    private void landscapeInsets(int left,int right) {
        controls.dispatchApplyWindowInsets(new WindowInsets.Builder()
            .setInsets(WindowInsets.Type.displayCutout(),Insets.of(left,0,right,0))
            .setInsets(WindowInsets.Type.mandatorySystemGestures(),Insets.of(0,120,0,32))
            .build());
    }

    @Test public void exitWithoutAnotherInsetEventRestoresPortraitGeometry() {
        layout(1080,1038);
        Rect previous=bounds("上一集"), gear=bounds("播放设置"), progress=bounds("播放进度");
        controls.setFullscreenButtonState(true);
        landscapeInsets(120,0);
        layout(2362,1080);
        // The portrait parent can consume insets. Do not reset padding in the test.
        controls.setFullscreenButtonState(false);
        layout(1080,1038);
        assertEquals(previous,bounds("上一集"));
        assertEquals(gear,bounds("播放设置"));
        assertEquals(progress,bounds("播放进度"));
    }

    @Test public void landscapeChromeStaysCenteredForEitherCutoutAndOpensEnhancement() {
        controls.setFullscreenButtonState(true);
        for(int left:new int[]{120,0}) {
            landscapeInsets(left,120-left);
            layout(2362,1080);
            assertEquals(1181,bounds("播放进度").centerX(),1);
            assertEquals(1181,bounds("发条弹幕").centerX(),1);
            assertEquals(540,bounds("锁屏").centerY(),1);
            assertTrue(bounds("退出全屏").left>=120);
            assertTrue(bounds("播放设置").right<=2362-120);
            assertTrue(bounds("播放设置").top<120);
            assertTrue(bounds("发条弹幕").right<=bounds("弹").left);
            assertTrue(bounds("选集").bottom<=1080-32);
        }
        Rect enhance=bounds("画质增强");
        tap(enhance.centerX(),enhance.centerY());
        Dialog sheet=ShadowDialog.getLatestDialog();
        assertNotNull(sheet);
        assertTrue(sheet.isShowing());
        for(String label:AnimeEnhancement.LABELS)
            assertNotNull(label,find(sheet.getWindow().getDecorView(),label));
        sheet.dismiss();
    }
}
