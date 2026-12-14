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
    }
    static final int ACCENT=0xffdfbdff;
    private final ComparePlayerView video;
    private final NativePlayerController engine;
    private final PlayerPanel panel;
    private final LinearLayout top, bottom;
    private final TextView title, elapsed, duration, speed, pick, danmaku, quality, composer;
    private final ImageButton back, play, previous, next, expand, lock;
    private final DefaultTimeBar timeline;
    private final Runnable timeout=this::hide;
    private final Runnable tick=this::render;
    private final Player.Listener listener=new Player.Listener() {
        @Override public void onEvents(Player source,Player.Events events) { render(); }
    };
    private Player player;
    private boolean fullscreen, locked, showing, canStep, canPick, touching;
    private int scrubSession=-1;
    private PlayerChrome layout;

    PlayerControls(ComparePlayerView video,NativePlayerController engine,Actions actions) {
        super(video.getContext());
        this.video=video;
        this.engine=engine;
        panel=new PlayerPanel(video,engine,actions);
        setOnApplyWindowInsetsListener((v,insets)->{
            var safe=WindowInsetsCompat.toWindowInsetsCompat(insets,v).getInsets(
                WindowInsetsCompat.Type.displayCutout()|WindowInsetsCompat.Type.mandatorySystemGestures());
            if(fullscreen)setPadding(safe.left,safe.top,safe.right,safe.bottom);
            else setPadding(0,0,0,0);
            return insets;
        });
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
                scrubSession=engine.gestureSession();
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
                if(!canceled && session>=0 && showing && !locked)engine.gestureSeek(session,position/1000.0);
                render();
                scheduleHide();
            }
        });

        LinearLayout buttons=row();
        previous=icon(buttons,R.drawable.player_previous,"上一集",()->actions.step(EpisodePickerController.Step.PREVIOUS));
        play=icon(buttons,R.drawable.player_play,"播放",()->engine.gestureToggle(engine.gestureSession()));
        next=icon(buttons,R.drawable.player_next,"下一集",()->actions.step(EpisodePickerController.Step.NEXT));
        buttons.addView(new View(getContext()),new LinearLayout.LayoutParams(0,1,1));
        composer=action(buttons,"发条弹幕",panel::compose);
        LinearLayout.LayoutParams pill=new LinearLayout.LayoutParams(dp(116),dp(32));
        pill.setMargins(dp(8),0,dp(8),0);
        composer.setLayoutParams(pill);
        composer.setTextSize(13);
        composer.setBackground(ripple(0x38ffffff));
        danmaku=action(buttons,"弹",()->{
            engine.setDanmakuEnabled(!engine.danmakuEnabled());
            updateDanmaku();
            danmakuFeedback();
        });
        danmaku.setTextSize(16);
        danmaku.setOnLongClickListener(v->{panel.compose();return true;});
        updateDanmaku();
        quality=action(buttons,"清晰度",panel::quality);
        quality.setLayoutParams(new LinearLayout.LayoutParams(dp(72),-1));
        speed=action(buttons,"倍速",panel::speed);
        pick=action(buttons,"选集",actions::episodes);
        pick.setContentDescription("选集与换源");
        expand=icon(buttons,R.drawable.player_expand,"全屏",()->actions.fullscreen(true));
        bottom.addView(buttons,new LinearLayout.LayoutParams(-1,dp(48)));
        addView(bottom,new LayoutParams(-1,-2,Gravity.BOTTOM));

        lock=icon(null,R.drawable.player_unlock,"锁屏",()->{
            locked=!locked;
            show();
            announceForAccessibility(locked?"已锁屏，轻点画面可解锁":"已解锁");
        });
        lock.setBackground(ripple(0x66000000));
        LayoutParams edge=new LayoutParams(dp(48),dp(48),Gravity.START|Gravity.CENTER_VERTICAL);
        edge.setMarginStart(dp(24));
        addView(lock,edge);
        hide();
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
    void setFullscreenButtonState(boolean value) {
        fullscreen=value;
        locked=false;
        panel.setFullscreen(value);
        requestLayout();
        show();
    }
    boolean isLocked(){ return locked; }

    void setEpisodes(boolean step,boolean choose,boolean enabled) {
        canStep=step;
        canPick=choose;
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
        int pixels=MeasureSpec.getSize(widthSpec)-getPaddingLeft()-getPaddingRight();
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
        quality.setVisibility(layout.quality?VISIBLE:GONE);
        composer.setVisibility(layout.composer?VISIBLE:GONE);
    }
    private void render() {
        removeCallbacks(tick);
        if(!showing || locked || player==null)return;
        boolean playing=player.getPlayWhenReady() && player.getPlaybackState()!=Player.STATE_ENDED;
        play.setImageResource(playing?R.drawable.player_pause:R.drawable.player_play);
        play.setContentDescription(playing?"暂停":player.getPlaybackState()==Player.STATE_ENDED?"重播":"播放");
        float speedValue=player.getPlaybackParameters().speed;
        speed.setText(speedValue==1?"倍速":PlayerChrome.rate(speedValue));
        speed.setContentDescription("播放倍速，当前 "+PlayerChrome.rate(speedValue));
        long length=player.getDuration(), position=player.getCurrentPosition();
        if(scrubSession<0) {
            elapsed.setText(PlayerChrome.clock(position));
            duration.setText(length>0?PlayerChrome.clock(length):"--:--");
            timeline.setDuration(length);
            timeline.setPosition(position);
            timeline.setBufferedPosition(player.getBufferedPosition());
            timeline.setEnabled(engine.gestureSeekable());
        }
        if(isShown() && getWindowVisibility()==VISIBLE)postDelayed(tick,400);
    }

    void show() {
        if(player==null)return;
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
        text.setSingleLine();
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
        v.setOnClickListener(ignored->{if(player!=null)click.run();});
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
