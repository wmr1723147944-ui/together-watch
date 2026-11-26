package cloud.watchtogethernow.mobile;

/** One tap owns one drawer and can confirm at most one episode, even if the
 * renderer returns after timeout, dismissal or a retry. Main thread only. */
final class EpisodeStepAttempt {
    static final long LIMIT_MS = 12000;
    private final long deadline;
    private boolean active=true, reading;

    EpisodeStepAttempt(long now){deadline=now+LIMIT_MS;}
    boolean canContinue(long now){return active && now<deadline;}
    boolean beginRead(long now){
        if(reading || !canContinue(now))return false;
        reading=true;return true;
    }
    boolean finishRead(long now){
        if(!reading || !canContinue(now))return false;
        cancel();return true;
    }
    boolean expire(long now){
        if(!active || now<deadline)return false;
        cancel();return true;
    }
    void cancel(){active=false;reading=false;}
}
