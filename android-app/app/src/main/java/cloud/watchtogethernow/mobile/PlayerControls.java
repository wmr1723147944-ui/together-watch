package cloud.watchtogethernow.mobile;

import android.content.res.ColorStateList;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.accessibility.AccessibilityManager;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.media3.common.Player;
import androidx.media3.ui.DefaultTimeBar;
import androidx.media3.ui.TimeBar;

import androidx.core.view.WindowInsetsCompat;

/** One control surface travels with the same PlayerView through orientation changes. */
@androidx.annotation.OptIn(markerClass=androidx.media3.common.util.UnstableApi.class)
@android.annotation.SuppressLint("ViewConstructor") // Installed programmatically with this room's player.
final class PlayerControls extends FrameLayout {
    interface Actions {
        void fullscreen(boolean fullscreen);
        void step(EpisodePickerController.Step step);
        void episodes();
        void send(String text);
        default void webEnhancement() {}
        default void refreshOverlay() {}
    }
    static final int ACCENT=0xffdfbdff;
    private final ComparePlayerView video;
    private final NativePlayerController engine;
    private final PlayerPanel panel;
    private final LinearLayout top, bottom;
    private final TextView title, elapsed, duration, speed, pick, danmaku, enhancement, composer;
    private final ImageButton back, play, previous, next, expand, lock;
    private final DefaultTimeBar timeline;
    private final Runnable timeout=this::hide;
    private final Runnable tick=this::render;
    private final Player.Listener listener=new Player.Listener() {
        @Override public void onEvents(Player source,Player.Events events) { render(); }
    };
    private Player player;
    private SurfacePlayback surface;
    private boolean fullscreen, locked, showing, canStep, canPick, touching;
    private int scrubSession=-1;
    private PlayerChrome layout;

