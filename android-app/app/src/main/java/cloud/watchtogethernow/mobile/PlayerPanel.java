package cloud.watchtogethernow.mobile;

import android.app.Dialog;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.text.InputFilter;
import android.view.Gravity;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.Tracks;
import androidx.media3.ui.AspectRatioFrameLayout;
import java.util.ArrayList;
import java.util.List;

/** Session-bound bottom/side sheets. No player rebuild or navigation to a web page. */
@androidx.annotation.OptIn(markerClass=androidx.media3.common.util.UnstableApi.class)
final class PlayerPanel {
    private final ComparePlayerView video;
    private final NativePlayerController engine;
    private final PlayerControls.Actions actions;
    private final PlayerControls controls;
    private SurfacePlayback surface;
    private boolean fullscreen;
    private Dialog dialog;
    private LinearLayout content;
    private int session;

    PlayerPanel(ComparePlayerView video,NativePlayerController engine,PlayerControls.Actions actions,PlayerControls controls) {
        this.video=video;
        this.engine=engine;
        this.actions=actions;
        this.controls=controls;
    }
    void setFullscreen(boolean value) {
        dismiss();
        fullscreen=value;
        applyFit();
    }
    private boolean crop() {
        return video.getContext().getSharedPreferences("local-player-display",0).getBoolean("cropFullscreen",false);
    }
    private void applyFit() {
        video.setResizeMode(fullscreen && crop()?AspectRatioFrameLayout.RESIZE_MODE_ZOOM:AspectRatioFrameLayout.RESIZE_MODE_FIT);
    }
    void settings(PlayerChrome layout) {
        start("播放设置");
        if(surface!=null){
            note("兼容播放 · 清晰度和音轨由来源提供");
            option("本机画质增强",false,this::enhancement);
            option("房间倍速",false,this::speed);
            if(!layout.composer)option("发一条弹幕",false,this::compose);
            open(false);
            return;
        }
        note(engine.streamInfo());
        if(layout.autoNext)option("自动连播  ·  "+(engine.autoNext()?"已开启":"已关闭"),engine.autoNext(),()->{
            engine.setAutoNext(!engine.autoNext());
            settings(layout);
        });
        option("片源清晰度",false,this::quality);
        option("本机画质增强  ·  "+AnimeEnhancement.LABELS[engine.enhancement()].split(" · ")[0],false,this::enhancement);
        if(fullscreen)option("画面比例  ·  "+(crop()?"铺满裁边":"完整显示"),false,this::fit);
        if(!layout.speed)option("房间倍速",false,this::speed);
        if(!layout.composer)option("发一条弹幕",false,this::compose);
        if(tracks(C.TRACK_TYPE_AUDIO).size()>1)option("音轨",false,()->chooseTrack(C.TRACK_TYPE_AUDIO,"音轨"));
        if(!tracks(C.TRACK_TYPE_TEXT).isEmpty())option("字幕",false,()->chooseTrack(C.TRACK_TYPE_TEXT,"字幕"));
        note("双击播放或暂停，长按临时加速。左右滑动调进度，左侧上下调音量，右侧上下调亮度。");
        open(false);
    }

    void speed() {
        start("播放倍速");
        note("调整后会同步给房间里的其他人");
        float current=surface==null?engine.selectedSpeed():surface.speed;
        for(float rate:new float[]{.5f,.75f,1f,1.25f,1.5f,1.75f,2f}) {
            option(PlayerChrome.rate(rate)+(rate==1?"  ·  正常速度":""),Math.abs(current-rate)<.001f,
                ()->{
                    if(surface==null)engine.chooseSpeed(rate);
                    else surface.chooseSpeed(rate);
                    controls.show();
                });
        }
        open(false);
    }
    void enhancement() {
        if(controls.surface()!=null){actions.webEnhancement();return;}
        start("本机画质增强");
        note("Anime4K  ·  只处理本机画面，不改变片源分辨率");
        for(int i=0;i<AnimeEnhancement.LABELS.length;i++) {
            int mode=i;
            option(AnimeEnhancement.LABELS[i],i==engine.enhancement(),()->engine.setEnhancement(mode));
        }
        open(false);
    }
    private void fit() {
        start("全屏画面比例");
        option("完整显示",!crop(),()->setCrop(false));
        option("铺满屏幕  ·  裁掉部分边缘",crop(),()->setCrop(true));
        open(false);
    }
    private void setCrop(boolean crop) {
        video.getContext().getSharedPreferences("local-player-display",0).edit().putBoolean("cropFullscreen",crop).apply();
        applyFit();
    }

