package cloud.watchtogethernow.mobile;

import java.util.Locale;

/** Widths in dp. Drop secondary actions before shrinking the main touch targets. */
final class PlayerChrome {
    final boolean previous, next, speed, quality, composer;
    final int buttonWidth;

    PlayerChrome(int width, boolean fullscreen, boolean canStep, boolean canPick) {
        int room=Math.max(0,width-16);
        int count=2+(canPick?1:0)+(fullscreen?0:1); // play, danmaku, picker, expand
        speed=room>=(count+1)*48;
        if(speed)count++;
        next=canStep && room>=(count+1)*48;
        if(next)count++;
        previous=next && room>=(count+1)*48;
        if(previous)count++;
        buttonWidth=Math.min(48,room/count);
        room-=count*buttonWidth;
        quality=fullscreen && room>=72;
        composer=quality && room>=72+140;
    }

    static String clock(long millis) {
        long seconds=Math.max(0,millis)/1000;
        return seconds>=3600
            ? String.format(Locale.ROOT,"%d:%02d:%02d",seconds/3600,seconds/60%60,seconds%60)
            : String.format(Locale.ROOT,"%02d:%02d",seconds/60,seconds%60);
    }
    static String rate(float speed) {
        return (speed==(int)speed ? Integer.toString((int)speed) : Float.toString(speed))+"×";
    }
    static String title(String title,String episode) {
        title=label(title);episode=label(episode);
        if(title.isEmpty())title="同看放映厅";
        return episode.isEmpty() || title.endsWith(episode)?title:title+" · "+episode;
    }
    private static String label(String value) {
        if(value==null || value.contains("://") || value.matches("[a-zA-Z0-9_-]{24,}"))return "";
        return value.replace('\n',' ').replace('\r',' ').trim();
    }
}
