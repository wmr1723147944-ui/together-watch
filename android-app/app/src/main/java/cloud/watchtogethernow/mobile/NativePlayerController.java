package cloud.watchtogethernow.mobile;

import android.content.Context;
import androidx.media3.common.C;
import androidx.media3.common.ForwardingPlayer;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.HttpDataSource;
import androidx.media3.datasource.ResolvingDataSource;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.PlayerView;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.util.Collections;

/** One local player. The room receives timing only, never its media URI. */
@androidx.annotation.OptIn(markerClass = androidx.media3.common.util.UnstableApi.class)
final class NativePlayerController {
    interface StatusListener { void onStatus(String message); }
    interface FailureListener { void onFailure(PlaybackRecovery.Failure failure, double position); }
    private final Context context;
    private final ComparePlayerView view;
    private final StatusListener listener;
    private ExoPlayer player;
    private JSONArray events = new JSONArray();
    private int session;
    private long appliedCommand;
    private JSONObject pendingState;
    private String error = "";
    private final DanmakuView danmaku;
    private final PlaybackHold hold = new PlaybackHold();
    private final android.view.View previousEpisodeButton, nextEpisodeButton;
    private final FailureListener playbackFailure;
    private final android.os.Handler handler=new android.os.Handler(android.os.Looper.getMainLooper());
    private final PlaybackRecovery recovery = new PlaybackRecovery();
    private Runnable loadTimeout, retryTask;
    private PlaybackRecovery.Failure deferredFailure;
    private boolean suspended;
    private boolean firstFrame;
    private final android.content.SharedPreferences displayPrefs;
    private int enhancement;
    private boolean directOutput;
    private Runnable firstFrameListener = () -> {};

    void setFirstFrameListener(Runnable listener) { firstFrameListener = listener; }

    NativePlayerController(Context context, ComparePlayerView view, StatusListener listener, Runnable previousEpisode, Runnable nextEpisode,
                           FailureListener playbackFailure) {
        this.playbackFailure=playbackFailure;
        this.context = context;
        displayPrefs=context.getSharedPreferences("local-player-display",Context.MODE_PRIVATE);
        enhancement=AnimeEnhancement.index(displayPrefs.getString("enhancement","off"));
        this.view = view;
        this.listener = listener;
        view.setShowFastForwardButton(false);
        view.setShowRewindButton(false);
        // The native playlist has one item: stock Previous seeks to its start.
        // Neither episode button should issue a local playback/seek command.
        view.setShowPreviousButton(false);
        view.setShowNextButton(false);
        previousEpisodeButton=addEpisodeButton(androidx.media3.ui.R.id.exo_prev,R.layout.room_previous_episode,previousEpisode);
        nextEpisodeButton=addEpisodeButton(androidx.media3.ui.R.id.exo_next,R.layout.room_next_episode,nextEpisode);
        setEpisodeControl(false,false);
        danmaku=new DanmakuView(context,()->player==null?0:player.getCurrentPosition()/1000.0,()->{
            if(player==null || view.getResizeMode()==androidx.media3.ui.AspectRatioFrameLayout.RESIZE_MODE_ZOOM)return 0;
            if(view.displayedAspect()>0)return view.displayedAspect();
            androidx.media3.common.VideoSize size=player.getVideoSize();return size.height>0?(double)size.width*size.pixelWidthHeightRatio/size.height:0;
        });
        if(view.getOverlayFrameLayout()!=null)view.getOverlayFrameLayout().addView(danmaku,new android.widget.FrameLayout.LayoutParams(-1,-1));
    }