    private static final class Track {
        final Tracks.Group group;
        final int index;
        Track(Tracks.Group group,int index) { this.group=group;this.index=index; }
        String label(int number) {
            Format format=group.getTrackFormat(index);
            if(group.getType()==C.TRACK_TYPE_VIDEO) {
                String bitrate=format.bitrate>0?"  ·  "+format.bitrate/1000+" kbps":"";
                if(format.height>0)return format.height+"P"+bitrate;
                return "画质 "+number+bitrate;
            }
            if(format.label!=null && !format.label.isEmpty())return format.label;
            if(format.language!=null && !"und".equals(format.language))
                return java.util.Locale.forLanguageTag(format.language).getDisplayLanguage();
            return (group.getType()==C.TRACK_TYPE_TEXT?"字幕 ":"音轨 ")+number;
        }
    }
    private List<Track> tracks(int type) {
        List<Track> result=new ArrayList<>();
        for(Tracks.Group group:video.getPlayer().getCurrentTracks().getGroups()) {
            if(group.getType()!=type)continue;
            for(int i=0;i<group.length;i++)if(group.isTrackSupported(i))result.add(new Track(group,i));
        }
        return result;
    }
    private void quality() { chooseTrack(C.TRACK_TYPE_VIDEO,"片源清晰度"); }
    private void chooseTrack(int type,String name) {
        start(name);
        List<Track> tracks=tracks(type);
        if(type==C.TRACK_TYPE_VIDEO)note(engine.streamInfo());
        if(tracks.isEmpty())note("还没读到可选轨道，稍后再试。");
        else if(type==C.TRACK_TYPE_VIDEO && tracks.size()==1)note("本线路只提供一种清晰度。");
        else {
            var params=video.getPlayer().getTrackSelectionParameters();
            boolean disabled=params.disabledTrackTypes.contains(type);
            boolean auto=true;
            for(Track track:tracks)if(params.overrides.containsKey(track.group.getMediaTrackGroup()))auto=false;
            if(type==C.TRACK_TYPE_TEXT)option("关闭字幕",disabled,()->select(type,null,true));
            option("自动",!disabled && auto,()->select(type,null,false));
            int number=0;
            for(Track track:tracks) {
                boolean selected=track.group.isTrackSelected(track.index);
                option(track.label(++number),!disabled && !auto && selected,()->select(type,track,false));
            }
        }
        open(false);
    }
    private void select(int type,Track track,boolean disabled) {
        Player player=video.getPlayer();
        var builder=player.getTrackSelectionParameters().buildUpon()
            .clearOverridesOfType(type).setTrackTypeDisabled(type,disabled);
        if(track!=null)builder.setOverrideForType(new TrackSelectionOverride(track.group.getMediaTrackGroup(),track.index));
        player.setTrackSelectionParameters(builder.build());
    }

