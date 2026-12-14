package cloud.watchtogethernow.mobile;

import java.util.Locale;

/** Widths in dp. Drop secondary actions before shrinking the main touch targets. */
final class PlayerChrome {
    static final int ENHANCEMENT_DP=84, COMPOSER_DP=116;
    final boolean previous, next, speed, enhancement, composer, autoNext;
    final int buttonWidth;

    PlayerChrome(int width, boolean fullscreen, boolean canStep, boolean canPick) {
        autoNext=canStep;
        int room=Math.max(0,width-16);
        int count=2+(canPick?1:0)+(fullscreen?0:1); // play, danmaku, picker, expand
        speed=room>=(count+1)*48;
        if(speed)count++;
        next=canStep && room>=(count+1)*48;
        if(next)count++;
        previous=next && room>=(count+1)*48;
        if(previous)count++;
        buttonWidth=Math.min(48,room/count);
        enhancement=fullscreen && room-count*buttonWidth>=ENHANCEMENT_DP;
        // Keep the input on the screen center, with an 8dp gap to either group.
        int left=(1+(previous?1:0)+(next?1:0))*buttonWidth;
        int right=count*buttonWidth-left+ENHANCEMENT_DP;
        composer=enhancement && room>=2*Math.max(left,right)+COMPOSER_DP+16;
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