    void open(String url, PlaybackRequestHeaders.Snapshot headers, double initialPosition, boolean hls) {
        open(url,headers,initialPosition,hls,false);
    }
    void chooseEnhancement() {
        // Report the source track, not the enlarged comparison surface.
        androidx.media3.common.Format track=player==null?null:player.getVideoFormat();
        String info=track!=null && track.width>0 && track.height>0
            ? "片源 "+track.width+" × "+track.height : "暂未读到分辨率";
        if(player!=null)info+="    ·    已缓冲 "+Math.max(0,player.getBufferedPosition()-player.getCurrentPosition())/1000+" 秒";
        android.widget.TextView title=new android.widget.TextView(context);
        int pad=Math.round(context.getResources().getDisplayMetrics().density*20);
        title.setPadding(pad,pad,pad,pad/3);
        title.setTextSize(18);
        title.setText(new android.text.SpannableStringBuilder("本机画质增强 · Anime4K\n")
            .append(info,new android.text.style.RelativeSizeSpan(.74f),android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE));
        new android.app.AlertDialog.Builder(context).setCustomTitle(title)
            .setSingleChoiceItems(AnimeEnhancement.LABELS,enhancement,(dialog,which)->{
                dialog.dismiss();
                enhancement=which;displayPrefs.edit().putString("enhancement",AnimeEnhancement.MODES[which]).apply();
                if(player!=null && !directOutput)applyEnhancement(player);
                else if(directOutput && which!=0)listener.onStatus("当前设备已回退到原画，将在下一集重试增强");
            }).setNegativeButton("关闭面板",null).show();
    }
    private int effectRevision;
    private void applyEnhancement(ExoPlayer current) {
        int choice=enhancement;
        int revision=++effectRevision;
        view.setPair(0,0,0);
        current.setVideoEffects(choice==0?Collections.emptyList():Collections.singletonList(
            new AnimeEnhancement(choice,text->{
                if(player==current && revision==effectRevision){
                    listener.onStatus(text);android.widget.Toast.makeText(context,text,android.widget.Toast.LENGTH_SHORT).show();
                }
            },(axis,w,h)->{if(player==current && revision==effectRevision)view.setPair(axis,w,h);})));
    }
    private void open(String url,PlaybackRequestHeaders.Snapshot headers,double initialPosition,boolean hls,boolean direct) {
        release();
        directOutput=direct;
        session++;
        error = "";
        appliedCommand = 0;
        suspended = false;
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
            .setUserAgent(headers.userAgent).setConnectTimeoutMs(15000).setReadTimeoutMs(15000);
        ResolvingDataSource.Factory data = new ResolvingDataSource.Factory(http,spec -> {
            if (!UrlPolicy.isHttpsWebUrl(spec.uri.toString())) throw new java.io.IOException("Unsupported media destination");
            return spec.withRequestHeaders(headers.forUrl(spec.uri.toString()));
        });
        player = new ExoPlayer.Builder(context, new DefaultRenderersFactory(context).setEnableDecoderFallback(true))
            .setMediaSourceFactory(new DefaultMediaSourceFactory(data)).build();
        ExoPlayer current = player;
        // Media3 needs the effects pipeline registered before prepare, even if initially off.
        if(!direct)applyEnhancement(current);
        watchLoading(current);
        player.addListener(new Player.Listener() {
            @Override public void onRenderedFirstFrame() {
                if (current != player || firstFrame) return;
                firstFrame = true;
                cancelRecoveryTasks(); recovery.ready();
                firstFrameListener.run();
                listener.onStatus("内置播放已就绪 · 下方可聊天和通话");
            }
            @Override public void onPlaybackStateChanged(int state) {
                if (current != player) return;
                if (state == Player.STATE_READY) {
                    cancelRecoveryTasks();
                    recovery.ready();
                    error = ""; deferredFailure = null;
                    if (pendingState != null) apply(pendingState);
                    if (!firstFrame) watchLoading(current);
                    listener.onStatus(firstFrame ? "内置播放已就绪 · 下方可聊天和通话" : "线路已加载，正在确认视频画面…");
                } else if (state == Player.STATE_BUFFERING) {
                    watchLoading(current);
                    listener.onStatus("视频缓冲中…");
                } else if (state == Player.STATE_ENDED) {
                    cancelRecoveryTasks(); recovery.ready();
                }
            }
            @Override public void onPlayerError(PlaybackException exception) {
                if (current != player) return;
                if(!direct && exception.errorCode==PlaybackException.ERROR_CODE_VIDEO_FRAME_PROCESSING_FAILED){
                    handler.post(()->{
                        if(current!=player)return;
                        boolean playing=current.getPlayWhenReady(),wasSuspended=suspended;
                        float volume=current.getVolume(),speed=current.getPlaybackParameters().speed;
                        open(url,headers,current.getCurrentPosition()/1000.0,hls,true);
                        player.setVolume(volume);player.setPlaybackSpeed(speed);
                        if(wasSuspended)pauseLocally();else player.setPlayWhenReady(playing);
                        listener.onStatus("此设备无法启用图像处理，已用原画继续本集");
                    });
                    return;
                }
                // ExoPlayer enters IDLE after this callback. Recover afterwards,
                // and discard callbacks belonging to an old episode/player.
                PlaybackRecovery.Failure failure = describe(exception);
                handler.post(() -> recover(current, failure));
            }
        });
        // UI calls go through this wrapper; remote commands use ExoPlayer
        // directly. This separates user intent from asynchronous media events.
        view.setPlayer(new ForwardingPlayer(player) {
            @Override public void play() { super.play(); event("play"); }
            @Override public void pause() { super.pause(); event("pause"); }
            @Override public void setPlayWhenReady(boolean value) {
                super.setPlayWhenReady(value); event(value ? "play" : "pause");
            }
            @Override public void seekTo(long position) { super.seekTo(position); event("seek"); }
            @Override public void seekTo(int index, long position) { super.seekTo(index, position); event("seek"); }
            @Override public void setPlaybackParameters(PlaybackParameters parameters) {
                super.setPlaybackParameters(parameters); event("speed");
            }
            @Override public void setPlaybackSpeed(float speed) { super.setPlaybackSpeed(speed); event("speed"); }
        });
        MediaItem.Builder item=new MediaItem.Builder().setUri(url);
        if(hls)item.setMimeType(androidx.media3.common.MimeTypes.APPLICATION_M3U8);
        player.setMediaItem(item.build());
        if (Double.isFinite(initialPosition) && initialPosition > 0) player.seekTo((long) (initialPosition * 1000));
        player.prepare();
        // The confirmed room state decides whether to play, including on join.
        listener.onStatus("正在加载内置播放器…");
    }

