package cloud.watchtogethernow.mobile;

import static org.junit.Assert.*;
import org.junit.Test;

public class PlaybackPreparationTest {
    @Test public void compatiblePlaybackStillAcceptsLateMediaButOnlyForThisDocument(){
        PlaybackPreparation p=new PlaybackPreparation();
        p.start(100);p.stop();p.assist(8,5000);
        assertFalse(p.active(7000));
        assertFalse(p.assisting(8,100000));
        assertTrue(p.wantsReturn(8));
        assertFalse(p.advancing(8,"manifest",true,95));
        assertFalse(p.advancing(8,"manifest",true,95));
        assertTrue(p.advancing(8,"manifest",true,97));
        assertFalse(p.advancing(9,"manifest",true,98));
        p.cancelAssist();
        assertFalse(p.wantsReturn(8));
        assertFalse(p.advancing(8,"manifest",true,99));
    }
    @Test public void pausedPreloadSeekAndChangedPlayerNeedFreshProgress(){
        PlaybackPreparation p=new PlaybackPreparation();p.assist(2,0);
        assertFalse(p.advancing(2,"intro",true,16));
        assertFalse(p.advancing(2,"main",true,20));
        assertFalse(p.advancing(2,"main",true,10));
        assertFalse(p.advancing(2,"main",false,11));
        assertFalse(p.advancing(2,"main",true,12));
        assertTrue(p.advancing(2,"main",true,13));
        p.resetSample();
        assertFalse(p.advancing(2,"main",true,15));
        p.start(30000);
        assertFalse(p.advancing(2,"main",true,16));
    }
    @Test public void automaticallyAssistOnlyAfterScanningAndNeverStealAnActiveHandoff(){
        PlaybackPreparation p=new PlaybackPreparation();
        p.start(0);p.advance(PlaybackPreparation.CONFIRM,300);
        assertFalse(p.shouldAssist(7000,false));
        p.advance(PlaybackPreparation.SCAN,8000);
        assertFalse(p.shouldAssist(13999,false));
        assertTrue(p.shouldAssist(14000,false));
        assertFalse(p.shouldAssist(14000,true));
        assertTrue(p.shouldAssist(22000,true));
        p.assist(11,22000);
        assertFalse(p.shouldAssist(23000,false));
        assertTrue(p.assisting(11,23000));
        assertFalse(p.assisting(12,23000));
        p.start(24000);p.advance(PlaybackPreparation.SCAN,25000);
        assertFalse(p.shouldAssist(50000,false));
    }
    @Test public void manualModeAndOtherPagesNeverInheritAssistedStart(){
        PlaybackPreparation p=new PlaybackPreparation();
        p.start(0);assertFalse(p.assisting(3,1000));
        p.assist(3,8000);
        assertTrue(p.assisting(3,97999));assertFalse(p.assisting(3,98000));
        assertFalse(p.assisting(4,10000));
        p.cancelAssist();assertFalse(p.assisting(3,10000));
        p.assist(4,11000);p.start(13000);assertFalse(p.assisting(4,14000));
    }
    @Test public void offerAssistedStartOnlyAfterSixSecondsOfActualScanning(){
        PlaybackPreparation p=new PlaybackPreparation();
        p.start(0);p.advance(PlaybackPreparation.CONFIRM,15000);
        assertFalse(p.needsHelp(20000));
        p.advance(PlaybackPreparation.SCAN,24000);
        p.advance(PlaybackPreparation.SCAN,29000);
        assertFalse(p.needsHelp(29999));assertTrue(p.needsHelp(30000));
        assertTrue(p.needsHelp(60000));
        p.start(62000);assertFalse(p.needsHelp(62000));
    }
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