    PlayerControls(ComparePlayerView video,NativePlayerController engine,Actions actions) {
        super(video.getContext());
        this.video=video;
        this.engine=engine;
        panel=new PlayerPanel(video,engine,actions,this);
        setContentDescription("显示或隐藏播放控制栏");
        setOnClickListener(v->{if(showing)hide();else show();});

        top=row();
        top.setPadding(dp(8),0,dp(8),0);
        top.setBackground(fade(true));
        back=icon(top, R.drawable.player_back,"退出全屏",()->actions.fullscreen(false));
        title=label(16);
        title.setGravity(Gravity.CENTER_VERTICAL);
        title.setEllipsize(TextUtils.TruncateAt.END);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        top.addView(title,new LinearLayout.LayoutParams(0,-1,1));
        icon(top,R.drawable.player_settings,"播放设置",()->panel.settings(layout));
        addView(top,new LayoutParams(-1,dp(56),Gravity.TOP));

        bottom=new LinearLayout(getContext());
        bottom.setOrientation(LinearLayout.VERTICAL);
        bottom.setBackground(fade(false));
        bottom.setPadding(dp(8),dp(12),dp(8),dp(2));
        LinearLayout seek=row();
        elapsed=label(12);duration=label(12);
        elapsed.setPadding(dp(6),0,0,0);
        duration.setPadding(0,0,dp(6),0);
        seek.addView(elapsed);
        timeline=new DefaultTimeBar(getContext());
        timeline.setContentDescription("播放进度");
        timeline.setPlayedColor(ACCENT);
        timeline.setScrubberColor(ACCENT);
        timeline.setBufferedColor(0xaaffffff);
        timeline.setUnplayedColor(0x55ffffff);
        seek.addView(timeline,new LinearLayout.LayoutParams(0,-1,1));
        seek.addView(duration);
        bottom.addView(seek,new LinearLayout.LayoutParams(-1,dp(36)));
        timeline.addListener(new TimeBar.OnScrubListener() {
            @Override public void onScrubStart(TimeBar bar,long position) {
                scrubSession=surface==null?engine.gestureSession():surface.session();
                removeCallbacks(timeout);
                elapsed.setTextColor(ACCENT);
                onScrubMove(bar,position);
            }
            @Override public void onScrubMove(TimeBar bar,long position) {
                elapsed.setText(PlayerChrome.clock(position));
            }
            @Override public void onScrubStop(TimeBar bar,long position,boolean canceled) {
                int session=scrubSession;
                scrubSession=-1;
                elapsed.setTextColor(0xffffffff);
                if(!canceled && session>=0 && showing && !locked) {
                    if(surface!=null)surface.seek(session,position);
                    else engine.gestureSeek(session,position/1000.0);
                }
                render();
                scheduleHide();
            }
        });

        LinearLayout buttons=row();
        previous=icon(buttons,R.drawable.player_previous,"上一集",()->actions.step(EpisodePickerController.Step.PREVIOUS));
        play=icon(buttons,R.drawable.player_play,"播放",()->{
            if(surface!=null)surface.toggle();
            else engine.gestureToggle(engine.gestureSession());
        });
        next=icon(buttons,R.drawable.player_next,"下一集",()->actions.step(EpisodePickerController.Step.NEXT));
        buttons.addView(new View(getContext()),new LinearLayout.LayoutParams(0,1,1));
        composer=action(null,"发条弹幕",panel::compose);
        composer.setTextSize(13);
        composer.setBackground(ripple(0x38ffffff));
        danmaku=action(buttons,"弹",()->{
            engine.setDanmakuEnabled(!engine.danmakuEnabled());
            actions.refreshOverlay();
            updateDanmaku();
            danmakuFeedback();
        });
        danmaku.setTextSize(16);
        danmaku.setOnLongClickListener(v->{panel.compose();return true;});
        updateDanmaku();
        enhancement=action(buttons,"画质增强",panel::enhancement);
        enhancement.setLayoutParams(new LinearLayout.LayoutParams(dp(PlayerChrome.ENHANCEMENT_DP),-1));
        speed=action(buttons,"倍速",panel::speed);
        pick=action(buttons,"选集",actions::episodes);
        pick.setContentDescription("选集与换源");
        expand=icon(buttons,R.drawable.player_expand,"全屏",()->actions.fullscreen(true));
        FrameLayout actionsRow=new FrameLayout(getContext());
        actionsRow.addView(buttons,new LayoutParams(-1,-1));
        actionsRow.addView(composer,new LayoutParams(dp(PlayerChrome.COMPOSER_DP),dp(32),Gravity.CENTER));
        bottom.addView(actionsRow,new LinearLayout.LayoutParams(-1,dp(48)));
        addView(bottom,new LayoutParams(-1,-2,Gravity.BOTTOM));

        lock=icon(null,R.drawable.player_unlock,"锁屏",()->{
            locked=!locked;
            show();
            announceForAccessibility(locked?"已锁屏，轻点画面可解锁":"已解锁");
        });
        lock.setBackground(ripple(0x66000000));
        LayoutParams edge=new LayoutParams(dp(48),dp(48),Gravity.START|Gravity.CENTER_VERTICAL);
        edge.setMarginStart(dp(8));
        addView(lock,edge);
        setOnApplyWindowInsetsListener((v,insets)->{
            if(fullscreen) {
                WindowInsetsCompat window=WindowInsetsCompat.toWindowInsetsCompat(insets,v);
                var cutout=window.getInsets(WindowInsetsCompat.Type.displayCutout());
                var gestures=window.getInsets(WindowInsetsCompat.Type.mandatorySystemGestures());
                // A top-edge system gesture is not a visible status bar in immersive mode.
                int side=Math.max(Math.max(cutout.left,cutout.right),Math.max(gestures.left,gestures.right));
                insetControls(side,cutout.top,Math.max(cutout.bottom,gestures.bottom));
            }
            return insets;
        });
        hide();
    }

    private void insetControls(int side,int above,int below) {
        // Keep the gradient edge-to-edge; only the interactive content needs safe margins.
        int horizontal=dp(8)+side;
        top.setPadding(horizontal,above,horizontal,0);
        LayoutParams header=(LayoutParams)top.getLayoutParams();
        if(header.height!=dp(56)+above) {
            header.height=dp(56)+above;
            top.setLayoutParams(header);
        }
        bottom.setPadding(horizontal,dp(12),horizontal,dp(2)+below);
        LayoutParams edge=(LayoutParams)lock.getLayoutParams();
        if(edge.getMarginStart()!=horizontal) {
            edge.setMarginStart(horizontal);
            lock.setLayoutParams(edge);
        }
        video.setCompareMargin(horizontal);
    }

