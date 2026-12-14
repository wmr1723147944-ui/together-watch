package cloud.watchtogethernow.mobile;

import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.LoadControl;
import androidx.media3.exoplayer.upstream.DefaultBandwidthMeter;

/** Evaluated on the playback thread. Never call the application-thread player from here. */
@androidx.annotation.OptIn(markerClass=androidx.media3.common.util.UnstableApi.class)
final class AdaptiveLoadControl extends DefaultLoadControl {
    private final DefaultBandwidthMeter meter;
    volatile int videoBitrate;
    private boolean filled;

    AdaptiveLoadControl(DefaultBandwidthMeter meter) { this.meter = meter; }

    @Override public boolean shouldContinueLoading(LoadControl.Parameters p) {
        int seconds = PlaybackRecovery.targetSeconds(meter.getBitrateEstimate(),videoBitrate,p.playbackSpeed);
        long target = seconds * 1_000_000L;
        if (p.bufferedDurationUs >= target) filled = true;
        else if (p.bufferedDurationUs < target - 5_000_000L) filled = false;
        return super.shouldContinueLoading(p) && !filled;
    }
}