    boolean isActive() { return player != null; }
    int gestureSession() { return session; }
    boolean gestureToggle(int expected) {
        if(player==null || session!=expected || !firstFrame || suspended || player.getPlayerError()!=null)return false;
        endHold(false);
        boolean ended=player.getPlaybackState()==Player.STATE_ENDED;
        boolean playing=ended || !player.getPlayWhenReady();
        if(ended)player.seekTo(0);
        player.setPlayWhenReady(playing);
        event(playing?"play":"pause"); // One user intent, shared through the existing room sync.
        return true;
    }
    double gesturePosition() { return player==null?0:player.getCurrentPosition()/1000.0; }
    double gestureDuration() { return player==null || player.getDuration()==C.TIME_UNSET?0:Math.max(0,player.getDuration()/1000.0); }
    boolean gestureSeekable() { return player!=null && player.isCommandAvailable(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)
        && player.isCurrentMediaItemSeekable() && !player.isCurrentMediaItemLive() && gestureDuration()>0; }
    float gestureVolume() { return player==null?1:player.getVolume(); }
    void gestureVolume(int expected,double volume) {
        if(player!=null && session==expected && Double.isFinite(volume))player.setVolume((float)PlayerSwipe.clamp(volume,0,1));
    }
    void gestureSeek(int expected,double seconds) {
        if(session!=expected || !gestureSeekable() || !Double.isFinite(seconds))return;
        endHold(false);
        player.seekTo((long)(PlayerSwipe.clamp(seconds,0,gestureDuration())*1000));
        event("seek"); // Same single user intent as dragging the existing seek bar.
    }
    private android.view.View addEpisodeButton(int stockId,int layout,Runnable click) {
        android.view.View stock=view.findViewById(stockId);
        android.view.ViewGroup center=(android.view.ViewGroup)stock.getParent();
        android.view.View button=android.view.LayoutInflater.from(context).inflate(layout,center,false);
        center.addView(button,center.indexOfChild(stock)+1);
        button.setOnClickListener(v->click.run());
        return button;
    }
    void setEpisodeControl(boolean show,boolean enabled) {
        for(android.view.View button : new android.view.View[]{previousEpisodeButton,nextEpisodeButton}) {
            button.setVisibility(show?android.view.View.VISIBLE:android.view.View.GONE);
            button.setEnabled(enabled);
            button.setAlpha(enabled?1f:.35f);
        }
    }
    boolean beginHold() {
        if (player == null || !player.isPlaying() || pendingState != null || events.length() > 0) return false;
        if (!hold.begin(player.getCurrentPosition()/1000.0, player.getPlaybackParameters().speed)) return false;
        player.setPlaybackSpeed((float)hold.boosted);
        return true;
    }
    void endHold(boolean commit) {
        if (!hold.active || player == null) { hold.reset(); return; }
        double roomTime=hold.roomTime(player.getCurrentPosition()/1000.0), speed=hold.speed;
        hold.reset();
        player.setPlaybackSpeed((float)speed);
        if (commit) event("seek");
        else player.seekTo((long)(roomTime*1000));
    }
    void overlay(JSONObject packet) { danmaku.update(packet); }
    void pauseLocally() {
        suspended = true;
        cancelRecoveryTasks(); recovery.ready();
        endHold(false);
        pendingState = null;
        events = new JSONArray();
        if (player != null) player.pause();
    }
    void resumeLoading() {
        suspended = false;
        if (player == null) return;
        if (deferredFailure != null) recover(player, deferredFailure);
        else if (player.getPlayerError() != null) recover(player, describe(player.getPlayerError()));
        else if (player.getPlaybackState() == Player.STATE_BUFFERING) watchLoading(player);
    }
    private void event(String type) {
        if (player == null) return;
        // Accessibility / external player controls can interrupt a finger hold.
        // Never report its temporary rate as the room's permanent speed.
        if (hold.active) endHold(false);
        pendingState = null;
        if (events.length() >= 16) events = new JSONArray();
        JSONObject event = new JSONObject();
        put(event, "type", type); put(event, "time", player.getCurrentPosition() / 1000.0);
        put(event, "speed", player.getPlaybackParameters().speed);
        events.put(event);
    }