    void bind(Player current) {
        if(player!=null)player.removeListener(listener);
        hide();
        panel.dismiss();
        locked=false;
        player=current;
        if(current!=null) {
            current.addListener(listener);
            show();
        }
    }
    void setTitle(String text){ title.setText(text); }
    void bindSurface(SurfacePlayback playback) {
        hide();
        locked=false;
        panel.dismiss();
        surface=playback;
    }
    SurfacePlayback surface(){ return surface; }
    void surfaceSample(org.json.JSONObject sample) {
        if(surface==null)return;
        if(surface.update(sample)) {
            panel.dismiss();
            scrubSession=-1;
            setVisibility(VISIBLE);
            show();
        } else render();
    }
    void setFullscreenButtonState(boolean value) {
        fullscreen=value;
        locked=false;
        // Portrait's parent consumes system insets. Never wait for another
        // callback to remove the previous window's cutout from the controls.
        insetControls(0,0,0);
        requestApplyInsets();
        panel.setFullscreen(value);
        requestLayout();
        show();
    }
    boolean isLocked(){ return locked; }
    boolean isShowing(){ return showing && isShown(); }

    void setEpisodes(boolean step,boolean choose,boolean enabled) {
        canStep=step;
        canPick=choose;
        pick.setText(choose && !step?"换源":"选集");
        pick.setContentDescription(choose && !step?"只更换我的来源":"选集与换源");
        for(View v:new View[]{next,previous,pick}){
            v.setEnabled(enabled);
            v.setAlpha(enabled?1f:.4f);
        }
        requestLayout();
    }

    @Override protected void onMeasure(int widthSpec,int heightSpec) {
        // This is a match-parent overlay. Room callbacks often run before the
        // first layout, when getWidth() is still zero. Use the incoming size
        // before measuring children, including after reparenting for fullscreen.
        int side=bottom.getPaddingLeft()-dp(8);
        int pixels=MeasureSpec.getSize(widthSpec)-2*side;
        if(pixels>dp(16))arrange((int)(pixels/getResources().getDisplayMetrics().density));
        super.onMeasure(widthSpec,heightSpec);
    }
    private void arrange(int width) {
        layout=new PlayerChrome(width,fullscreen,canStep,canPick);
        int buttonWidth=dp(layout.buttonWidth);
        for(View v:new View[]{previous,play,next,danmaku,pick,speed,expand}) {
            android.view.ViewGroup.LayoutParams params=v.getLayoutParams();
            if(params.width!=buttonWidth) {
                params.width=buttonWidth;
                v.setLayoutParams(params);
            }
        }
        back.setVisibility(fullscreen?VISIBLE:GONE);
        title.setVisibility(fullscreen?VISIBLE:INVISIBLE);
        previous.setVisibility(layout.previous?VISIBLE:GONE);
        next.setVisibility(layout.next?VISIBLE:GONE);
        pick.setVisibility(canPick?VISIBLE:GONE);
        speed.setVisibility(layout.speed?VISIBLE:GONE);
        expand.setVisibility(fullscreen?GONE:VISIBLE);
        enhancement.setVisibility(layout.enhancement?VISIBLE:GONE);
        composer.setVisibility(layout.composer?VISIBLE:GONE);
    }
    private void render() {
        removeCallbacks(tick);
        if(!showing || locked || (player==null && surface==null))return;
        boolean ended=surface==null && player.getPlaybackState()==Player.STATE_ENDED;
        boolean playing=surface!=null?surface.playing:player.getPlayWhenReady() && !ended;
        play.setImageResource(playing?R.drawable.player_pause:R.drawable.player_play);
        play.setContentDescription(playing?"暂停":ended?"重播":"播放");
        float speedValue=surface!=null?surface.speed:player.getPlaybackParameters().speed;
        speed.setText(speedValue==1?"倍速":PlayerChrome.rate(speedValue));
        speed.setContentDescription("播放倍速，当前 "+PlayerChrome.rate(speedValue));
        long length=surface!=null?surface.duration:player.getDuration();
        long position=surface!=null?surface.position:player.getCurrentPosition();
        if(scrubSession<0) {
            elapsed.setText(PlayerChrome.clock(position));
            duration.setText(length>0?PlayerChrome.clock(length):"--:--");
            timeline.setDuration(length);
            timeline.setPosition(position);
            timeline.setBufferedPosition(surface!=null?position:player.getBufferedPosition());
            timeline.setEnabled(surface!=null?length>0:engine.gestureSeekable());
        }
        if(surface==null && isShown() && getWindowVisibility()==VISIBLE)postDelayed(tick,400);
    }

