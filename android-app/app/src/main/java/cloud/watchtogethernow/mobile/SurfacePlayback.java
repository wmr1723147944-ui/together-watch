package cloud.watchtogethernow.mobile;

import java.util.function.BiConsumer;
import org.json.JSONObject;

/** Only timing from PlaybackBoundary and explicit controls for one verified web video. */
final class SurfacePlayback {
    private final BiConsumer<String,Double> send;
    private String session = "";
    private int generation;
    long duration, position;
    boolean playing;
    float speed = 1;

    SurfacePlayback(BiConsumer<String,Double> send) { this.send=send; }
    int session() { return generation; }
    boolean active() { return !session.isEmpty(); }
    boolean update(JSONObject sample) {
        if (!sample.optBoolean("active")) return false;
        String next=sample.optString("session","");
        if (next.isEmpty()) return false;
        boolean changed=!session.equals(next);
        if (changed) { session=next; generation++; send.accept("attach",0d); }
        duration=Math.round(sample.optDouble("duration",0)*1000);
        position=Math.round(sample.optDouble("visualTime",0)*1000);
        playing=sample.optBoolean("playing");
        speed=(float)sample.optDouble("speed",1);
        return changed;
    }
    void seek(int expected,long millis) {
        if (active() && expected==generation && duration>0) send.accept("seek",millis/1000d);
    }
    void toggle() { if (active()) send.accept("toggle",0d); }
    void chooseSpeed(float rate) {
        if (!active()) return;
        speed=rate;
        send.accept("speed",(double)rate);
    }
}
