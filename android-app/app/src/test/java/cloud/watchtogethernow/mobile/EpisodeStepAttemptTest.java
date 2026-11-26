package cloud.watchtogethernow.mobile;

import org.junit.Test;
import static org.junit.Assert.*;

public class EpisodeStepAttemptTest {
    @Test public void noDirectoryCallbackStillReleasesAttemptAtDeadline() {
        long start=1234, deadline=start+EpisodeStepAttempt.LIMIT_MS;
        EpisodeStepAttempt tap=new EpisodeStepAttempt(start);
        assertFalse(tap.expire(deadline-1));
        assertTrue(tap.expire(deadline));
        assertFalse(tap.expire(deadline+1));
        assertFalse(tap.beginRead(deadline+1));
    }

    @Test public void lateReplyCannotSwitchEvenBeforeTimeoutIsDelivered() {
        EpisodeStepAttempt tap=new EpisodeStepAttempt(0);
        assertTrue(tap.beginRead(100));
        assertFalse(tap.finishRead(EpisodeStepAttempt.LIMIT_MS));
        assertTrue(tap.expire(EpisodeStepAttempt.LIMIT_MS+1));
        EpisodeStepAttempt retry=new EpisodeStepAttempt(EpisodeStepAttempt.LIMIT_MS+2);
        assertTrue(retry.beginRead(EpisodeStepAttempt.LIMIT_MS+3));
        assertFalse(tap.finishRead(EpisodeStepAttempt.LIMIT_MS+4));
        assertTrue(retry.finishRead(EpisodeStepAttempt.LIMIT_MS+5));
    }

    @Test public void repeatedReadyEventsAndCallbacksCommitOnlyOneHop() {
        EpisodeStepAttempt tap=new EpisodeStepAttempt(20);
        assertFalse(tap.finishRead(21));
        assertTrue(tap.beginRead(22));
        assertFalse(tap.beginRead(23));
        assertTrue(tap.finishRead(24));
        assertFalse(tap.finishRead(25));
        assertFalse(tap.beginRead(26));
        assertFalse(tap.expire(20+EpisodeStepAttempt.LIMIT_MS));
    }

    @Test public void dismissalOrBackgroundCancelsOnlyTheOldTap() {
        EpisodeStepAttempt first=new EpisodeStepAttempt(100);
        assertTrue(first.beginRead(110));
        first.cancel();
        EpisodeStepAttempt second=new EpisodeStepAttempt(120);
        assertTrue(second.beginRead(130));
        assertFalse(first.finishRead(140));
        assertTrue(second.finishRead(150));
    }
}
