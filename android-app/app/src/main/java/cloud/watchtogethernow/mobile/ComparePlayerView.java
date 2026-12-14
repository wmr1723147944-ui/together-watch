package cloud.watchtogethernow.mobile;

import android.content.Context;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

/** The two pictures share a single presented buffer and timestamp. Moving the
 * viewport works while paused, without asking the decoder to play or seek. */
@androidx.annotation.OptIn(markerClass=androidx.media3.common.util.UnstableApi.class)
final class ComparePlayerView extends PlayerView {
    private final View surface;
    private final FrameLayout aperture;
    private final AspectRatioFrameLayout content;
    private final Button button;
    private final android.widget.TextView progress;
    private int axis; // 0=ordinary surface, 1=side by side, 2=stacked
    private float pictureAspect,lastReportedAspect;
    private boolean holding,controls;
    ComparePlayerView(Context context){
        super(context);
        surface=getVideoSurfaceView();
        content=findViewById(androidx.media3.ui.R.id.exo_content_frame);
        int index=content.indexOfChild(surface);
        content.removeView(surface);
        aperture=new FrameLayout(context){
            @Override protected void onMeasure(int widthSpec,int heightSpec){
                super.onMeasure(widthSpec,heightSpec);
                int w=getMeasuredWidth(),h=getMeasuredHeight();
                surface.measure(MeasureSpec.makeMeasureSpec(axis==1?FramePair.surfaceSpan(w):w,MeasureSpec.EXACTLY),
                        MeasureSpec.makeMeasureSpec(axis==2?FramePair.surfaceSpan(h):h,MeasureSpec.EXACTLY));
            }
            @Override protected void onLayout(boolean changed,int left,int top,int right,int bottom){
                surface.layout(0,0,surface.getMeasuredWidth(),surface.getMeasuredHeight());
                positionPicture();
            }
        };
        aperture.setClipChildren(true);aperture.addView(surface,new FrameLayout.LayoutParams(-1,-1));
        content.addView(aperture,index,new FrameLayout.LayoutParams(-1,-1));
        button=new Button(context);
        button.setText("按住看原画");button.setTextSize(12);button.setAllCaps(false);
        button.setTextColor(0xffffffff);button.setVisibility(GONE);
        int dp=Math.round(context.getResources().getDisplayMetrics().density*8);
        android.graphics.drawable.GradientDrawable pill=new android.graphics.drawable.GradientDrawable();
        pill.setColor(0x77000000);pill.setCornerRadius(dp*3);
        button.setBackground(new android.graphics.drawable.InsetDrawable(pill,0,dp,0,dp));
        button.setPadding(dp,0,dp,0);
        FrameLayout.LayoutParams p=new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT,dp*6,Gravity.END|Gravity.CENTER_VERTICAL);
        p.rightMargin=dp;addView(button,p);
        button.setOnTouchListener((v,e)->{
            switch(e.getActionMasked()){
                case MotionEvent.ACTION_DOWN:hold(true);return true;
                case MotionEvent.ACTION_UP: hold(false);v.performClick();return true;
                case MotionEvent.ACTION_CANCEL: case MotionEvent.ACTION_POINTER_DOWN:hold(false);return true;
                default:return true;
            }
        });
        button.setOnKeyListener((v,key,e)->{
            if(key!=android.view.KeyEvent.KEYCODE_SPACE && key!=android.view.KeyEvent.KEYCODE_ENTER && key!=android.view.KeyEvent.KEYCODE_DPAD_CENTER)return false;
            hold(e.getAction()==android.view.KeyEvent.ACTION_DOWN);return true;
        });
        button.setOnFocusChangeListener((v,focused)->{if(!focused)hold(false);});
        progress=new android.widget.TextView(context);
        progress.setTextColor(0xffffffff);
        progress.setTextSize(14);
        progress.setGravity(Gravity.CENTER);
        progress.setPadding(dp*2,dp,dp*2,dp);
        android.graphics.drawable.GradientDrawable bg=new android.graphics.drawable.GradientDrawable();
        bg.setColor(0xc41c1726);bg.setCornerRadius(dp*2);
        progress.setBackground(bg);
        progress.setVisibility(GONE);
        addView(progress,new FrameLayout.LayoutParams(-2,-2,Gravity.CENTER));
    }
    void loading(String message) {
        progress.setVisibility(message.isEmpty()?GONE:VISIBLE);
        if(!message.contentEquals(progress.getText()))progress.setText(message);
    }
    void installControls(View overlay) {
        // The comparison button must keep receiving hold/release above the tap target.
        addView(overlay,indexOfChild(button),new FrameLayout.LayoutParams(-1,-1));
    }
    void setCompareMargin(int margin) {
        FrameLayout.LayoutParams params=(FrameLayout.LayoutParams)button.getLayoutParams();
        if(params.rightMargin!=margin) {
            params.rightMargin=margin;
            button.setLayoutParams(params);
        }
    }
    private void positionPicture(){
        surface.setPivotX(0);surface.setPivotY(0);
        int w=aperture.getWidth(),h=aperture.getHeight();
        surface.setScaleX(holding && axis==1?FramePair.originalScale(w,surface.getWidth()):1f);
        surface.setScaleY(holding && axis==2?FramePair.originalScale(h,surface.getHeight()):1f);
        surface.setTranslationX(holding && axis==1?FramePair.originalOffset(w):0);
        surface.setTranslationY(holding && axis==2?FramePair.originalOffset(h):0);
    }
    private void hold(boolean pressed){holding=pressed && axis!=0;positionPicture();updateButton();}
    private void updateButton(){button.setVisibility(axis!=0 && (controls||holding)?VISIBLE:GONE);}
    void controlsVisible(boolean visible){controls=visible;updateButton();}
    void setPair(int nextAxis,int w,int h){
        if(axis!=0 && nextAxis==0)lastReportedAspect=pictureAspect;
        axis=nextAxis;pictureAspect=h>0?(float)w/h:0;holding=false;
        content.setAspectRatio(axis==0?lastReportedAspect:pictureAspect);
        positionPicture();aperture.requestLayout();updateButton();
    }
    float displayedAspect(){return axis==0?0:pictureAspect;}
    @Override protected void onContentAspectRatioChanged(AspectRatioFrameLayout frame,float ratio){
        lastReportedAspect=ratio;super.onContentAspectRatioChanged(frame,axis==0?ratio:pictureAspect);
    }
    @Override public void onWindowFocusChanged(boolean focused){super.onWindowFocusChanged(focused);if(!focused && holding)hold(false);}
    @Override protected void onDetachedFromWindow(){if(holding)hold(false);super.onDetachedFromWindow();}
}