    void compose() {
        start("发弹幕");
        EditText input=new EditText(video.getContext());
        input.setSingleLine(true);
        input.setHint("和大家聊聊这一幕");
        input.setTextColor(Color.WHITE);
        input.setHintTextColor(0xffc8c3cf);
        input.setFilters(new InputFilter[]{new InputFilter.LengthFilter(80)});
        input.setImeOptions(EditorInfo.IME_ACTION_SEND|EditorInfo.IME_FLAG_NO_EXTRACT_UI);
        content.addView(input,new LinearLayout.LayoutParams(-1,dp(52)));
        Runnable send=()->{
            String text=input.getText().toString().trim();
            if(!text.isEmpty() && valid()) {
                dismiss();
                actions.send(text);
            }
        };
        input.setOnEditorActionListener((view,action,event)->{
            if(action!=EditorInfo.IME_ACTION_SEND)return false;
            send.run();
            return true;
        });
        TextView submit=line("发送",16,PlayerControls.ACCENT);
        submit.setGravity(Gravity.CENTER);
        submit.setMinHeight(dp(48));
        submit.setOnClickListener(v->send.run());
        input.requestFocus();
        open(true);
    }
    void dismiss() {
        if(dialog!=null)dialog.dismiss();
        dialog=null;
        content=null;
    }
    private boolean valid() {
        return dialog!=null && dialog.isShowing() && surface==controls.surface() &&
            (surface==null?engine.isActive() && session==engine.gestureSession()
                         :surface.active() && session==surface.session());
    }
    private int dp(int n){return Math.round(n*video.getResources().getDisplayMetrics().density);}
    private TextView line(String label,int size,int color) {
        TextView v=new TextView(video.getContext());
        v.setText(label);
        v.setTextColor(color);
        v.setTextSize(size);
        v.setGravity(Gravity.CENTER_VERTICAL);
        v.setPadding(dp(14),dp(8),dp(14),dp(8));
        content.addView(v,new LinearLayout.LayoutParams(-1,-2));
        return v;
    }
    private void note(String text) { line(text,13,0xffc0b9ce); }
    private void option(String label,boolean active,Runnable action) {
        TextView v=line(active?"✓   "+label:label,15,active?PlayerControls.ACCENT:0xfff7f6fb);
        v.setMinHeight(dp(50));
        v.setFocusable(true);
        v.setBackgroundResource(android.R.drawable.list_selector_background);
        if(active)v.setBackgroundColor(0xff382e46);
        v.setOnClickListener(ignored->{
            if(!valid())return;
            dismiss();
            action.run();
        });
    }

    private void start(String title) {
        dismiss();
        surface=controls.surface();
        session=surface==null?engine.gestureSession():surface.session();
        dialog=new Dialog(video.getContext(),android.R.style.Theme_Material_NoActionBar);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        dialog.setCanceledOnTouchOutside(true);
        dialog.setOnDismissListener(d->{if(dialog==d){dialog=null;content=null;}});
        content=new LinearLayout(video.getContext());
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(12),dp(10),dp(12),dp(18));
        TextView heading=line(title,18,Color.WHITE);
        heading.setTypeface(Typeface.DEFAULT_BOLD);
        heading.setMinHeight(dp(48));
        heading.setCompoundDrawablesWithIntrinsicBounds(0,0,android.R.drawable.ic_menu_close_clear_cancel,0);
        heading.setContentDescription(title+"，点击关闭");
        heading.setOnClickListener(v->dismiss());
    }
    private void open(boolean typing) {
        ScrollView scroll=new ScrollView(video.getContext());
        scroll.addView(content);
        GradientDrawable background=new GradientDrawable();
        background.setColor(0xf51f1b28);
        float r=dp(20);
        background.setCornerRadii(fullscreen?new float[]{r,r,0,0,0,0,r,r}:new float[]{r,r,r,r,0,0,0,0});
        scroll.setBackground(background);
        dialog.setContentView(scroll);
        Window window=dialog.getWindow();
        window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        window.setGravity(fullscreen?Gravity.END:Gravity.BOTTOM);
        window.setDimAmount(.32f);
        window.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
        if(typing)window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE
            |WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        dialog.show();
        window.setLayout(fullscreen?Math.min(dp(340),controls.getWidth()):-1,fullscreen?-1:-2);
        if(fullscreen)WindowCompat.getInsetsController(window,scroll).hide(WindowInsetsCompat.Type.systemBars());
        scroll.setOnApplyWindowInsetsListener((view,insets)->{
            var safe=WindowInsetsCompat.toWindowInsetsCompat(insets,view).getInsets(
                WindowInsetsCompat.Type.systemBars()|WindowInsetsCompat.Type.displayCutout()|WindowInsetsCompat.Type.ime());
            view.setPadding(safe.left,safe.top,safe.right,safe.bottom);
            return insets;
        });
        scroll.requestApplyInsets();
    }
}