    void show() {
        if(player==null && surface==null)return;
        showing=true;
        top.setVisibility(locked?GONE:VISIBLE);
        bottom.setVisibility(locked?GONE:VISIBLE);
        lock.setVisibility(fullscreen?VISIBLE:GONE);
        lock.setImageResource(locked?R.drawable.player_lock:R.drawable.player_unlock);
        lock.setContentDescription(locked?"解锁":"锁屏");
        video.controlsVisible(!locked);
        render();
        scheduleHide();
    }
    void hide() {
        showing=false;
        removeCallbacks(timeout);
        removeCallbacks(tick);
        scrubSession=-1;
        timeline.setEnabled(false);
        top.setVisibility(GONE);
        bottom.setVisibility(GONE);
        lock.setVisibility(GONE);
        video.controlsVisible(false);
    }
    private void scheduleHide() {
        removeCallbacks(timeout);
        AccessibilityManager manager=getContext().getSystemService(AccessibilityManager.class);
        if(showing && !touching && scrubSession<0 && (manager==null || !manager.isTouchExplorationEnabled()))
            postDelayed(timeout,2800);
    }
    @Override public boolean dispatchTouchEvent(MotionEvent event) {
        int action=event.getActionMasked();
        if(action==MotionEvent.ACTION_DOWN) {
            touching=true;
            removeCallbacks(timeout);
        }
        boolean handled=super.dispatchTouchEvent(event);
        if(action==MotionEvent.ACTION_UP || action==MotionEvent.ACTION_CANCEL) {
            touching=false;
            scheduleHide();
        }
        return handled;
    }
    @Override protected void onDetachedFromWindow() {
        touching=false;
        hide();
        panel.dismiss();
        super.onDetachedFromWindow();
    }
    @Override public void onVisibilityAggregated(boolean visible) {
        super.onVisibilityAggregated(visible);
        if(!visible)removeCallbacks(tick);
        else render();
    }

    private void updateDanmaku() {
        boolean on=engine.danmakuEnabled();
        danmaku.setTextColor(on?ACCENT:0xffdddddd);
        danmaku.setPaintFlags(on?danmaku.getPaintFlags() & ~android.graphics.Paint.STRIKE_THRU_TEXT_FLAG
            :danmaku.getPaintFlags() | android.graphics.Paint.STRIKE_THRU_TEXT_FLAG);
        danmaku.setContentDescription((on?"关闭":"显示")+"本机弹幕，长按发送弹幕");
    }
    private void danmakuFeedback(){
        danmaku.announceForAccessibility(engine.danmakuEnabled()?"已显示弹幕":"已隐藏弹幕");
    }
    private int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
    private LinearLayout row() {
        LinearLayout row=new LinearLayout(getContext());
        row.setGravity(Gravity.CENTER_VERTICAL);
        return row;
    }
    private TextView label(int size) {
        TextView text=new TextView(getContext());
        // A horizontally scrolling single-line TextView can keep a stale
        // scroll offset when the hidden row is measured again after a turn.
        text.setMaxLines(1);
        text.setEllipsize(TextUtils.TruncateAt.END);
        text.setTextSize(size);
        text.setTextColor(0xffffffff);
        text.setGravity(Gravity.CENTER);
        text.setShadowLayer(dp(3),0,1,0x99000000);
        return text;
    }
    private TextView action(LinearLayout row,String name,Runnable click) {
        TextView text=label(14);
        text.setText(name);
        text.setAutoSizeTextTypeUniformWithConfiguration(10,14,1,android.util.TypedValue.COMPLEX_UNIT_SP);
        setup(row,text,click);
        return text;
    }
    private ImageButton icon(LinearLayout row,int image,String name,Runnable click) {
        ImageButton button=new ImageButton(getContext());
        button.setImageResource(image);
        button.setScaleType(android.widget.ImageView.ScaleType.FIT_CENTER);
        button.setColorFilter(0xffffffff);
        button.setContentDescription(name);
        setup(row,button,click);
        button.setPadding(dp(11),dp(11),dp(11),dp(11));
        return button;
    }
    private void setup(LinearLayout row,View v,Runnable click) {
        v.setBackground(ripple(0));
        v.setFocusable(true);
        v.setOnClickListener(ignored->{if(player!=null || surface!=null && surface.active())click.run();});
        if(row!=null)row.addView(v,new LinearLayout.LayoutParams(dp(48),dp(48)));
    }
    private RippleDrawable ripple(int fill) {
        GradientDrawable bg=new GradientDrawable();
        bg.setColor(fill);
        bg.setCornerRadius(dp(24));
        return new RippleDrawable(ColorStateList.valueOf(0x44ffffff),bg,null);
    }
    private GradientDrawable fade(boolean top) {
        return new GradientDrawable(top?GradientDrawable.Orientation.TOP_BOTTOM:GradientDrawable.Orientation.BOTTOM_TOP,
            new int[]{0xbd000000,0x70000000,0x00000000});
    }
}