    JSONObject sample() {
        JSONObject result = new JSONObject();
        put(result, "active", player != null);
        put(result, "session", session);
        if (player == null) return result;
        if (hold.active && !player.isPlaying()) endHold(player.getPlaybackState() == Player.STATE_ENDED);
        double actualTime = player.getCurrentPosition()/1000.0;
        put(result, "time", hold.roomTime(actualTime));
        put(result, "holding", hold.active);
        put(result, "visualTime", actualTime);
        put(result, "visualSpeed", player.getPlaybackParameters().speed);
        long duration = player.getDuration();
        put(result, "duration", duration == C.TIME_UNSET ? 0 : Math.max(0, duration) / 1000.0);
        put(result, "speed", hold.active ? hold.speed : player.getPlaybackParameters().speed);
        put(result, "playing", player.getPlayWhenReady() && player.getPlaybackState() != Player.STATE_ENDED);
        put(result, "ready", firstFrame && (player.getPlaybackState() == Player.STATE_READY || player.getPlaybackState() == Player.STATE_ENDED));
        put(result, "seeking", pendingState != null);
        put(result, "appliedCommand", appliedCommand);
        put(result, "error", error);
        put(result, "events", events);
        events = new JSONArray();
        return result;
    }

    void apply(JSONObject command) {
        if (suspended || player == null || command.optInt("session", -1) != session) return;
        if ("volume".equals(command.optString("type"))) {
            player.setVolume((float) Math.max(0, Math.min(1, command.optDouble("value", 1))));
            return;
        }
        if (!"state".equals(command.optString("type"))) return;
        long id = command.optLong("id");
        if (id < appliedCommand) return;
        endHold(false);
        if (player.getPlaybackState() != Player.STATE_READY && player.getPlaybackState() != Player.STATE_ENDED) {
            pendingState = command;
            return;
        }
        pendingState = null;
        double speed = command.optDouble("speed", 1);
        double time = command.optDouble("time", 0);
        if (!Double.isFinite(time) || !Double.isFinite(speed) || time < 0) return;
        boolean playing = command.optBoolean("playing");
        if (playing) time += Math.max(0, Math.min(15, (System.currentTimeMillis() - command.optDouble("issuedAt", System.currentTimeMillis())) / 1000)) * speed;
        if (command.optBoolean("seek")) {
            long duration = player.getDuration();
            long position = (long) (time * 1000);
            if (duration != C.TIME_UNSET) position = Math.min(position, duration);
            player.seekTo(Math.max(0, position));
        }
        player.setPlaybackSpeed((float) Math.max(0.25, Math.min(4, speed)));
        player.setPlayWhenReady(playing);
        appliedCommand = id;
    }

