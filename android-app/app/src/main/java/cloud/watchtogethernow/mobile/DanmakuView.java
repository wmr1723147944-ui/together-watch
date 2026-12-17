package cloud.watchtogethernow.mobile;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.view.View;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.function.DoubleSupplier;

/** Drawn inside PlayerView's overlay, so native full-screen keeps the same layer. */
@android.annotation.SuppressLint("ViewConstructor") // Created programmatically with the active player's clock.
final class DanmakuView extends View {
    private final Paint paint=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final DoubleSupplier position,aspect;
    private JSONArray items=new JSONArray();
    private boolean enabled;
    private float fontSize=22,area=.5f;
    private int alpha=217;
    DanmakuView(Context context,DoubleSupplier position,DoubleSupplier aspect){
        super(context);this.position=position;this.aspect=aspect;
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);setClickable(false);setFocusable(false);
    }
    void update(JSONObject packet){
        enabled=packet!=null&&packet.optBoolean("enabled");items=packet==null?null:packet.optJSONArray("items");
        if(enabled){
            fontSize=(float)packet.optDouble("size",22);
            area=(float)packet.optDouble("area",50)/100;
            alpha=(int)Math.round(255*packet.optDouble("opacity",.85));
        }
        invalidate();
    }
    @Override protected void onDraw(Canvas canvas){
        super.onDraw(canvas);if(!enabled||items==null||items.length()==0)return;
        float width=getWidth(),height=getHeight(),left=0,top=0;
        double ratio=aspect.getAsDouble();
        if(ratio>0){if(width/height>ratio){float w=(float)(height*ratio);left=(width-w)/2;width=w;}
            else{float h=(float)(width/ratio);top=(height-h)/2;height=h;}}
        float band=height*area;
        if(width<=0||band<=0)return;
        float density=getResources().getDisplayMetrics().density;
        float size=Math.min(band/1.35f,Math.max(9*density,fontSize*Math.min(density,height/308f)));
        int rows=Math.max(1,Math.min(12,(int)(band/(size*1.35f))));
        paint.setTextSize(size);paint.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        float baseline=-(paint.ascent()+paint.descent())/2;
        paint.setShadowLayer(3,1,1,Color.argb(alpha,0,0,0));double time=position.getAsDouble();
        canvas.save();canvas.clipRect(left,top,left+width,top+band);
        boolean active=false;
        int used=0;
        // Same priority and geometry as the HTML5 canvas overlay.
        for(int pass=0;pass<2;pass++)for(int i=0;i<items.length();i++){
            JSONObject item=items.optJSONObject(i);if(item==null)continue;
            boolean friend="room".equals(item.optString("kind"));
            if(friend!=(pass==0))continue;
            double age=time-item.optDouble("time");if(age<0||age>=8)continue;active=true;
            int lane=item.optInt("lane");
            if(friend && lane>=rows)lane=Math.max(0,rows-1-(11-lane)%2);
            if(lane>=rows || (used&(1<<lane))!=0)continue;
            used|=1<<lane;
            String text=item.optString("text");float x=left+width-(width+paint.measureText(text))*(float)(age/8);
            float y=top+(lane+.5f)*band/rows+baseline;
            paint.setColor(friend?0xff9feaff:Color.WHITE);paint.setAlpha(alpha);
            canvas.drawText(text,x,y,paint);
        }
        canvas.restore();if(active)postInvalidateDelayed(32);
    }
}
