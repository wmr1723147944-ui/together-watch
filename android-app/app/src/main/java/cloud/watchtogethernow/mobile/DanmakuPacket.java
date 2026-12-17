package cloud.watchtogethernow.mobile;

import org.json.JSONArray;
import org.json.JSONObject;

/** The room may provide bounded plain text, never HTML or executable content. */
final class DanmakuPacket {
    private static double bound(JSONObject raw,String field,double min,double max,double fallback){
        Object value=raw.opt(field);
        if(!(value instanceof Number))return fallback;
        double n=((Number)value).doubleValue();
        return Double.isFinite(n)?Math.max(min,Math.min(max,n)):fallback;
    }
    static JSONObject clean(JSONObject raw, Object session) throws Exception {
        if(raw==null || session==null || !String.valueOf(session).equals(raw.optString("session")))return null;
        JSONArray items=new JSONArray(),input=raw.optJSONArray("items");
        if(input==null)return null;
        int limit=raw.opt("area") instanceof Number?12:6;
        for(int i=0;i<Math.min(limit,input.length());i++) {
            JSONObject r=input.optJSONObject(i);if(r==null || !(r.opt("text") instanceof String))continue;
            double time=r.optDouble("time",-1);int lane=r.optInt("lane",-1);
            if(!Double.isFinite(time)||time<0||time>604800||lane<0||lane>=limit||r.optDouble("lane")!=lane)continue;
            String text=r.optString("text");
            items.put(new JSONObject().put("text",text.substring(0,Math.min(80,text.length())))
                .put("time",time).put("lane",lane).put("kind","room".equals(r.optString("kind"))?"room":"public"));
        }
        return new JSONObject().put("enabled",raw.optBoolean("enabled")).put("opacity",bound(raw,"opacity",.1,1,.85))
            .put("size",bound(raw,"size",14,34,22)).put("area",bound(raw,"area",25,100,50)).put("items",items);
    }
}
