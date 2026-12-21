package cloud.watchtogethernow.mobile;

/** Monotonic time budget per film, independent of the room connection.
 * A page gets one load, confirmation and scan window; redirects cannot
 * continually renew them. Only an explicit retry starts another attempt. */
final class PlaybackPreparation {
    static final int LOAD=0, CONFIRM=1, SCAN=2;
    private int phase;
    private long deadline, limit, scanStarted;
    private int assistedPage=-1;
    private long assistUntil;
    private boolean lateScan;

    void start(long now) {cancelAssist();phase=LOAD;deadline=now+24000;limit=now+60000;lateScan=false;}
    boolean active(long now) {return now<deadline;}
    int secondsLeft(long now){ return (int)((Math.max(0,deadline-now)+999)/1000); }
    void advance(int next,long now) {
        if(!active(now) || next<=phase)return;
        phase=next;
        if(next==SCAN)scanStarted=now;
        deadline=Math.min(limit,now+(next==CONFIRM?20000:24000));
    }
    // An intro, embedded player or late decoder can consume most of the first
    // window. Leave time for consecutive feature samples without a reload.
    void observePlayer(long now) {
        if(phase!=SCAN || lateScan || !active(now) || deadline-now>6000)return;
        lateScan=true;
        deadline=Math.min(limit,deadline+18000);
    }
    boolean lateScan(){return lateScan;}
    boolean needsHelp(long now){return phase==SCAN && now-scanStarted>=6000;}
    boolean shouldAssist(long now,boolean decoderPending){
        return active(now) && assistedPage<0 && needsHelp(now) && (!decoderPending || now-scanStarted>=14000);
    }
    // The fast polling window may expire before a site attaches its manifest.
    // Keep the intent scoped to this document, never to the next episode.
    private String playingUrl="";
    private double playingPosition;
    void assist(int page,long now){cancelAssist();assistedPage=page;assistUntil=now+90000;}
    void cancelAssist(){assistedPage=-1;resetSample();}
    boolean wantsReturn(int page){return page>=0 && assistedPage==page;}
    boolean assisting(int page,long now){return wantsReturn(page) && now<assistUntil;}
    void resetSample(){playingUrl="";playingPosition=0;}
    boolean advancing(int page,String url,boolean playing,double position){
        if(!wantsReturn(page))return false;
        return observe(url,playing,position);
    }
    boolean observe(String url,boolean playing,double position){
        if(!playing || url.isEmpty() || !Double.isFinite(position) || position<=0){resetSample();return false;}
        boolean advanced=url.equals(playingUrl) && position>playingPosition;
        playingUrl=url;playingPosition=position;
        return advanced;
    }
    void stop(){cancelAssist();deadline=0;}
}