    private static PlaybackRecovery.Failure describe(PlaybackException exception) {
        int status = 0;
        Throwable cause = exception;
        for (int i=0; cause!=null && i<12; i++, cause=cause.getCause()) {
            if (cause instanceof HttpDataSource.InvalidResponseCodeException) {
                status=((HttpDataSource.InvalidResponseCodeException)cause).responseCode; break;
            }
        }
        // Never display exception messages: they can contain signed media URLs.
        return new PlaybackRecovery.Failure(exception.errorCode, status);
    }
    private void watchLoading(ExoPlayer expected) {
        if (suspended || expected != player || loadTimeout != null || retryTask != null) return;
        long now=android.os.SystemClock.elapsedRealtime();
        recovery.loading(now);
        loadTimeout=()->{
            loadTimeout=null;
            if (expected!=player || suspended) return;
            if (recovery.expired(android.os.SystemClock.elapsedRealtime()))
                recover(expected,new PlaybackRecovery.Failure(PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT,0));
        };
        handler.postDelayed(loadTimeout,recovery.remaining(now));
    }
    private void cancelRecoveryTasks() {
        if (loadTimeout!=null) handler.removeCallbacks(loadTimeout);
        if (retryTask!=null) handler.removeCallbacks(retryTask);
        loadTimeout=null; retryTask=null;
    }
    private void recover(ExoPlayer expected, PlaybackRecovery.Failure failure) {
        if (player!=expected || retryTask!=null) return;
        cancelRecoveryTasks();
        deferredFailure=failure;
        error=failure.message();
        if (suspended) return;
        endHold(false);
        long delay=recovery.retryDelay(failure);
        if (delay>=0) {
            listener.onStatus("线路加载中断，正在自动重试… " + error);
            retryTask=()->{
                retryTask=null;
                if (player!=expected || suspended) return;
                deferredFailure=null;
                // stop/prepare retains media, position, play intent, room session
                // and pending room commands; never creates a seek/play event.
                expected.stop();
                watchLoading(expected);
                expected.prepare();
            };
            handler.postDelayed(retryTask,delay);
        } else {
            double position=Math.max(0,expected.getCurrentPosition()/1000.0);
            release();
            playbackFailure.onFailure(failure,position);
        }
    }
    void release() {
        ++effectRevision;view.setPair(0,0,0);
        firstFrame = false;
        cancelRecoveryTasks(); recovery.reset(); deferredFailure=null;
        hold.reset();
        danmaku.update(null);
        pendingState = null;
        events = new JSONArray();
        view.setPlayer(null);
        if (player != null) { ExoPlayer previous = player; player = null; previous.release(); }
    }
    private static void put(JSONObject object, String key, Object value) {
        try { object.put(key, value); } catch (JSONException ignored) { }
    }
}
