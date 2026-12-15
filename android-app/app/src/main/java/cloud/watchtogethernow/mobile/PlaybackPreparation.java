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
    void assist(int page,long now){assistedPage=page;assistUntil=now+90000;}
    void cancelAssist(){assistedPage=-1;}
    boolean assisting(int page,long now){return page>=0 && assistedPage==page && now<assistUntil;}
    void stop(){cancelAssist();deadline=0;}
}
