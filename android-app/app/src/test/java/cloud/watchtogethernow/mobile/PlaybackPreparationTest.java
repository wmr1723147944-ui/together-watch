package cloud.watchtogethernow.mobile;

import static org.junit.Assert.*;
import org.junit.Test;

public class PlaybackPreparationTest {
    @Test public void latePlayerGetsOneBoundedWindowButCannotRestartAnExpiredAttempt() {
        PlaybackPreparation p=new PlaybackPreparation();
        p.start(0);p.advance(PlaybackPreparation.SCAN,1000);
        p.observePlayer(2000);assertFalse(p.lateScan());
        p.observePlayer(21000);assertTrue(p.active(26000));
        p.observePlayer(41000);assertFalse(p.active(43000));
        p.start(0);p.advance(PlaybackPreparation.CONFIRM,20000);
        p.advance(PlaybackPreparation.SCAN,37000);p.observePlayer(57000);
        assertTrue(p.active(59999));assertFalse(p.active(60000));
        p.start(0);p.advance(PlaybackPreparation.SCAN,0);p.observePlayer(25000);
        assertFalse(p.active(25000));
    }
    @Test public void slowPageAndConfirmationStillLeaveRoomForTwoScans() {
        PlaybackPreparation p=new PlaybackPreparation();
        p.start(1000);
        p.advance(PlaybackPreparation.CONFIRM,24000);
        p.advance(PlaybackPreparation.SCAN,43000);
        assertTrue(p.active(47000));
        assertFalse(p.active(61000));
    }
    @Test public void repeatedScansCannotKeepPreparationAlive() {
        PlaybackPreparation p=new PlaybackPreparation();
        p.start(0);p.advance(PlaybackPreparation.SCAN,1000);
        p.advance(PlaybackPreparation.SCAN,24000);
        assertFalse(p.active(25000));
        p.advance(PlaybackPreparation.CONFIRM,26000);
        assertFalse(p.active(26001));
    }
    @Test public void neverReadyAndFailedAttemptsEndUntilExplicitRetry() {
        PlaybackPreparation p=new PlaybackPreparation();
        p.start(0);p.advance(PlaybackPreparation.SCAN,25000);
        assertFalse(p.active(25001));
        p.start(26000);assertTrue(p.active(26001));
        p.stop();assertFalse(p.active(27000));
    }
}
