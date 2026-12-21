package cloud.watchtogethernow.mobile;
import cloud.watchtogethernow.peer.Episode;
import cloud.watchtogethernow.peer.PeerStream;
import cloud.watchtogethernow.peer.PeerSearch;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Message;
import android.os.Build;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.ViewConfiguration;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;
import org.json.JSONArray;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@androidx.annotation.OptIn(markerClass = androidx.media3.common.util.UnstableApi.class)
public final class MainActivity extends ComponentActivity {
    private static final String PREFS = "together_watch_mobile";
    private static final String SERVER_ORIGIN = BuildConfig.SERVER_ORIGIN;
    private static final String SERVER_HOST = Uri.parse(SERVER_ORIGIN).getHost();
    private static final String HELPER_URL = SERVER_ORIGIN + "/static/js/bookmarklet.js";
    private static final int REQUEST_MICROPHONE = 4102;
    private static final int MAX_HELPER_BYTES = 512 * 1024;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService networkExecutor = Executors.newSingleThreadExecutor();
    // A slow room request or its cancellation must not discard a queued flush.
    private final ExecutorService cookieWrites = Executors.newSingleThreadExecutor();
    private static final String KEEP_VERIFICATION = "keep_verification";
    private String verificationChoice = "";

    private SharedPreferences preferences;
    private PeerStream peerStream;
    private PeerSites peerSites;
    private boolean peerTried, peerReload, peerDecoded, peerPrompt;
    private ScrollView setupPanel;
    private View mainContent;
    private View browserToolbar;
    private TextView statusText;
    private EditText nicknameInput;
    private EditText roomInput;
    private EditText videoUrlInput;
    private CheckBox consentCheck;
    private LinearLayout webContainer;
    private FrameLayout videoContainer;
    private FrameLayout roomContainer;
    private ComparePlayerView nativePlayerView;
    private NativePlayerController nativePlayer;
    private View playbackGate;
    private String requestedPageUrl="";
    private final PlaybackPreparation preparation=new PlaybackPreparation();
    private final PlaybackRecovery.PageRefresh playbackRefresh=new PlaybackRecovery.PageRefresh();
    private final NativeHandoff webHandoff = new NativeHandoff();
    private String handoffUrl="", failedHandoffUrl="";
    private final PlaybackRequestHeaders playbackHeaders = new PlaybackRequestHeaders();
    private String handoffScript = "";
    private String lineRescue="", sourceFallback="";
    private final java.util.Set<String> attemptedPaths=new java.util.LinkedHashSet<>();
    private long lineProbeAt;
    private int rescuedPage=-1, webReadyPage=-1;
    private ProgramPolicy.Selection roomSelection;
    private String pictureScript = "";
    private double recoveryPosition=-1;
    private final Runnable prepareTick=this::prepareBuiltin;
    private boolean resolverPageReady;
    private int confirmingPage=-1;
    private String preparationFailure="";
    private String scanDiagnostic="";
    private int readyWebSamples;
    private final LinkedHashMap<String, JSONObject> mediaCandidates = new LinkedHashMap<>();
    private String discoveryScript = "";
    private String episodeMediaGuardScript = "";
    private int nativeHandoffPage=-1;
    private int nativeHandoffToken;
    private String catalogueBackScript = "";
    private String sourcePageUrl = "";
    private boolean preferWebThisPage;
    private boolean roomSurface;
    private boolean retriedSurface;
    private String surfaceScript="";
    private boolean sessionActive;
    private boolean destroyed;
    private boolean nativeFullscreen;
    private PlayerControls playerControls;
    private int orientationBeforeFullscreen = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;
    private LinearLayout fullscreenControls;
    private TextView holdSpeedHint;
    private boolean touchCandidate, holdRequested, holdGestureActive, holdNativeMode, webHoldEligible;
    private boolean playerTouchConsumed, holdObserved;
    private float holdX, holdY, holdNx, holdNy;
    private long holdDownTime;
    private int holdToken;
    private View holdTouchTarget;
    private final PlayerSwipe playerSwipe=new PlayerSwipe();
    private final PlayerDoubleTap playerDoubleTap=new PlayerDoubleTap();
    private boolean doubleTapEligible;
    private int doubleTapSession;
    private TextView swipeHint;
    private float swipeOriginX,swipeOriginY,swipeBrightnessBefore;
    private float brightnessBeforeSwipes=Float.NaN;
    private int localVolumeRevision;
    private final Runnable hideFullscreenUi = () -> {
        if (fullscreenControls != null) fullscreenControls.setVisibility(View.GONE);
        if (playerControls != null) playerControls.hide();
    };
    private final Runnable startPlayerHold = this::startPlayerHold;
    private long lastDiscovery;
    private int discoveryPage=-1;
    private int discoveryToken;
    private boolean protectedPage;
    private boolean foreground = true;
    private int bridgeGeneration;
    private int bridgeMisses;
    private int activeCandidateCount;
    private String lastActiveCandidate = "";
    private FrameLayout popupContainer;
    private FrameLayout fullscreenContainer;

    private WebView videoWebView;
    // Keep the catalogue and at most one original-site finder separate from
    // playback. Replacing a video must not discard search/episode history.
    private WebView catalogWebView, originalFinderWebView;
    private CatalogMetadataController catalogMetadata;
    private CatalogMetadataController.Tabs metadataTabs;
    private boolean originalFinderActive, backPending;
    private WebView roomWebView;
    private RoomPageController roomPage;
    private WebView companionWebView;
    private WebView routingPopup;
    private PermissionRequest pendingAudioPermission;
    private OnBackPressedCallback navigationBack;
    private FullscreenBackGuard fullscreenBack;
    private View fullscreenView;
    private DanmakuView webFullscreenDanmaku;
    private JSONObject lastDanmakuPacket;
    private double danmakuTime,danmakuSpeed=1;
    private long danmakuSampleAt;
    private boolean danmakuPlaying;
    private WebChromeClient.CustomViewCallback fullscreenCallback;

    private String activeRoom = "";
    private String activeNickname = "";
    private boolean finding, requestBusy, awaitingEpisode, videoLoading;
    private EpisodePickerController episodePicker;
    private final EpisodeDirectoryCache episodeDirectories=new EpisodeDirectoryCache();
    private ClientUpdateController clientUpdates;
    private int flowGeneration;
    private long programRevision, appliedProgramRevision, episodeStarted;
    private boolean localSource;
    private ProgramPolicy.Selection programSelection;
    private String ownerKey = "";
    private String playerAgent = "", webSyncScript = "", catalogScript = "", pageLayoutScript = "";
    private JSONObject currentHistoryContext, nativeHistoryContext;
    private int historyContextPage = -1;
    private long nativeHistoryProbeAt;
    private String playerBridgeNotice = "";
    private volatile int videoPageGeneration = 0;
    private ProgramPolicy.Selection pendingSetupSelection = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);
        preferences = getSharedPreferences(PREFS, MODE_PRIVATE);
        bindViews();
        createWebViews();
        restoreInputs();
        bindActions();
        clientUpdates=new ClientUpdateController(this,SERVER_ORIGIN,()->sessionActive,()->foreground);
        showFinder();
        if (Intent.ACTION_SEND.equals(getIntent().getAction())) {
            showSetup();readSharedText(getIntent());
            if(!videoUrlInput.getText().toString().isEmpty())setEntryAdvanced(true);
        }
    }

    private void bindViews() {
        setupPanel = findViewById(R.id.setupPanel);
        mainContent = findViewById(R.id.mainContent);
        browserToolbar = findViewById(R.id.browserToolbar);
        statusText = findViewById(R.id.statusText);
        nicknameInput = findViewById(R.id.nicknameInput);
        roomInput = findViewById(R.id.roomInput);
        videoUrlInput = findViewById(R.id.videoUrlInput);
        consentCheck = findViewById(R.id.consentCheck);
        webContainer = findViewById(R.id.webContainer);
        videoContainer = findViewById(R.id.videoContainer);
        roomContainer = findViewById(R.id.roomContainer);
        popupContainer = findViewById(R.id.popupContainer);
        fullscreenContainer = findViewById(R.id.fullscreenContainer);
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void createWebViews() {
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);

        videoWebView = new WebView(this);
        configureWebView(videoWebView, true);
        videoWebView.setWebViewClient(new VideoPageClient());
        videoWebView.setWebChromeClient(new VideoChromeClient());
        String bindings = readAsset("media-bindings.js");
        String discovery=readAsset("media-discovery.js"),frames=readAsset("frame-evidence.js");
        playerAgent = readAsset("danmaku-overlay.js") + "\n" + readAsset("player-agent.js");
        surfaceScript=WebPlayerScripts.surface(readAsset("room-surface.js"),playerAgent);
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            // Embedded player origins vary. The script itself restricts execution
            // to supported HTTPS sites and their direct children. No native API.
            if(!frames.isEmpty() && !discovery.isEmpty())
                WebViewCompat.addDocumentStartJavaScript(videoWebView,WebPlayerScripts.frameSetup(frames,bindings,discovery)+surfaceScript,java.util.Set.of("*"));
        }

        catalogWebView = new WebView(this);
        configureWebView(catalogWebView, true);
        catalogWebView.setWebViewClient(new FinderPageClient(true));
        catalogWebView.setWebChromeClient(new VideoChromeClient());
        catalogWebView.setVisibility(View.GONE);

        roomWebView = new WebView(this);
        configureWebView(roomWebView, false);
        roomWebView.setWebChromeClient(new RoomChromeClient());

        FrameLayout.LayoutParams match = new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        );
        videoContainer.addView(videoWebView, match);
        playbackGate=getLayoutInflater().inflate(R.layout.playback_gate,videoContainer,false);
        videoContainer.addView(playbackGate,new FrameLayout.LayoutParams(-1,-1));
        playbackGate.findViewById(R.id.gateOriginal).setOnClickListener(v->{
            boolean assist=canReturnFromGate();
            returnToWeb();
            if(assist)watchForNative();
        });
        playbackGate.findViewById(R.id.gateChange).setOnClickListener(v->{if(guestSources())showCurrentEpisodes();else showFinder();});
        playbackGate.findViewById(R.id.gateChoices).setOnClickListener(v->choosePlayback());
        playbackGate.findViewById(R.id.gateRetry).setOnClickListener(v->retryCurrentProgram());
        playbackGate.findViewById(R.id.gateExitFull).setOnClickListener(v->showVideoTab());
        videoContainer.addView(catalogWebView, new FrameLayout.LayoutParams(-1, -1));
        nativePlayerView = new ComparePlayerView(this);
        nativePlayerView.setVisibility(View.GONE);
        nativePlayerView.setKeepScreenOn(true);
        videoContainer.addView(nativePlayerView, new FrameLayout.LayoutParams(-1, -1));
        nativePlayer = new NativePlayerController(this, nativePlayerView, this::setStatus,
            (failure,position)->{
            if(destroyed || !sessionActive)return;
            finishPlayerHold(false);
            recoveryPosition=position;
            if(peerStream!=null){peerFailed(peerStream);return;}
            if(webHandoff.fromPlayingWeb(videoPageGeneration,programRevision) && foreground && !finding && currentProgramPage()){
                // The old decoder may have stopped or changed episode. Restore
                // it muted behind the gate, then verify the actual video again.
                failedHandoffUrl=handoffUrl;
                webHandoff.clear();
                exitNativeFullscreen();
                nativePlayerView.setVisibility(View.GONE);
                videoWebView.setVisibility(View.VISIBLE);
                videoWebView.evaluateJavascript(handoffScript+"('resume')",null);
                retryCurrentSurface();
                updateRoomControls();
                setStatus("正在确认本集的兼容播放画面…");
                return;
            }
            boolean exact=!finding && !awaitingEpisode && !protectedPage && programSelection!=null
                && programSelection.exact() && programSelection.page.equals(requestedPageUrl);
            if(!webHandoff.matches(videoPageGeneration,programRevision) && foreground && playbackRefresh.claim(failure,exact,exact?programSelection.source:"")) {
                openProgramPage(requestedPageUrl,true);
                setStatus("视频地址已失效或被拒绝，正在重新读取本集线路（仅重试一次）…");
                return;
            }
            String message=failure.message();
            preparationFailure=message;preparation.stop();
            nativePlayerView.setVisibility(View.GONE);updateRoomControls();setStatus(message);
        });
        nativePlayer.setFirstFrameListener(this::completeNativeHandoff);
        nativePlayer.setEndedListener(()->{
            if(!destroyed && !episodePicker.isOpen())stepRoomEpisode(EpisodePickerController.Step.NEXT);
        });
        playerControls=new PlayerControls(nativePlayerView,nativePlayer,new PlayerControls.Actions(){
            @Override public void fullscreen(boolean fullscreen) {
                if(roomSurface){
                    if(fullscreen)enterWebFullscreen();else hideFullscreenVideo();
                    return;
                }
                FullscreenRequest.apply(fullscreen,nativeFullscreen,MainActivity.this::enterNativeFullscreen,MainActivity.this::exitNativeFullscreen);
            }
            @Override public void webEnhancement(){chooseEnhancement();}
            @Override public void refreshOverlay(){
                if(webFullscreenDanmaku!=null)webFullscreenDanmaku.setVisibility(nativePlayer.danmakuEnabled()?View.VISIBLE:View.GONE);
            }
            @Override public void step(EpisodePickerController.Step step) { stepRoomEpisode(step); }
            @Override public void episodes() { showCurrentEpisodes(); }
            @Override public void send(String text) { sendPlayerDanmaku(text); }
        });
        nativePlayerView.installControls(playerControls);
        nativePlayer.setPlayerListener(playerControls::bind);
        roomContainer.addView(roomWebView, new FrameLayout.LayoutParams(-1, -1));
        roomPage=new RoomPageController(this,roomWebView,roomContainer,SERVER_ORIGIN,this::restartBridge,
            ()->{cancelPendingMicrophone();appliedProgramRevision=0;++bridgeGeneration;},this::openExternal);
        if (!discovery.isEmpty()) discoveryScript = WebPlayerScripts.discovery(bindings,discovery);
        else setStatus("资源识别组件不可用，仍可使用网页播放");
        handoffScript = readAsset("media-handoff.js");
        lineRescue=readAsset("line-rescue.js");
        sourceFallback=readAsset("source-fallback.js");
        pictureScript = readAsset("web-picture.js");
        webSyncScript = readAsset("android-web-sync.js");
        catalogScript = readAsset("catalog-adapters.js");
        catalogueBackScript = readAsset("catalog-back.js");
        pageLayoutScript = readAsset("android-page-layout.js");
        verificationChoice = readAsset("verification-choice.js");
        metadataTabs=new CatalogMetadataController.Tabs(readAsset("verification-focus.js"));
        catalogMetadata = new CatalogMetadataController(this,catalogWebView,videoContainer,catalogScript,
            readAsset("catalog-metadata-bridge.js"),SERVER_ORIGIN,
            () -> foreground && finding && !originalFinderActive,
            view -> configureWebView(view,false),cookieWrites,metadataTabs);
        catalogMetadata.useDirectories(episodeDirectories,false);
        episodeMediaGuardScript=readAsset("episode-media-guard.js");
        episodePicker=new EpisodePickerController(this,SERVER_ORIGIN,catalogScript,readAsset("catalog-metadata-bridge.js"),readAsset("next-episode.js"),
            ()->foreground,view->configureWebView(view,false),this::chooseSelection,this::reportError,cookieWrites,()->videoWebView,episodeDirectories,metadataTabs);
        arrangePanels();
    }

    private String readAsset(String name) {
        try (InputStream input=getAssets().open(name); ByteArrayOutputStream output=new ByteArrayOutputStream()) {
            byte[] buffer=new byte[4096];int count;
            while((count=input.read(buffer))!=-1) {if(output.size()+count>MAX_HELPER_BYTES)return "";output.write(buffer,0,count);}
            return new String(output.toByteArray(),StandardCharsets.UTF_8);
        } catch(IOException error) {return "";}
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebView(WebView webView, boolean supportsCompanionPopup) {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSafeBrowsingEnabled(true);
        settings.setSupportMultipleWindows(supportsCompanionPopup);
        settings.setJavaScriptCanOpenWindowsAutomatically(supportsCompanionPopup);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, true);
    }

    private void restoreInputs() {
        nicknameInput.setText(preferences.getString("nickname", "观影成员"));
        // Do not silently rejoin yesterday's room or override a new invitation.
        roomInput.setText("");
        videoUrlInput.setText(preferences.getString("video_url", ""));
        consentCheck.setChecked(preferences.getBoolean("consent", false));
    }

    private void bindActions() {
        navigationBack = new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() { handleBackNavigation(); }
        };
        getOnBackPressedDispatcher().addCallback(this, navigationBack);
        fullscreenBack=new FullscreenBackGuard(FullscreenBackPlatform.create(this),this::handleFullscreenBack);
        findViewById(R.id.openVideoButton).setOnClickListener(view -> startSession());
        findViewById(R.id.previousButton).setOnClickListener(view -> handleBackNavigation());
        findViewById(R.id.setupBackButton).setOnClickListener(view -> showPreviousFinder());
        findViewById(R.id.moreButton).setOnClickListener(view -> showRoomMenu());
        findViewById(R.id.finderCatalogButton).setOnClickListener(view -> showFinder());
        findViewById(R.id.termsButton).setOnClickListener(view -> openExternal(SERVER_ORIGIN + "/terms"));
        findViewById(R.id.privacyButton).setOnClickListener(view -> openExternal(SERVER_ORIGIN + "/privacy"));
        findViewById(R.id.sampleButton).setOnClickListener(view -> chooseSample());
        findViewById(R.id.entryAdvancedButton).setOnClickListener(view ->
            setEntryAdvanced(videoUrlInput.getVisibility()!=View.VISIBLE));
        findViewById(R.id.findAgainButton).setOnClickListener(view -> showCurrentEpisodes());
        findViewById(R.id.pickPageButton).setOnClickListener(view -> chooseCurrentPage());
        findViewById(R.id.fullscreenButton).setOnClickListener(view -> {
            showVideoTab();
            if (nativePlayer.isActive()) enterNativeFullscreen();
            else enterWebFullscreen();
        });
        findViewById(R.id.inviteButton).setOnClickListener(view -> inviteFriends());
    }

    private void inviteFriends() {
        if(!sessionActive)return;
        String link=SERVER_ORIGIN+"/room/"+Uri.encode(activeRoom);
        new AlertDialog.Builder(this).setTitle("房间号："+activeRoom)
            .setItems(new String[]{"复制房间号", "复制邀请链接", "分享邀请"},(dialog,which)->{
                if(which<2) {
                    ClipboardManager clipboard=(ClipboardManager)getSystemService(CLIPBOARD_SERVICE);
                    if(clipboard!=null)clipboard.setPrimaryClip(ClipData.newPlainText("一起看邀请",which==0?activeRoom:link));
                    Toast.makeText(this,"已复制，请让朋友粘贴到房间号输入框",Toast.LENGTH_LONG).show();
                } else {
                    Intent invite=new Intent(Intent.ACTION_SEND).setType("text/plain");
                    invite.putExtra(Intent.EXTRA_TEXT,"来一起看："+link);
                    startActivity(Intent.createChooser(invite,"邀请朋友"));
                }
            }).setNegativeButton("关闭",null).show();
    }

    private void showRoomMenu() {
        List<String> labels=new ArrayList<>();List<Runnable> actions=new ArrayList<>();
        labels.add("P2P 优先 · "+(preferences.getBoolean("peerMode",false)?"已开启":"已关闭"));
        actions.add(this::choosePeerMode);
        if(sessionActive && !finding && nativePlayer.isActive() && videoContainer.getVisibility()==View.VISIBLE) {
            labels.add("进入全屏");actions.add(this::enterNativeFullscreen);
        }
        labels.add(clientUpdates.hasUpdate()?"发现新版本 · 查看更新":"检查更新 · "+BuildConfig.VERSION_NAME);actions.add(()->clientUpdates.check(true));
        if(sessionActive) {
            if(programRevision==0 || !ownerKey.isEmpty()) {labels.add("换一部影片");actions.add(this::showFinder);}
            labels.add(finding?"回到播放":videoContainer.getVisibility()==View.VISIBLE?"只看聊天与语音":"恢复同屏观看");
            actions.add(finding?this::resumePlayback:videoContainer.getVisibility()==View.VISIBLE?this::showRoomTab:this::showVideoTab);
            if(!finding) {
                labels.add("画质增强 · "+AnimeEnhancement.LABELS[nativePlayer.enhancement()].split(" · ")[0]);actions.add(this::chooseEnhancement);
                labels.add("播放方式与故障处理");actions.add(this::choosePlayback);
                if(!nativePlayer.isActive()){labels.add("核对当前集数 / 重新连接同步");actions.add(this::chooseCurrentPage);}
            }
        }
        if(finding && originalFinderActive && originalFinderWebView!=null) {
            labels.add("返回搜索结果");actions.add(this::showFinder);
            labels.add("刷新原站页面");actions.add(()->originalFinderWebView.reload());
        }
        labels.add(sessionActive?"离开房间":"加入朋友房间");
        actions.add(()->{
            if(!sessionActive){showSetup();return;}
            new AlertDialog.Builder(this).setTitle("离开当前房间？")
                .setMessage("将断开本机的同步和通话。刚才的搜索仍会保留。")
                .setNegativeButton("继续观看",null).setPositiveButton("离开房间",(dialog,which)->{showSetup();showFinder();}).show();
        });
        new AlertDialog.Builder(this).setTitle("更多操作")
            .setItems(labels.toArray(new String[0]),(dialog,index)->actions.get(index).run())
            .setNegativeButton("关闭",null).show();
    }

    private void updateEpisodeControls() {
        boolean owner=sessionActive && !finding && !ownerKey.isEmpty();
        if(playerControls!=null)playerControls.setEpisodes(owner && EpisodePickerController.supported(programSelection),
            owner || guestSources() || (sessionActive && !finding && programRevision==0),!requestBusy);
    }

    private void updatePlayerTitle() {
        JSONObject context=roomSurface?currentHistoryContext:nativeHistoryContext;
        String title=context==null?"":context.optString("title");
        String episode=context==null?"":context.optString("label");
        String caption=PlayerChrome.title(title,episode);
        playerControls.setTitle(caption);
        ((TextView)findViewById(R.id.navigationTitle)).setText(caption);
    }
    private void updateRoomControls() {
        updateEpisodeControls();
        updatePlaybackGate();
        updateCatalogChrome();
        boolean watching=sessionActive && !finding;
        browserToolbar.setVisibility(watching?View.VISIBLE:View.GONE);
        boolean nativeVideo=watching && (nativePlayer.isActive() || roomSurface) && videoContainer.getVisibility()==View.VISIBLE;
        if(roomSurface){
            playerControls.setVisibility(watching && playerControls.surface()!=null && playerControls.surface().active()?View.VISIBLE:View.GONE);
            if(webFullscreenDanmaku!=null)
                webFullscreenDanmaku.setVisibility(watching && nativePlayer.danmakuEnabled()?View.VISIBLE:View.GONE);
        }
        TextView heading=findViewById(R.id.navigationTitle);
        heading.setVisibility(watching && !nativeVideo?View.GONE:View.VISIBLE);
        if(nativeVideo)updatePlayerTitle();else heading.setText("一起看");
        LinearLayout.LayoutParams toolbar=(LinearLayout.LayoutParams)browserToolbar.getLayoutParams();
        toolbar.width=nativeVideo?dp(92):0;
        toolbar.weight=nativeVideo?0:1;
        browserToolbar.setLayoutParams(toolbar);
        findViewById(R.id.findAgainButton).setVisibility(nativeVideo?View.GONE:View.VISIBLE);
        findViewById(R.id.fullscreenButton).setVisibility(nativeVideo?View.GONE:View.VISIBLE);
        if(watching)updatePlaybackStatus();
        findViewById(R.id.finderToolbar).setVisibility(finding && originalFinderActive?View.VISIBLE:View.GONE);
        findViewById(R.id.moreButton).setVisibility(sessionActive || originalFinderActive?View.VISIBLE:View.GONE);
        boolean canChoose=!sessionActive || programRevision==0 || !ownerKey.isEmpty();
        findViewById(R.id.findAgainButton).setEnabled(canChoose || guestSources());
        ((Button)findViewById(R.id.findAgainButton)).setText(guestSources()?"换源":"选集换源");
        findViewById(R.id.findAgainButton).setTooltipText(guestSources()?"只更换我这边的播放来源":"在当前房间选集或更换来源");
        findViewById(R.id.pickPageButton).setEnabled(canChoose);
        ((Button)findViewById(R.id.pickPageButton)).setText(sessionActive?"确认并切换到这一集":"选好这集，开始一起看");
    }

    @SuppressWarnings("deprecation")
    private void updateCatalogChrome() {
        boolean catalogue=finding && !originalFinderActive;
        // The web catalogue owns its compact search/header and bottom tabs.
        // Keep native Back / More while changing films in an existing room.
        findViewById(R.id.navigationToolbar).setVisibility(catalogue && !sessionActive?View.GONE:View.VISIBLE);
        int background=catalogue?0xFFFFFFFF:sessionActive && !finding?0xFF211D28:getColor(R.color.background);
        int text=catalogue?0xFF424956:getColor(R.color.text_primary);
        findViewById(R.id.root).setBackgroundColor(background);
        ((Button)findViewById(R.id.previousButton)).setTextColor(text);
        ((Button)findViewById(R.id.moreButton)).setTextColor(text);
        ViewGroup header=findViewById(R.id.navigationToolbar);
        for(int i=0;i<header.getChildCount();i++) if(header.getChildAt(i) instanceof TextView)
            ((TextView)header.getChildAt(i)).setTextColor(text);
        getWindow().setStatusBarColor(background);
        getWindow().setNavigationBarColor(background);
        WindowInsetsControllerCompat bars=WindowCompat.getInsetsController(getWindow(),getWindow().getDecorView());
        bars.setAppearanceLightStatusBars(catalogue);
        bars.setAppearanceLightNavigationBars(catalogue);
    }

    private void startSession() {
        if(requestBusy || !validateIdentity()) return;
        String room = UrlPolicy.extractRoom(roomInput.getText().toString(), SERVER_HOST);
        String videoUrl = UrlPolicy.extractFirstHttpsUrl(videoUrlInput.getText().toString());
        if(!roomInput.getText().toString().trim().isEmpty()) {
            if(room.isEmpty()) {showInputError(roomInput,"请粘贴房主复制的完整房间号或邀请链接");return;}
            final String requestedRoom=room;
            requestProgram("/api/watch-rooms/"+Uri.encode(room)+"/program","GET",null,"", data -> {
                if(data.optBoolean("legacy")) {
                    if(requestedRoom.matches("[a-f0-9]{24}")) {
                        reportError("找不到这个房间，可能已过期或服务器已重启。请让房主重新创建并复制邀请；不会另开新房间。");return;
                    }
                    if(videoUrl.isEmpty()){reportError("此邀请没有可读取的片源。旧房间需双方填写同一视频链接；新流程请先找片再建房。");return;}
                    new AlertDialog.Builder(this).setTitle("按旧兼容房间加入？")
                        .setMessage("没有查到房间片源。仅在确认这是旧房间且双方已填写相同影片时继续；过期的新邀请请让房主重新发送。")
                        .setPositiveButton("确认加入",(d,w)->{programRevision=0;programSelection=null;ownerKey="";startResolved(requestedRoom,videoUrl);})
                        .setNegativeButton("取消",null).show();return;
                }
                ProgramPolicy.Selection selected=validatedProgram(data);
                if(selected==null) {reportError("邀请片源未受此版本支持；请更新 APP，未打开外部地址。");return;}
                ownerKey=preferences.getString("owner_"+requestedRoom,"");
                programRevision=data.optLong("revision");programSelection=selected;
                startResolved(requestedRoom,selected.page);
            });
            return;
        }
        if(pendingSetupSelection!=null) {
            ProgramPolicy.Selection selected=pendingSetupSelection;pendingSetupSelection=null;
            if(selected.page.equals(videoUrl)) {chooseSelection(selected);return;}
        }
        if(videoUrlInput.getText().toString().trim().isEmpty()) {showInputError(roomInput,"请粘贴朋友的邀请；自己选片请关闭此窗口");return;}
        if(videoUrl.isEmpty()) {
            showInputError(videoUrlInput, "只允许公开 HTTPS 网页，不能使用本机或局域网地址");
            return;
        }
        ProgramPolicy.Selection selected=ProgramPolicy.fromPage(videoUrl);
        if(selected!=null) {chooseSelection(selected);return;}
        new AlertDialog.Builder(this).setTitle("此播放页暂不支持邀请自动选集")
            .setMessage("可建立兼容房间，但朋友仍需自行打开同一影片。也可以返回软件内找片，选集后建立带片源的房间。")
            .setPositiveButton("建立兼容房间",(d,w)->{programRevision=0;programSelection=null;ownerKey="";startResolved("legacy-"+UUID.randomUUID().toString().replace("-", "").substring(0,24),videoUrl);})
            .setNegativeButton("返回找片",(d,w)->showFinder()).show();
    }

    private boolean validateIdentity() {
        String nickname=nicknameInput.getText().toString().trim();
        if(nickname.isEmpty()){showInputError(nicknameInput,"请填写昵称");return false;}
        if (!consentCheck.isChecked()) {
            Toast.makeText(this, "请先阅读并勾选合规使用说明", Toast.LENGTH_LONG).show();
            return false;
        }
        activeNickname = nickname.substring(0, Math.min(nickname.length(), 32));
        return true;
    }

    private void startResolved(String room, String videoUrl) {
        roomSelection=programSelection;
        localSource=false;
        finding=false;
        activeRoom = room;
        roomInput.setText(room);
        sourcePageUrl = videoUrl;
        preferWebThisPage = false;
        if(roomSurface)clearSurface();
        protectedPage = false;
        discoveryPage = -1;
        sessionActive = true;
        navigationBack.setEnabled(true);
        bridgeMisses = 0;
        mediaCandidates.clear();
        preferences.edit()
            .putString("nickname", activeNickname)
            .putString("room", activeRoom)
            .putString("video_url", videoUrl)
            .putBoolean("consent", true)
            .apply();

        hideKeyboard();
        setupPanel.setVisibility(View.GONE);
        browserToolbar.setVisibility(View.VISIBLE);
        statusText.setVisibility(View.VISIBLE);
        mainContent.setVisibility(View.VISIBLE);
        setStatus("正在打开视频页面…");

        bootstrapRoomPage();
        showVideoTab();
        openProgramPage(videoUrl);
        if(guardEpisodeMedia() && !preferences.contains("peerMode"))choosePeerMode();
        restartBridge();
        if(guestSources())pickGuestSource(true);
    }

    private void reportError(String message) {setStatus(message);Toast.makeText(this,message,Toast.LENGTH_LONG).show();}

    private void showFinder() {
        showFinder(false);
    }

    private void showPreviousFinder() {
        showFinder(originalFinderActive && originalFinderWebView != null);
    }

    private void stepRoomEpisode(EpisodePickerController.Step step) {
        if(!sessionActive || !foreground || finding || requestBusy || ownerKey.isEmpty() || (!nativePlayer.isActive() && !roomSurface) || !EpisodePickerController.supported(programSelection))return;
        finishPlayerHold(false);
        episodePicker.step(programSelection,step);
    }
    private boolean guestSources(){
        return sessionActive && !finding && programRevision>0 && ownerKey.isEmpty() && EpisodePickerController.supported(programSelection);
    }
    private void pickGuestSource(boolean automatic){
        final long revision=programRevision;
        final ProgramPolicy.Selection previous=programSelection;
        episodePicker.guest(previous,automatic,next->{
            if(!guestSources() || programRevision!=revision || previous!=programSelection || !foreground || destroyed)return;
            if(automatic && (nativePlayer.isActive() || roomSurface || preferWebThisPage ||
                activeCandidateCount>0 || readyWebSamples>0 || protectedPage))return;
            // Do not publish a room programme or change the owner's revision.
            localSource=true;programSelection=next;
            openProgramPage(next.page);
            setStatus(automatic?"已优选本集来源，正在同步。":"只更换你的来源，正在接回房间进度。");
        });
    }
    private void showCurrentEpisodes() {
        if(requestBusy || !sessionActive)return;
        if(guestSources()){finishPlayerHold(false);pickGuestSource(false);return;}
        if(programRevision>0 && ownerKey.isEmpty()){reportError("由房主选集，你会自动跟随换集。");return;}
        finishPlayerHold(false);episodePicker.show(programSelection);
    }

    private void showFinder(boolean original) {
        cancelHandoff();
        playerDoubleTap.reset();
        finishPlayerHold(false);
        if(requestBusy)return;
        restoreWindowBrightness();
        if(episodePicker!=null)episodePicker.close();
        pendingSetupSelection=null;
        originalFinderActive=original;
        boolean leavingPlayer=sessionActive && !finding;
        preparation.resetSample();discoveryPage=-1;
        parkPeer();
        finding=true;navigationBack.setEnabled(true);hideKeyboard();
        ++bridgeGeneration;
        mainHandler.removeCallbacks(prepareTick);
        exitNativeFullscreen();hideFullscreenVideo();nativePlayer.pauseLocally();destroyCompanion();
        parkMediaPage(videoWebView);
        if(leavingPlayer && trustedRoomPage()) {
            // Save the last sample and drop only playback sync, not voice/chat.
            roomWebView.evaluateJavascript("window.TogetherWatchMobile?.receive({active:false,program_revision:"+programRevision+"})",null);
        }
        nativePlayerView.setVisibility(View.GONE);videoWebView.setVisibility(View.GONE);
        catalogWebView.setVisibility(original?View.GONE:View.VISIBLE);
        if(originalFinderWebView!=null) {
            originalFinderWebView.setVisibility(original?View.VISIBLE:View.GONE);
            if(original && foreground)resumeMediaPage(originalFinderWebView,true);
            else parkMediaPage(originalFinderWebView);
        }
        setupPanel.setVisibility(View.GONE);mainContent.setVisibility(View.VISIBLE);browserToolbar.setVisibility(View.VISIBLE);
        findViewById(R.id.finderToolbar).setVisibility(View.VISIBLE);
        videoContainer.setVisibility(View.VISIBLE);roomContainer.setVisibility(View.GONE);statusText.setVisibility(View.VISIBLE);
        setStatus("点封面直接播放，也可以先选集。");
        browserToolbar.setVisibility(original?View.VISIBLE:View.GONE);statusText.setVisibility(original?View.VISIBLE:View.GONE);
        findViewById(R.id.finderToolbar).setVisibility(original?View.VISIBLE:View.GONE);
        if(catalogWebView.getUrl()==null)catalogWebView.loadUrl(SERVER_ORIGIN+"/discover");
        updateRoomControls();
    }

    private void setPageMuted(WebView view,boolean muted) {
        // Covers cross-origin frames which the page script cannot reach.
        if(WebViewFeature.isFeatureSupported(WebViewFeature.MUTE_AUDIO))WebViewCompat.setAudioMuted(view,muted);
    }

    private void prepareMutedPage() {
        // Let the selected site's normal startup run behind the gate only
        // when the entire WebView (including cross-origin frames) is muted.
        // The picker and manual web playback do not use this policy.
        setPageMuted(videoWebView,true);
        boolean allow=foreground && sessionActive && !finding && guardEpisodeMedia()
            && preparation.active(android.os.SystemClock.elapsedRealtime())
            && WebViewFeature.isFeatureSupported(WebViewFeature.MUTE_AUDIO);
        videoWebView.getSettings().setMediaPlaybackRequiresUserGesture(!allow);
    }

    private void parkMediaPage(WebView view) {
        if(view==null)return;
        setPageMuted(view,true);
        view.getSettings().setMediaPlaybackRequiresUserGesture(true);
        view.evaluateJavascript("window.__twSurface?.park();"+handoffScript+"('hold')",null);
        view.onPause();
    }

    private void resumeMediaPage(WebView view,boolean webPlayback) {
        if(!foreground || view==null)return;
        if(!webPlayback && view==videoWebView)prepareMutedPage();
        else view.getSettings().setMediaPlaybackRequiresUserGesture(!webPlayback);
        view.onResume();
        view.evaluateJavascript(handoffScript+"('restore')",null);
        if(webPlayback)setPageMuted(view,false);
    }

    private void hideFinders() {
        catalogWebView.setVisibility(View.GONE);
        if(originalFinderWebView!=null){parkMediaPage(originalFinderWebView);originalFinderWebView.setVisibility(View.GONE);}
    }

    private void openFinderPage(String url) {
        if(UrlPolicy.normalizeHttpsUrl(url).isEmpty())return;
        if(originalFinderWebView==null) {
            originalFinderWebView=new WebView(this);configureWebView(originalFinderWebView,true);
            originalFinderWebView.setWebViewClient(new FinderPageClient(false));
            originalFinderWebView.setWebChromeClient(new VideoChromeClient());
            videoContainer.addView(originalFinderWebView,new FrameLayout.LayoutParams(-1,-1));
        }
        showFinder(true);originalFinderWebView.loadUrl(url);
    }

    private void resumePlayback() {
        if(!sessionActive)return;
        if(episodePicker!=null)episodePicker.close();
        hideFinders();finding=false;
        if(peerReload)openProgramPage(requestedPageUrl,true);
        resumeRoomMedia();
        restartBridge();
        nativePlayerView.setVisibility(nativePlayer.isActive()?View.VISIBLE:View.GONE);
        videoWebView.setVisibility(nativePlayer.isActive()?View.GONE:View.VISIBLE);
        setupPanel.setVisibility(View.GONE);mainContent.setVisibility(View.VISIBLE);
        browserToolbar.setVisibility(View.VISIBLE);statusText.setVisibility(View.VISIBLE);
        findViewById(R.id.finderToolbar).setVisibility(View.VISIBLE);
        showVideoTab();mainHandler.removeCallbacks(prepareTick);mainHandler.post(prepareTick);
        setStatus("已返回当前播放，房间保持连接。");
    }

    private void chooseCurrentPage() {
        if(requestBusy)return;
        if(!finding && nativePlayer.isActive()){setStatus("当前已使用内置播放器，可直接播放、暂停或拖动进度。");return;}
        if(!finding && programSelection!=null) {
            if(!currentProgramPage()) {openProgramPage(programSelection.page);return;}
            if(programSelection.exact()) {
                if(!preferWebThisPage){openProgramPage(programSelection.page);return;}
                awaitingEpisode=programSelection.needsConfirmation();episodeStarted=System.currentTimeMillis();setStatus("正在重新确认所选集数…");return;
            }
        }
        final WebView pageView=finding && originalFinderActive?originalFinderWebView:videoWebView;
        if(pageView==null)return;
        ProgramPolicy.Selection selection=ProgramPolicy.fromPage(pageView.getUrl());
        if(selection==null){reportError("当前不是已适配的播放页，请回到目录点具体集数；不会把首页当成影片。");return;}
        if(!finding && programSelection!=null && !programSelection.exact()
            && !(selection.source.equals("kanju") && !ownerKey.isEmpty())) {
            new AlertDialog.Builder(this).setTitle("确认双方已经选好同一集")
                .setMessage("此来源不能自动确认集数。请双方核对影片和集数后再开始同步。")
                .setPositiveButton("我已核对",(d,w)->{awaitingEpisode=false;appliedProgramRevision=0;
                    if(!preferWebThisPage){preparation.start(android.os.SystemClock.elapsedRealtime());prepareBuiltin();}})
                .setNegativeButton("取消",null).show();return;
        }
        if(selection.source.equals("kanju") && !selection.exact()) {
            // The original site can select an episode without putting it in the URL.
            final String expectedUrl=pageView.getUrl();final int epoch=flowGeneration;
            pageView.evaluateJavascript(catalogScript+";"+webSyncScript+";window.__twAndroidPage.currentEpisode('kanju')", result->{
                if(destroyed || epoch!=flowGeneration || !expectedUrl.equals(pageView.getUrl()))return;
                String episode="";try{episode=new JSONArray("["+result+"]").optString(0,"");}catch(Exception ignored){}
                ProgramPolicy.Selection exact=ProgramPolicy.create(selection.source,selection.item,episode);
                if(exact==null || !exact.exact()){reportError("还没确认当前集数。请先在原站点选一集，再点「确认当前集数」；未创建房间。");return;}
                chooseSelection(exact);
            });return;
        }
        chooseSelection(selection);
    }

    private interface ProgramResult {void accept(JSONObject value);}
    private void requestProgram(String route,String method,ProgramPolicy.Selection selection,String owner,ProgramResult result) {
        if(requestBusy)return;
        requestBusy=true;final int epoch=++flowGeneration;
        updateEpisodeControls();
        findViewById(R.id.openVideoButton).setEnabled(false);
        setStatus("正在读取房间片源…");
        networkExecutor.execute(()->{
            JSONObject data=null;String error="网络连接失败，请检查连接后重试；当前播放没有改变。";
            HttpURLConnection connection=null;
            try {
                connection=(HttpURLConnection)new URL(SERVER_ORIGIN+route).openConnection();
                connection.setRequestMethod(method);connection.setInstanceFollowRedirects(false);
                connection.setConnectTimeout(10000);connection.setReadTimeout(15000);
                connection.setRequestProperty("Accept","application/json");
                if(!owner.isEmpty())connection.setRequestProperty("Authorization","Bearer "+owner);
                if(selection!=null){
                    JSONObject s=new JSONObject().put("source",selection.source).put("item",selection.item).put("episode",selection.episode);
                    if(selection.line!=null)s.put("line",selection.line);
                    byte[] body=new JSONObject().put("selection",s).toString().getBytes(StandardCharsets.UTF_8);
                    connection.setDoOutput(true);connection.setRequestProperty("Content-Type","application/json");
                    try(java.io.OutputStream out=connection.getOutputStream()){out.write(body);}
                }
                int code=connection.getResponseCode();
                if(code==404 && method.equals("GET")) data=new JSONObject().put("legacy",true);
                if(code!=200 && code!=201){
                    error=code==404?"邀请不存在、已过期或服务器未更新。旧兼容房间仍需双方填写相同链接。":code==403?"只有房主可以换片。":code==429?"操作较频繁，请稍后重试。":"服务器暂不支持此片源，请更新服务器或换一个来源。";
                    throw new IOException("HTTP "+code);
                }
                try(InputStream in=connection.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
                    byte[] buffer=new byte[2048];int count;
                    while((count=in.read(buffer))!=-1){if(out.size()+count>16384)throw new IOException("oversize");out.write(buffer,0,count);}
                    data=new JSONObject(new String(out.toByteArray(),StandardCharsets.UTF_8));
                }
            } catch(Exception ignored) { /* no raw response, account data or tokens in logs */ }
            finally{if(connection!=null)connection.disconnect();}
            final JSONObject response=data;final String message=error;
            mainHandler.post(()->{
                if(destroyed || epoch!=flowGeneration)return;
                requestBusy=false;findViewById(R.id.openVideoButton).setEnabled(true);
                updateEpisodeControls();
                if(response==null)reportError(message);else result.accept(response);
            });
        });
    }

    private ProgramPolicy.Selection validatedProgram(JSONObject data) {
        if(data==null || data.optLong("revision")<1 || data.optLong("revision")>9007199254740991L)return null;
        JSONObject p=data.optJSONObject("program");if(p==null)return null;
        ProgramPolicy.Selection selection=ProgramPolicy.create(p.optString("source"),p.optString("item"),p.optString("episode"));
        if(selection==null || !selection.page.equals(p.optString("page")) || selection.exact()!=p.optBoolean("exact_episode"))return null;
        return !p.has("line")?selection:(p.opt("line") instanceof String?ProgramPolicy.withLine(selection,p.optString("line")):null);
    }

    private void chooseSelection(ProgramPolicy.Selection selection) {
        if(requestBusy)return;
        // Choosing an episode is a new watch action, never an implicit rejoin
        // using an invitation left in the separate join dialog.
        if(!sessionActive)roomInput.setText("");
        if(!sessionActive && (nicknameInput.getText().toString().trim().isEmpty() || !consentCheck.isChecked())) {
            showSetup();pendingSetupSelection=selection;videoUrlInput.setText(selection.page);
            configureEntry(true);
            setStatus("首次确认后即可开始观看，以后选好影片直接进入房间。");return;
        }
        if(!validateIdentity())return;
        if(sessionActive && ownerKey.isEmpty()){reportError("只有房主可以换片。");return;}
        boolean change=sessionActive;
        long previousRevision=programRevision;
        requestProgram(change?"/api/watch-rooms/"+activeRoom+"/program":"/api/watch-rooms",change?"PUT":"POST",selection,change?ownerKey:"",data->{
            ProgramPolicy.Selection selected=validatedProgram(data);
            if(selected==null){reportError("服务器返回了不支持的片源，未打开外部地址。");return;}
            if(!change){
                String room=data.optString("room"), owner=data.optString("owner");
                if(!room.matches("[a-f0-9]{24}") || !owner.matches("[A-Za-z0-9_-]{32,128}")){reportError("建房回复无效，请重试。");return;}
                ownerKey=owner;preferences.edit().putString("owner_"+room,owner).apply();
                programRevision=data.optLong("revision");programSelection=selected;startResolved(room,selected.page);
            }else if(!applyRoomProgram(data) && programRevision==previousRevision && data.optLong("revision")==programRevision) {
                // Replaying the same selection is intentional. A room update that
                // already applied this switch must not restart the new episode.
                localSource=false;roomSelection=programSelection=selected;
                openProgramPage(selected.page);
            }
        });
    }

    private void openProgramPage(String page) {
        openProgramPage(page,false);
    }
    private void retryCurrentProgram() {
        if(!sessionActive || finding || requestedPageUrl.isEmpty())return;
        failedHandoffUrl="";
        attemptedPaths.clear();
        retriedSurface=false;
        if(preferWebThisPage && resolverPageReady && guardEpisodeMedia() && !protectedPage && currentProgramPage()){
            // Keep the user's loaded document (including a completed verification).
            // The regular episode guard must still settle before any handoff.
            ++videoPageGeneration;
            setPageMuted(videoWebView,true);
            clearSurface();
            preferWebThisPage=false;preparationFailure="";scanDiagnostic="";
            mediaCandidates.clear();activeCandidateCount=readyWebSamples=0;lastActiveCandidate="";lastDiscovery=0;
            awaitingEpisode=programSelection.needsConfirmation();episodeStarted=System.currentTimeMillis();
            playbackRefresh.reset();preparation.start(android.os.SystemClock.elapsedRealtime());
            prepareMutedPage();
            prepareBuiltin();setStatus("正在从当前网页接回本集…");return;
        }
        if(nativePlayer.isActive())recoveryPosition=nativePlayer.gesturePosition();
        playbackRefresh.reset();
        openProgramPage(requestedPageUrl,true);
    }
    private void openProgramPage(String page,boolean recovering) {
        failedHandoffUrl="";
        if(!recovering)attemptedPaths.clear();
        retriedSurface=false;
        stopPeer();peerTried=recovering;peerReload=false;
        clearSurface();
        playerDoubleTap.reset();
        webHandoff.clear();
        if(!recovering){playbackRefresh.reset();recoveryPosition=-1;}
        finishPlayerHold(false);
        if(episodePicker!=null)episodePicker.close();
        hideFullscreenVideo();
        hideFinders();
        boolean returningFromFinder=finding;
        finding=false;
        // Reloading a failed URL is not a room episode change. Keep the applied
        // revision, otherwise the bridge can reset the episode's timeline.
        if(!recovering)appliedProgramRevision=0;
        awaitingEpisode=programSelection!=null && (!programSelection.exact() || programSelection.needsConfirmation());
        episodeStarted=System.currentTimeMillis();nativePlayer.release();destroyCompanion();
        mediaCandidates.clear();protectedPage=false;sourcePageUrl=page;++videoPageGeneration;
        requestedPageUrl=page;preferWebThisPage=false;lastActiveCandidate="";activeCandidateCount=0;videoLoading=true;
        preparationFailure="";scanDiagnostic="";readyWebSamples=0;resolverPageReady=false;lastDiscovery=0;
        preparation.start(android.os.SystemClock.elapsedRealtime());
        mainHandler.removeCallbacks(prepareTick);
        mainHandler.post(prepareTick);
        prepareMutedPage();
        if(foreground)videoWebView.onResume();
        if(returningFromFinder)restartBridge();
        browserToolbar.setVisibility(View.VISIBLE);statusText.setVisibility(View.VISIBLE);
        nativePlayerView.setVisibility(View.GONE);videoWebView.setVisibility(View.VISIBLE);
        if(nativeFullscreen) {
            // Keep the resolver laid out behind the opaque fullscreen gate.
            mainContent.setVisibility(View.VISIBLE);
            updateRoomControls();
        } else showVideoTab();
        if(MediaSourcePolicy.preferWeb(page)) videoWebView.loadUrl("about:blank");
        else if(MediaSourcePolicy.isMedia(page))openNative(page,0);else videoWebView.loadUrl(page);
    }

    private boolean applyRoomProgram(JSONObject data) {
        if(data==null || data.optLong("revision")<=programRevision)return false;
        localSource=false;
        ProgramPolicy.Selection selection=validatedProgram(data);
        if(selection==null){stopPeer();programRevision=data.optLong("revision");programSelection=null;reportError("房主选择了当前版本不支持的来源，已暂停同步。");awaitingEpisode=true;nativePlayer.pauseLocally();return true;}
        programRevision=data.optLong("revision");roomSelection=programSelection=selection;
        openProgramPage(selection.page);
        if(guestSources())pickGuestSource(true);
        return true;
    }

    private void bootstrapRoomPage() {
        roomPage.open(activeRoom,activeNickname,activeLegalVersion());
    }

    private void showVideoTab() {
        exitNativeFullscreen();
        videoContainer.setVisibility(View.VISIBLE);
        roomContainer.setVisibility(finding?View.GONE:View.VISIBLE);
        ((Button) findViewById(R.id.fullscreenButton)).setText("全屏");
        updateRoomControls();
    }

    private void showRoomTab() {
        if(!sessionActive){reportError("选好影片并创建房间后，就能聊天和通话。");return;}
        finishPlayerHold(false);restoreWindowBrightness();
        exitNativeFullscreen();
        videoContainer.setVisibility(View.GONE);
        roomContainer.setVisibility(View.VISIBLE);
        setStatus("房间页：可聊天、调整音量和加入语音通话");
        updateRoomControls();
    }

    private void showSetup() {
        stopPeer();peerReload=false;
        if(roomSurface)clearSurface();
        finishPlayerHold(false);restoreWindowBrightness();
        if(episodePicker!=null)episodePicker.close();
        pendingSetupSelection=null;
        roomInput.setText("");videoUrlInput.setText("");
        exitNativeFullscreen();
        sessionActive = false;
        finding=false;requestBusy=false;++flowGeneration;
        updateCatalogChrome();
        programRevision=0;appliedProgramRevision=0;programSelection=null;ownerKey="";awaitingEpisode=false;
        findViewById(R.id.openVideoButton).setEnabled(true);
        findViewById(R.id.finderToolbar).setVisibility(View.GONE);
        navigationBack.setEnabled(true);
        hideFinders();
        cancelPendingMicrophone();
        closeRoutingPopup();
        ++bridgeGeneration;
        nativePlayer.release();
        nativePlayerView.setVisibility(View.GONE);
        videoWebView.setVisibility(View.VISIBLE);
        hideFullscreenVideo();
        destroyCompanion();
        videoPageGeneration += 1;
        videoWebView.loadUrl("about:blank");
        roomPage.close();
        browserToolbar.setVisibility(View.GONE);
        statusText.setVisibility(View.GONE);
        setupPanel.setVisibility(View.VISIBLE);
        mainContent.setVisibility(View.GONE);
        findViewById(R.id.moreButton).setVisibility(View.GONE);
        configureEntry(false);
        if(clientUpdates!=null)clientUpdates.check(false);
    }

    private void configureEntry(boolean selected) {
        ((TextView)findViewById(R.id.setupTitle)).setText(selected?"开始一起看":"加入房间");
        ((TextView)findViewById(R.id.setupHint)).setText(selected?"首次确认一下，以后选好影片直接观看。":"粘贴邀请，自动打开朋友正在看的影片。");
        ((TextView)findViewById(R.id.setupStatus)).setText("");
        ((Button)findViewById(R.id.openVideoButton)).setText(selected?"开始观看":"加入房间");
        roomInput.setVisibility(selected?View.GONE:View.VISIBLE);
        findViewById(R.id.entryAdvancedButton).setVisibility(selected?View.GONE:View.VISIBLE);
        setEntryAdvanced(false);
        if(selected) {
            nicknameInput.setVisibility(View.VISIBLE);consentCheck.setVisibility(View.VISIBLE);
            findViewById(R.id.legalLinks).setVisibility(View.VISIBLE);
        }
    }

    private void setEntryAdvanced(boolean expanded) {
        boolean identityNeeded=!consentCheck.isChecked() || nicknameInput.getText().toString().trim().isEmpty();
        nicknameInput.setVisibility(expanded || identityNeeded?View.VISIBLE:View.GONE);
        consentCheck.setVisibility(expanded || identityNeeded?View.VISIBLE:View.GONE);
        findViewById(R.id.legalLinks).setVisibility(expanded || identityNeeded?View.VISIBLE:View.GONE);
        videoUrlInput.setVisibility(expanded?View.VISIBLE:View.GONE);
        findViewById(R.id.sampleButton).setVisibility(expanded?View.VISIBLE:View.GONE);
        ((Button)findViewById(R.id.entryAdvancedButton)).setText(expanded?"收起选项":"昵称 / 手动链接");
    }

    private void showInputError(EditText input, String message) {
        input.setError(message);
        input.requestFocus();
    }

    private void arrangePanels() {
        boolean landscape = getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
        webContainer.setOrientation(landscape ? LinearLayout.HORIZONTAL : LinearLayout.VERTICAL);
        videoContainer.setLayoutParams(new LinearLayout.LayoutParams(landscape ? 0 : -1, landscape ? -1 : 0, landscape ? 1.65f : 1f));
        roomContainer.setLayoutParams(new LinearLayout.LayoutParams(landscape ? 0 : -1, landscape ? -1 : 0, 1f));
    }

    @Override public void onConfigurationChanged(Configuration configuration) {
        finishPlayerHold(false);
        super.onConfigurationChanged(configuration);
        arrangePanels();
        if(episodePicker!=null)episodePicker.resize();
        if (nativeFullscreen || fullscreenView != null) applyImmersive(true);
    }

    private void restartBridge() {
        if(destroyed || !foreground || !sessionActive || finding)return;
        final int generation=++bridgeGeneration;
        mainHandler.post(()->tickBridge(generation));
    }
    private void tickBridge(int generation) {
        if (destroyed || !foreground || !sessionActive || finding || generation != bridgeGeneration) return;
        if(!trustedRoomPage()){scheduleBridge(generation);return;}
        roomWebView.evaluateJavascript("window.TogetherWatchMobile?.program()", result->{
            if(!bridgeCurrent(generation))return;
            if(programRevision>0)try{if(applyRoomProgram(new JSONObject(result))){scheduleBridge(generation);return;}}catch(Exception ignored){}
            samplePlayer(generation);
        });
    }

    private void sendPlayerDanmaku(String text) {
        if(!sessionActive || !foreground || finding || (!nativePlayer.isActive() && !roomSurface) || !trustedRoomPage()) {
            reportError("房间还没连上，稍后再发吧");
            return;
        }
        int session=nativePlayer.gestureSession();
        String script=readAsset("player-danmaku-send.js")+"("+js(text)+","+programRevision+")";
        roomWebView.evaluateJavascript(script,result->{
            if(!destroyed && sessionActive && session==nativePlayer.gestureSession() && !"true".equals(result))
                Toast.makeText(this,"没能发送弹幕，请检查房间连接和弹幕设置",Toast.LENGTH_SHORT).show();
        });
    }

    private boolean trustedRoomPage() {
        String url=roomWebView.getUrl();
        return roomPage.isReady() && UrlPolicy.isTrustedServerUrl(url,SERVER_HOST) && ("/mobile-room/"+activeRoom).equals(Uri.parse(url).getPath());
    }
    private boolean bridgeCurrent(int generation) {return !destroyed && foreground && sessionActive && !finding && generation==bridgeGeneration && trustedRoomPage();}
    private void scheduleBridge(int generation) {mainHandler.postDelayed(()->tickBridge(generation),300);}
    private boolean currentProgramPage() {
        if(programSelection==null)return false;
        String url=videoWebView.getUrl();
        if(programSelection.page.equals(url))return true;
        ProgramPolicy.Selection actual=ProgramPolicy.fromPage(url);
        return actual!=null && actual.source.equals(programSelection.source) && actual.item.equals(programSelection.item) && actual.episode.equals(programSelection.episode);
    }
    private void samplePlayer(int generation) {
        if(nativePlayer.isActive()) {
            final JSONObject locked=nativeHistoryContext;
            long now=android.os.SystemClock.elapsedRealtime();
            if(locked!=null && (locked.optString("title").isEmpty() || locked.optString("label").isEmpty()) && now-nativeHistoryProbeAt>8000){
                nativeHistoryProbeAt=now;
                final int page=videoPageGeneration;
                videoWebView.evaluateJavascript(catalogScript+";TogetherWatchCatalogAdapters.historyContext(document,location.href)",result->{
                    if(!bridgeCurrent(generation) || page!=videoPageGeneration || locked!=nativeHistoryContext || !nativePlayer.isActive())return;
                    try{
                        if(result==null || result.length()>4096)return;
                        JSONObject fresh=new JSONObject(result), a=locked.getJSONObject("program"), b=fresh.getJSONObject("program");
                        for(String k:new String[]{"source","item","episode"})if(!a.getString(k).equals(b.getString(k)))return;
                        for(String k:new String[]{"title","label"})if(locked.optString(k).isEmpty())locked.put(k,fresh.optString(k));
                        updatePlayerTitle();
                    }catch(Exception ignored){}
                });
            }
            currentHistoryContext=locked;samplePlayerWithHistory(generation);return;
        }
        if(finding || awaitingEpisode || videoLoading) {currentHistoryContext=null;samplePlayerWithHistory(generation);return;}
        final int page=videoPageGeneration;
        final long revision=programRevision;
        videoWebView.evaluateJavascript(catalogScript+";TogetherWatchCatalogAdapters.historyContext(document,location.href)",result->{
            if(!bridgeCurrent(generation))return;
            if(page!=videoPageGeneration || revision!=programRevision){scheduleBridge(generation);return;}
            currentHistoryContext=null;historyContextPage=page;
            try{if(result.length()<4096)currentHistoryContext=new JSONObject(result);}catch(Exception ignored){}
            samplePlayerWithHistory(generation);
        });
    }
    private void samplePlayerWithHistory(int generation) {
        final int page=videoPageGeneration;
        playerBridgeNotice="";
        if(finding || (programRevision>0 && programSelection==null)) {deliverSample(generation,page,new JSONObject(),-1);return;}
        if(!nativePlayer.isActive() && !preferWebThisPage && !preparationFailure.isEmpty()) {
            playerBridgeNotice=preparationFailure;
            setStatus(preparationFailure);
            deliverSample(generation,page,new JSONObject(),-1);return;
        }
        if(programRevision>0 && !nativePlayer.isActive() && !roomSurface && ((!currentProgramPage() && currentHistoryContext==null) || videoLoading)) {
            if(!videoLoading)setStatus("当前页面与房间片源不同。可在「更多」中核对当前集数并恢复同步。");
            deliverSample(generation,page,new JSONObject(),-1);return;
        }
        if(awaitingEpisode && !preferWebThisPage){deliverSample(generation,page,new JSONObject(),-1);return;}
        if(awaitingEpisode) {
            if(!programSelection.exact()){setStatus("请双方核对同一集，再到「更多 → 核对当前集数」开始同步。");deliverSample(generation,page,new JSONObject(),-1);return;}
            if(System.currentTimeMillis()-episodeStarted>20000){setStatus("尚未确认集数。请在原站选好后，到「更多 → 核对当前集数」重试。");deliverSample(generation,page,new JSONObject(),-1);return;}
            videoWebView.evaluateJavascript(catalogScript+";"+webSyncScript+";window.__twAndroidPage.confirm("+js(programSelection.source)+","+js(programSelection.episode)+")", confirmed->{
                if(!bridgeCurrent(generation))return;
                if(page!=videoPageGeneration){scheduleBridge(generation);return;}
                if("true".equals(confirmed)) {awaitingEpisode=false;setStatus("已确认所选集数，正在接入同步…");}
                else if(System.currentTimeMillis()-episodeStarted>20000)setStatus("尚未确认所选集数。请在原站选好这一集；登录或验证需本人完成。");
                deliverSample(generation,page,new JSONObject(),-1);
            });return;
        }
        if(!nativePlayer.isActive() && preferWebThisPage && !roomSurface && !assisting() && System.currentTimeMillis()-lastDiscovery>2000)discoverMedia();
        if(nativePlayer.isActive()) {deliverSample(generation,page,nativePlayer.sample(),-1);return;}
        if(!preferWebThisPage){deliverSample(generation,page,new JSONObject(),-1);return;}
        if(playerAgent.isEmpty() || webSyncScript.isEmpty()){setStatus("播放器组件缺失，请重新安装完整 APK。");deliverSample(generation,page,new JSONObject(),-1);return;}
        String sampling=roomSurface?WebPlayerScripts.surfaceSample(webSyncScript):WebPlayerScripts.sample(webSyncScript,playerAgent);
        videoWebView.evaluateJavascript(sampling,result->{
            if(!bridgeCurrent(generation))return;
            if(page!=videoPageGeneration || nativePlayer.isActive()){scheduleBridge(generation);return;}
            JSONObject sample=new JSONObject();long localSession=-1;
            if(roomSurface && (result==null || !result.startsWith("{") || result.length()>65536)){
                setPageMuted(videoWebView,true);
                boolean retry=assisting() && !retriedSurface && !protectedPage && currentProgramPage();
                preferWebThisPage=false;readyWebSamples=0;mediaCandidates.clear();
                if(retry){
                    // Some sites replace the video element after the intro. Drop
                    // the old surface, then confirm the new one on this page once.
                    retriedSurface=true;
                    retryCurrentSurface();
                    scheduleBridge(generation);return;
                }
                preparation.stop();preparationFailure="网页播放器已变化，请重新识别本集或打开原网页。";
                updatePlaybackGate();clearSurface();deliverSample(generation,page,sample,-1);return;
            }
            String reason="adapter_error";
            try {if(result.length()>65536)throw new IOException("oversize");JSONObject raw=new JSONObject(result);sample=PlaybackBoundary.sample(raw,page);localSession=raw.optLong("session",-1);reason=raw.optString("reason","no_video");}catch(Exception ignored){}
            if(roomSurface) {
                playerControls.surfaceSample(sample);
                setStatus(sample.optBoolean("ready")?"兼容播放 · 已接上本集":"兼容播放 · 正在连接房间进度…");
            } else if(assisting() && preparation.assisting(page,android.os.SystemClock.elapsedRealtime())){
                setStatus(sample.optBoolean("ready")?"网页播放 · 有可用线路时自动接回":"正在自动接回本集。若网页暂停，可点一下播放。");
            } else if(!sample.optBoolean("active")) {
                playerBridgeNotice=WebPlayerScripts.diagnostic(reason);
                setStatus(playerBridgeNotice);
            } else {
                setStatus(sample.optBoolean("ready")?"已识别网页播放器；连接进度请看下方房间状态。":"已识别网页播放器，正在等待视频就绪…");
            }
            deliverSample(generation,page,sample,localSession);
        });
    }
    private void deliverSample(int generation,int page,JSONObject sample,long localSession) {
        if(!bridgeCurrent(generation))return;
        if(page!=videoPageGeneration){scheduleBridge(generation);return;}
        final long revision=programRevision;
        final int volumeRevision=localVolumeRevision;
        danmakuTime=sample.optDouble("visualTime",sample.optDouble("time",0));danmakuSpeed=sample.optDouble("visualSpeed",sample.optDouble("speed",1));
        if (holdGestureActive) {
            if(sample.optBoolean("holding"))holdObserved=true;
            else if(holdObserved)finishPlayerHold(false);
        }
        danmakuPlaying=sample.optBoolean("active")&&sample.optBoolean("ready")&&sample.optBoolean("playing")&&!sample.optBoolean("seeking");
        danmakuSampleAt=android.os.SystemClock.elapsedRealtime();
        if(!sample.optBoolean("active")){lastDanmakuPacket=null;if(webFullscreenDanmaku!=null)webFullscreenDanmaku.update(null);}
        try {
            sample.put("title",videoWebView.getTitle()==null?"":videoWebView.getTitle().substring(0,Math.min(160,videoWebView.getTitle().length())));
            sample.put("history_context",currentHistoryContext==null?JSONObject.NULL:currentHistoryContext);
            sample.put("program_revision",revision);
            if(!nativePlayer.isActive() && sample.optBoolean("ready") && sample.optDouble("time",0)>0)
                webReadyPage=page;
            // Older room pages only know guest overrides. Keep the owner's
            // published identity, but only for our exact verified equivalent.
            if(localSource && !ownerKey.isEmpty() && roomSelection!=null && currentHistoryContext!=null){
                JSONObject actual=currentHistoryContext.optJSONObject("program");
                if(actual!=null && programSelection.source.equals(actual.optString("source"))
                    && programSelection.item.equals(actual.optString("item")) && programSelection.episode.equals(actual.optString("episode"))){
                    sample.put("history_context",new JSONObject(currentHistoryContext.toString()).put("program",
                        new JSONObject().put("source",roomSelection.source).put("item",roomSelection.item).put("episode",roomSelection.episode)));
                }
            }
            if(localSource && guestSources())sample.put("local_program",new JSONObject().put("source",programSelection.source)
                .put("item",programSelection.item).put("episode",programSelection.episode));
            sample.put("playback_phase",!preferWebThisPage && !preparationFailure.isEmpty()?"source_failed":
                sample.optBoolean("active")?(sample.optBoolean("ready")?(nativePlayer.isActive()?"builtin":roomSurface?"inline":"web"):"awaiting_frame"):
                preferWebThisPage && !awaitingEpisode && !videoLoading?"web":"identifying");
        }catch(Exception ignored){}
        boolean apply=revision>0 && appliedProgramRevision!=revision && !awaitingEpisode && !finding && programSelection!=null && sample.optBoolean("active");
        String script="(function(){const b=window.TogetherWatchMobile;if(!b)return null;b.context?.({danmakuStyle:true,owner:"+(!ownerKey.isEmpty())+"});"
            +(apply?"b.applyProgram("+revision+");":"")+"b.receive("+sample+");"
            // Also works with the deployed room script: a connected chat must
            // not keep saying "opening the episode" after detection has failed.
            +(!playerBridgeNotice.isEmpty()?"const s=document.getElementById('mobilePlayerStatus');if(s)s.textContent="+js(playerBridgeNotice)+";":"")
            +"return b.drain();})()";
        roomWebView.evaluateJavascript(script,result->{
            if(!bridgeCurrent(generation))return;
            if(page!=videoPageGeneration || revision!=programRevision){scheduleBridge(generation);return;}
            try {
                JSONObject response=new JSONObject(result);
                if(response.optInt("version")==1){
                    bridgeMisses=0;if(apply)appliedProgramRevision=revision;
                    JSONObject overlay=DanmakuPacket.clean(response.optJSONObject("overlay"),sample.opt("session"));
                    if(overlay!=null){
                        lastDanmakuPacket=overlay;if(webFullscreenDanmaku!=null)webFullscreenDanmaku.update(overlay);
                        if(nativePlayer.isActive())nativePlayer.overlay(overlay);
                        else if(localSession>=0 && !roomSurface){
                            JSONObject pageOverlay=fullscreenView==null?overlay:new JSONObject().put("enabled",false).put("items",new JSONArray());
                            videoWebView.evaluateJavascript("window.__twAndroidPage?.overlay("+pageOverlay+")",null);
                        }
                    }
                    JSONArray commands=response.optJSONArray("commands");
                    if(commands!=null)for(int i=0;i<Math.min(16,commands.length());i++){
                        JSONObject command=commands.optJSONObject(i);if(command==null)continue;
                        if("volume".equals(command.optString("type")) &&
                            (playerSwipe.mode==PlayerSwipe.VOLUME || volumeRevision!=localVolumeRevision))continue;
                        if(nativePlayer.isActive() && !finding && !awaitingEpisode)nativePlayer.apply(command);
                        else if(localSession>=0){JSONObject clean=PlaybackBoundary.command(command,page,localSession);if(clean!=null)videoWebView.evaluateJavascript("window.__twAndroidPage?.apply("+clean+")",null);}
                    }
                }
            }catch(Exception ignored){if(++bridgeMisses==20)setStatus("房间组件尚未就绪，请先更新服务器并重新进入房间。");}
            scheduleBridge(generation);
        });
    }

    private boolean preparingBuiltin(){
        return !destroyed && foreground && sessionActive && !finding && !preferWebThisPage && !nativePlayer.isActive();
    }
    private boolean guardEpisodeMedia(){
        return programSelection!=null && programSelection.exact()
            && programSelection.source.matches("kanju|cupfox|yhdmoe|pkavi|233dm|huarw|xingchen|blender");
    }
    private String mediaScanScript(){
        if(!guardEpisodeMedia())return discoveryScript;
        String p="{source:"+js(programSelection.source)+",item:"+js(programSelection.item)+",episode:"+js(programSelection.episode)+"}";
        String scan=WebPlayerScripts.mediaScan(catalogScript,episodeMediaGuardScript,discoveryScript,p);
        return roomSurface?"if(window.__twSurface?.valid()){"+scan+"}else{null;}":scan;
    }
    private String confirmEpisodeScript(){
        // Observe any decoded default episode BEFORE clicking the target. Its
        // media must not become eligible just because the UI changes first.
        return mediaScanScript()+";"+webSyncScript+";window.__twAndroidPage.confirm("+js(programSelection.source)+","+js(programSelection.episode)+")";
    }
    private void invalidateEpisodeMedia(){
        mediaCandidates.clear();lastActiveCandidate="";activeCandidateCount=0;readyWebSamples=0;
        awaitingEpisode=programSelection!=null && programSelection.needsConfirmation();
        scanDiagnostic="原站集数正在变化，等待所选集数的视频就绪。";
        updatePlaybackGate();
    }
    private boolean canRescue(int page){
        return page==videoPageGeneration && foreground && !destroyed && sessionActive && !finding
            && programRevision>0 && EpisodePickerController.supported(programSelection) && !requestBusy
            && !nativePlayer.isActive() && nativeHandoffPage!=page && !roomSurface && !protectedPage
            && (!preferWebThisPage || assisting()) && !episodePicker.isOpen() && !peerPrompt && peerStream==null
            && webReadyPage!=page && attemptedPaths.size()<6 && !sourceFallback.isEmpty();
    }
    private String programJson(ProgramPolicy.Selection p){
        return "{source:"+js(p.source)+",item:"+js(p.item)+",episode:"+js(p.episode)+"}";
    }
    private String lineProbe(boolean check){
        return catalogScript+";"+lineRescue+"("+programJson(programSelection)+","+check+")";
    }
    private void probeLine(){
        int page=videoPageGeneration;
        long now=android.os.SystemClock.elapsedRealtime();
        if(!canRescue(page) || rescuedPage==page || !resolverPageReady || awaitingEpisode || videoLoading
            || !currentProgramPage() || now<lineProbeAt || lineRescue.isEmpty())return;
        lineProbeAt=now+1200;
        videoWebView.evaluateJavascript(lineProbe(false),raw->{
            if(!canRescue(page) || !currentProgramPage())return;
            if(js("line").equals(raw)){
                preparation.resetSample();activeCandidateCount=0;mediaCandidates.clear();
                lastDiscovery=0;setStatus("当前线路不通，正在尝试本集的其他线路…");
            }else if(js("search").equals(raw))findReplacement(page,false);
        });
    }
    private static String launchPath(ProgramPolicy.Selection p){
        return "/discover/play/"+p.source+"/"+p.item+"/"+p.episode;
    }
    private void findReplacement(int page,boolean loadFailed){
        if(!canRescue(page) || rescuedPage==page)return;
        final ProgramPolicy.Selection previous=programSelection;
        final long revision=programRevision;
        rescuedPage=page;
        attemptedPaths.add(launchPath(previous));
        setStatus("正在查找同一集的其他线路和来源…");
        String request=sourceFallback+"("+programJson(previous)+","+new JSONArray(attemptedPaths)+")";
        episodePicker.guest(previous,true,request,next->{
            if(!canRescue(page) || previous!=programSelection || programRevision!=revision)return;
            Runnable replace=()->{
                if(!canRescue(page) || programRevision!=revision || previous!=programSelection || attemptedPaths.contains(launchPath(next)))return;
                localSource=true;programSelection=next;
                openProgramPage(next.page,true);
                setStatus(next.source.equals(previous.source)?"已切换本集线路。":"已为你切换到同一集的其他来源。");
            };
            // The page might have started playing during the metadata search.
            if(loadFailed){if(!preparationFailure.isEmpty())replace.run();return;}
            if(currentProgramPage())videoWebView.evaluateJavascript(lineProbe(true),result->{
                if(js("search").equals(result))replace.run();
            });
        });
    }
    private void prepareBuiltin() {
        mainHandler.removeCallbacks(prepareTick);
        probeLine();
        if(assisting()){
            if(!foreground || !sessionActive || finding || destroyed || nativePlayer.isActive() || protectedPage)return;
            boolean fast=preparation.assisting(videoPageGeneration,android.os.SystemClock.elapsedRealtime());
            mainHandler.postDelayed(prepareTick,fast?1200:2500);
            if(resolverPageReady && currentProgramPage() && !awaitingEpisode &&
                (fullscreenView!=null || videoContainer.isShown()) && !episodePicker.isOpen())discoverMedia();
            else preparation.resetSample();
            return;
        }
        if(!preparingBuiltin())return;
        long now=android.os.SystemClock.elapsedRealtime();
        updatePlaybackGate();
        if(protectedPage || MediaSourcePolicy.preferWeb(requestedPageUrl) || !preparation.active(now)){
            // A hidden site must not keep streaming once the scan budget ends.
            if(resolverPageReady && nativeHandoffPage!=videoPageGeneration)parkMediaPage(videoWebView);
            return;
        }
        // Schedule independently of WebView callbacks: a hung page/room cannot
        // leave the placeholder saying "preparing" indefinitely.
        mainHandler.postDelayed(prepareTick,650);
        if(!resolverPageReady || (programRevision>0 && !currentProgramPage()))return;
        if(awaitingEpisode) {
            if(programSelection==null || !programSelection.exact())return;
            preparation.advance(PlaybackPreparation.CONFIRM,now);
            final int page=videoPageGeneration;
            if(confirmingPage==page)return;
            confirmingPage=page;
            videoWebView.evaluateJavascript(confirmEpisodeScript(),raw->{
                if(confirmingPage==page)confirmingPage=-1;
                if(page!=videoPageGeneration || !preparingBuiltin() || !preparation.active(android.os.SystemClock.elapsedRealtime()))return;
                if("true".equals(raw)) {
                    awaitingEpisode=false;
                    preparation.advance(PlaybackPreparation.SCAN,android.os.SystemClock.elapsedRealtime());
                    setStatus("已确认集数，正在识别本集的视频…");
                }
            });
        }else{
            preparation.advance(PlaybackPreparation.SCAN,now);
            if(System.currentTimeMillis()-lastDiscovery>(preparation.lateScan()?1750:1100))discoverMedia();
        }
    }
    private void rememberCandidate(String rawUrl, JSONObject details) {
        if (details==null && guardEpisodeMedia()) return;
        if (!sessionActive || finding || awaitingEpisode || protectedPage || MediaSourcePolicy.preferWeb(sourcePageUrl)) return;
        String url = UrlPolicy.normalizeHttpsUrl(rawUrl);
        if (url.isEmpty() || !playableCandidate(url,details)) return;
        if (!mediaCandidates.containsKey(url) && mediaCandidates.size() >= 24) {
            if(details==null || !details.optBoolean("visible"))return;
            String replace=null;
            for(String key:mediaCandidates.keySet())if(!mediaCandidates.get(key).optBoolean("visible")){replace=key;break;}
            if(replace==null)return;
            mediaCandidates.remove(replace);
        }
        if(details==null && mediaCandidates.containsKey(url))return;
        mediaCandidates.put(url, details == null ? new JSONObject() : details);
        updatePlaybackGate();
    }

    private boolean resolveFrameCandidate(JSONObject row) throws org.json.JSONException {
        String id=row.optString("url");
        if(!id.startsWith("tw-frame:"))return true;
        if(!guardEpisodeMedia() || !currentProgramPage() || !row.optBoolean("attached") || !row.optBoolean("visible"))return false;
        String match=playbackHeaders.matchFrame(row.optString("salt"),id.substring(9),
            "application/x-mpegURL".equals(row.optString("mime")),row.optBoolean("progressive"));
        if(match.isEmpty() || !UrlPolicy.isHttpsWebUrl(match))return false;
        row.put("url",match);return true;
    }

    private void choosePeerMode(){
        if(peerPrompt)return;
        peerPrompt=true;
        new AlertDialog.Builder(this).setTitle("这台设备优先用 P2P 播放？")
            .setMessage("会向蜜柑计划、ACG.RIP、SeedHub 和不太灵查询片名。下载也可能上传分片、占用流量和缓存，其他节点可见你的网络地址。仅用于你有权分享的内容。连不上会切回本集网页解析。可在「更多」改选。")
            .setPositiveButton("开启",(d,i)->{preferences.edit().putBoolean("peerMode",true).apply();
                if(nativePlayer.isActive() || peerTried)setStatus("重新加载或下一集生效。");})
            .setNegativeButton("仅网页解析",(d,i)->{preferences.edit().putBoolean("peerMode",false).apply();if(peerStream!=null)peerFailed(peerStream);})
            .setOnDismissListener(d->{
                peerPrompt=false;
                if(preparingBuiltin() && !peerTried){
                    preparation.start(android.os.SystemClock.elapsedRealtime());prepareBuiltin();
                }
            }).show();
    }
    private void stopPeer(){
        PeerStream old=peerStream;
        peerStream=null;
        if(peerSites!=null){peerSites.close();peerSites=null;}
        if(old!=null)new Thread(old::close,"peer-close").start();
    }
    private void parkPeer(){
        if(peerStream==null)return;
        peerReload=true;
        stopPeer();
        nativePlayer.release();
    }
    private void peerFailed(PeerStream job){
        if(job!=peerStream)return;
        boolean mounted=nativePlayer.isActive() || webHandoff.matches(videoPageGeneration,programRevision) || peerDecoded;
        stopPeer();
        if(!sessionActive || destroyed || finding || !foreground || preferWebThisPage)return;
        if(mounted)openProgramPage(requestedPageUrl,true);
        else {
            preparation.start(android.os.SystemClock.elapsedRealtime());
            mainHandler.removeCallbacks(prepareTick);mainHandler.post(prepareTick);
        }
        setStatus("P2P 暂时不可用，已切回本集网页解析。");
    }
    private boolean tryPeer(){
        if(peerStream!=null || peerPrompt)return true;
        if(peerTried || !preferences.getBoolean("peerMode",false) || !preparingBuiltin() || awaitingEpisode ||
            protectedPage || assisting() || !guardEpisodeMedia() || !currentProgramPage() || MediaSourcePolicy.preferWeb(sourcePageUrl))return false;
        final int page=videoPageGeneration;
        if(historyContextPage!=page && System.currentTimeMillis()-episodeStarted<6000)return true;
        peerTried=true;peerDecoded=false;
        final JSONObject history=currentHistoryContext;
        if(history==null || historyContextPage!=page)return false;
        JSONObject p=history.optJSONObject("program");
        if(p==null || !programSelection.source.equals(p.optString("source")) || !programSelection.item.equals(p.optString("item"))
            || !programSelection.episode.equals(p.optString("episode")))return false;
        try{
            Episode ep=new Episode(history.optString("title"),history.optString("label"));
            PeerSearch index=new PeerSearch(ep);
            PeerStream job=peerStream=new PeerStream(getCacheDir(),index);
            mainHandler.postDelayed(()->{if(peerStream==job && !peerDecoded)peerFailed(job);},13000);
            peerSites=new PeerSites(this,readAsset("peer-index.js"),ep.query,index);
            new Thread(()->{
                try{
                    job.start(ep);
                    job.read(0,new byte[1],0,1);
                    mainHandler.post(()->{
                        if(peerStream!=job)return;
                        if(!preparingBuiltin() || page!=videoPageGeneration || awaitingEpisode || protectedPage || !currentProgramPage()){
                            peerFailed(job);return;
                        }
                        if(peerSites!=null){peerSites.close();peerSites=null;}
                        currentHistoryContext=history;historyContextPage=page;
                        try{mountNative("",0,null);}catch(RuntimeException failure){peerFailed(job);}
                    });
                }catch(Exception | LinkageError failure){mainHandler.post(()->peerFailed(job));}
            },"peer-open").start();
            return true;
        }catch(Exception | LinkageError unavailable){stopPeer();return false;}
    }
    private void discoverMedia() {
        if(tryPeer())return;
        lastDiscovery = System.currentTimeMillis();
        if (nativeHandoffPage==videoPageGeneration || discoveryPage==videoPageGeneration || destroyed || !foreground || !sessionActive || finding || awaitingEpisode || nativePlayer.isActive()
            || discoveryScript.isEmpty() || MediaSourcePolicy.preferWeb(sourcePageUrl)) return;
        int generation = videoPageGeneration;
        discoveryPage=generation;
        final int token=++discoveryToken;
        final long revision=programRevision;
        // A stalled WebView must neither lock out future probes nor deliver
        // a stale reply after another document has taken over.
        mainHandler.postDelayed(()->{
            if(token==discoveryToken && discoveryPage==generation){discoveryPage=-1;++discoveryToken;preparation.resetSample();}
        },3500);
        videoWebView.evaluateJavascript(mediaScanScript(), result -> {
            if(token!=discoveryToken || discoveryPage!=generation)return;
            discoveryPage=-1;
            if(revision!=programRevision)return;
            if (destroyed || !foreground || finding || awaitingEpisode || generation != videoPageGeneration || !sessionActive || nativePlayer.isActive()) return;
            try {
                JSONObject discovery = new JSONObject(result);
                if(guardEpisodeMedia() && !preferWebThisPage && !discovery.optBoolean("episodeMatched")){
                    invalidateEpisodeMedia();return;
                }
                scanDiagnostic=discovery.optBoolean("waitingSwitch")?"网页还没切到本集的画面，请核对集数。":
                    discovery.optInt("longFormPlayers")>1?"网页里有多个视频，无法确定正片。请在原网页播放本集后重新识别。":
                    discovery.optBoolean("waitingStart")?"网页播放器还没开始播放。":
                    discovery.optInt("opaquePlayers")>0?"网页使用临时地址，暂时无法转到内置播放器。可用网页播放本集。":
                    discovery.optInt("visiblePlayers")>0?"找到了原网页播放器，但它没有提供可确认的正片线路。":
                    discovery.optInt("inaccessibleFrames")>0?"视频可能在独立的嵌入页里，当前页没有可识别的播放器。":"当前页面还没有加载出可识别的播放器。";
                protectedPage |= discovery.optBoolean("protectedVideo");
                if(preferWebThisPage && nativePlayer.enhancement()!=0)applyWebPicture(false);
                if (protectedPage) { preparation.cancelAssist();readyWebSamples=0;mediaCandidates.clear(); updatePlaybackGate(); return; }
                if(!preferWebThisPage && (discovery.optInt("visiblePlayers")>0 || discovery.optInt("inaccessibleFrames")>0))
                    preparation.observePlayer(android.os.SystemClock.elapsedRealtime());
                JSONArray candidates = discovery.optJSONArray("candidates");
                // An earlier scan (or a prefetch request) is not evidence of the current episode.
                if (guardEpisodeMedia()) mediaCandidates.clear();
                List<JSONObject> active = new ArrayList<>();
                if (candidates != null) for (int i = 0; i < candidates.length(); i++) {
                    JSONObject candidate = candidates.getJSONObject(i);
                    if(guardEpisodeMedia() && (!featureCandidate(candidate) || discovery.optInt("longFormPlayers")!=1))continue;
                    if(!resolveFrameCandidate(candidate))continue;
                    rememberCandidate(candidate.optString("url"), candidate);
                    if (featureCandidate(candidate) && mediaCandidates.containsKey(candidate.optString("url"))
                        && !failedHandoffUrl.equals(candidate.optString("url"))) active.add(candidate);
                }
                readyWebSamples=!preferWebThisPage && active.isEmpty() && discovery.optInt("longFormPlayers")==1
                    && discovery.optInt("readyBlobPlayers")==1?Math.min(2,readyWebSamples+1):0;
                boolean embedded=discovery.optInt("inaccessibleFrames")==1 && discovery.optInt("visiblePlayers")==0
                    && (discovery.optInt("longFormPlayers")==0 || discovery.optBoolean("episodeSettled"))
                    && programSelection!=null && programSelection.source.matches("pkavi|233dm|huarw|xingchen|blender");
                if(discovery.optInt("longFormPlayers")<=1 && !discovery.optBoolean("waitingSwitch") &&
                    (active.size()==1 && !active.get(0).optBoolean("active") || !discovery.optBoolean("surfaceReady") &&
                        (discovery.optBoolean("waitingStart") || discovery.optInt("inaccessibleFrames")==1)))
                    prepareWaitingVideo();
                if(active.isEmpty() && discovery.optInt("longFormPlayers")<=1 &&
                    (embedded || discovery.optBoolean("surfaceReady")))
                    tryRoomSurface();
                updatePlaybackGate();
                // Require the same visible feature twice (short episodes must be playing);
                // network-only candidates are offered for manual selection.
                boolean auto=assisting() || !preferWebThisPage && preparation.active(android.os.SystemClock.elapsedRealtime());
                if (active.size() == 1 && discovery.optInt("longFormPlayers")==1 && auto && (programRevision==0 || currentProgramPage())) {
                    JSONObject candidate = active.get(0);
                    // An exposed page may be waiting for the user to press play.
                    // A paused preload is not a reason to take it away again.
                    String url = candidate.optString("url");
                    if(guardEpisodeMedia()){
                        double position=candidate.optDouble("position",0);
                        boolean playing=candidate.optBoolean("active") && candidate.optBoolean("attached") && candidate.optBoolean("decoded");
                        activeCandidateCount=playing && position>0?1:0;
                        boolean advanced=assisting()?preparation.advancing(generation,url,playing,position)
                            :preparation.observe(url,playing,position);
                        if(advanced)openNative(url,position,true);
                        else if(!playing && canAssist(false) && (embedded || discovery.optBoolean("surfaceReady")))
                            tryRoomSurface();
                        else if(!playing)startAssistedPlayback(false);
                        return;
                    }
                    activeCandidateCount = url.equals(lastActiveCandidate) ? activeCandidateCount + 1 : 1;
                    lastActiveCandidate = url;
                    if (activeCandidateCount >= 2 && mediaCandidates.containsKey(url)) openNative(url, candidate.optDouble("position", 0));
                } else {
                    preparation.resetSample();activeCandidateCount = 0; lastActiveCandidate = "";
                    if(!discovery.optBoolean("waitingSwitch") && active.isEmpty())
                        startAssistedPlayback(discovery.optBoolean("surfaceReady") || readyWebSamples>0);
                }
            } catch (Exception ignored) {
                preparation.resetSample();
                scanDiagnostic="视频识别组件未返回有效结果，可重新识别；若持续出现，请反馈当前版本。";
                updatePlaybackGate();
            }
        });
    }

    private void prepareWaitingVideo(){
        boolean revealed=assisting();
        if(!guardEpisodeMedia() || !resolverPageReady || !currentProgramPage() || roomSurface || episodePicker.isOpen() ||
            awaitingEpisode || protectedPage || nativeHandoffPage==videoPageGeneration || surfaceScript.isEmpty())return;
        long now=android.os.SystemClock.elapsedRealtime();
        if(revealed){
            if(!preparation.assisting(videoPageGeneration,now) || webReadyPage==videoPageGeneration || !videoContainer.isShown())return;
        }else if(!preparingBuiltin() || !preparation.active(now) ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.MUTE_AUDIO) || !WebViewCompat.isAudioMuted(videoWebView))return;
        // Allow a single retry of an interrupted start even when the page
        // stays muted behind the gate. A denied play still needs a user tap.
        boolean retry=revealed || preparation.needsHelp(now);
        videoWebView.evaluateJavascript(surfaceScript+"window.__twSurface?.prepare("+programJson(programSelection)+","+retry+")",null);
    }
    private void clearSurface(){
        if(fullscreenView!=null && fullscreenView==videoWebView)hideFullscreenVideo();
        if(playerControls!=null && playerControls.surface()!=null){
            playerDoubleTap.reset();
            playerControls.bindSurface(null);
            ((ViewGroup)playerControls.getParent()).removeView(playerControls);
            nativePlayerView.installControls(playerControls);
            playerControls.setVisibility(View.VISIBLE);
            removeWebOverlay();
        }
        roomSurface=false;
        if(videoWebView!=null)videoWebView.evaluateJavascript("window.__twSurface?.stop()",null);
    }
    private void placeSurfaceControls(boolean full){
        FrameLayout host=full?fullscreenContainer:videoContainer;
        ((ViewGroup)playerControls.getParent()).removeView(playerControls);
        removeWebOverlay();
        addWebOverlay(host);
        host.addView(playerControls,new FrameLayout.LayoutParams(-1,-1));
        playerControls.setFullscreenButtonState(full);
    }
    private void bindSurfaceControls(){
        final int page=videoPageGeneration;
        playerControls.bindSurface(new SurfacePlayback((action,value)->{
            if(page!=videoPageGeneration || !roomSurface || finding || !foreground || destroyed)return;
            videoWebView.evaluateJavascript("window.__twSurface?.control("+js(action)+","+value+")",null);
        }));
        placeSurfaceControls(false);
    }
    private void retryCurrentSurface(){
        cancelHandoff();++videoPageGeneration;
        clearSurface();
        preparationFailure="";lastDiscovery=0;lastActiveCandidate="";activeCandidateCount=0;
        preparation.start(android.os.SystemClock.elapsedRealtime());
        prepareMutedPage();
        setStatus("网页播放器已切换，正在重新核对本集…");
        prepareBuiltin();
    }
    private void tryRoomSurface(){
        if(!preparingBuiltin() || !guardEpisodeMedia() || !currentProgramPage() || protectedPage || awaitingEpisode
            || surfaceScript.isEmpty() || nativeHandoffPage==videoPageGeneration || !preparation.active(android.os.SystemClock.elapsedRealtime()))return;
        final int page=videoPageGeneration;
        final long revision=programRevision;
        final String p="{source:"+js(programSelection.source)+",item:"+js(programSelection.item)+",episode:"+js(programSelection.episode)+"}";
        videoWebView.evaluateJavascript(surfaceScript+"window.__twSurface?.probe("+p+")",result->{
            if(!"true".equals(result) || page!=videoPageGeneration || revision!=programRevision || destroyed)return;
            if(!preparingBuiltin() || !currentProgramPage() || protectedPage || awaitingEpisode || episodePicker.isOpen() ||
                nativeHandoffPage==page || activeCandidateCount>0 || !preparation.active(android.os.SystemClock.elapsedRealtime())){clearSurface();return;}
            ++videoPageGeneration;
            roomSurface=true;preferWebThisPage=true;readyWebSamples=0;
            preparation.stop();
            resumeMediaPage(videoWebView,true);
            bindSurfaceControls();
            applyWebPicture(false);
            watchForNative();
            showVideoTab();setStatus("兼容播放 · 已接上当前视频");
        });
    }
    private static boolean confirmedMedia(JSONObject details) {
        return details!=null && details.optBoolean("confirmed") && details.optBoolean("visible") && details.optDouble("duration",0)>0;
    }
    private static boolean playableCandidate(String url, JSONObject details) {
        return MediaSourcePolicy.playable(url,confirmedMedia(details),details!=null && details.optBoolean("attached")
            && "application/x-mpegURL".equals(details.optString("mime")));
    }
    private boolean featureCandidate(JSONObject candidate) {
        double duration=candidate.optDouble("duration",0);
        return candidate.optBoolean("visible") && candidate.optBoolean("feature")
            && (duration>=120 || (guardEpisodeMedia() && duration>30 && candidate.optDouble("position",0)>0));
    }
    private void cancelHandoff() {
        nativeHandoffPage=-1;
        nativeHandoffToken++;
    }
    private void openNative(String url, double position) {
        openNative(url,position,false);
    }
    private void openNative(String url, double position,boolean automatic) {
        if(finding || awaitingEpisode)return;
        if(guardEpisodeMedia()){
            final int page=videoPageGeneration;final long revision=programRevision;
            final boolean webMode=preferWebThisPage;
            final boolean autoReturn=automatic;
            if(nativeHandoffPage==page)return;
            nativeHandoffPage=page;
            final int token=++nativeHandoffToken;
            // Re-read the current player and selected episode at the actual
            // handoff, including manually selected candidates. Never trust an
            // earlier list entry or a callback from a previous room revision.
            JSONObject selected=mediaCandidates.get(url);
            final double sample=selected!=null?selected.optDouble("frameSample",-1):-1;
            final String salt=selected!=null?selected.optString("salt"):"";
            Runnable verify=new Runnable(){
                int attempts;
                boolean current(){
                    if(token!=nativeHandoffToken)return false;
                    if(destroyed || !foreground || !sessionActive || finding || awaitingEpisode || preferWebThisPage!=webMode
                        || nativePlayer.isActive() || page!=videoPageGeneration || revision!=programRevision || !currentProgramPage()){
                        cancelHandoff();return false;
                    }
                    return true;
                }
                @Override public void run(){
                    if(current())videoWebView.evaluateJavascript(mediaScanScript(),this::check);
                }
                void check(String raw){
                    if(!current())return;
                    boolean waiting=false;
                    try{
                        JSONObject scan=new JSONObject(raw);
                        if(!scan.optBoolean("episodeMatched")){if(!webMode)invalidateEpisodeMedia();return;}
                        if(scan.optBoolean("protectedVideo")){protectedPage=true;mediaCandidates.clear();updatePlaybackGate();return;}
                        if(!scan.optBoolean("episodeSettled") || scan.optInt("longFormPlayers")!=1)return;
                        if(autoReturn && (episodePicker.isOpen() || (fullscreenView==null && !videoContainer.isShown())))return;
                        JSONArray rows=scan.optJSONArray("candidates");
                        if(rows!=null)for(int i=0;i<rows.length();i++){
                            JSONObject candidate=rows.getJSONObject(i);
                            if(!featureCandidate(candidate) || !salt.equals(candidate.optString("salt")) || !resolveFrameCandidate(candidate))continue;
                            if(!url.equals(candidate.optString("url")))continue;
                            double currentPosition=candidate.optDouble("position",0);
                            if(autoReturn && (webMode && !assisting() || !candidate.optBoolean("decoded") || !candidate.optBoolean("attached") || !candidate.optBoolean("active")
                                || !Double.isFinite(currentPosition) || currentPosition<position))return;
                            if(sample>=0 && candidate.optDouble("frameSample",-1)<=sample){
                                // Poll this same observation only; never accept stale evidence.
                                if(++attempts<9){
                                    waiting=mainHandler.postDelayed(this,230);
                                    return;
                                }
                                break;
                            }
                            currentHistoryContext=scan.optJSONObject("episodeContext");historyContextPage=page;
                            mediaCandidates.put(url,candidate);openNativeConfirmed(url,autoReturn?currentPosition:position);return;
                        }
                        mediaCandidates.remove(url);lastActiveCandidate="";activeCandidateCount=0;
                        setStatus("视频线路已变化，正在重新核对本集…");
                    }catch(Exception ignored){setStatus("尚未核对到本集的视频，请重试或换源。");}
                    finally{if(!waiting && token==nativeHandoffToken)cancelHandoff();}
                }
            };
            // Also release the lock if the WebView never invokes its callback.
            mainHandler.postDelayed(()->{if(token==nativeHandoffToken)cancelHandoff();},3000);
            if(sample<0)verify.run();
            else mainHandler.postDelayed(verify,160);
            return;
        }
        openNativeConfirmed(url,position);
    }
    private void openNativeConfirmed(String url, double position) {
        if(finding || awaitingEpisode)return;
        JSONObject details=mediaCandidates.get(url);
        if (!playableCandidate(url,details) || UrlPolicy.normalizeHttpsUrl(url).isEmpty() || protectedPage || MediaSourcePolicy.preferWeb(sourcePageUrl)) return;
        stopPeer();
        mountNative(url,position,details);
    }
    private void mountNative(String url,double position,JSONObject details) {
        boolean fromWeb=assisting() || (guardEpisodeMedia() && details!=null && details.optBoolean("active")
            && details.optBoolean("decoded") && position>0),keepFullscreen=fullscreenView!=null;
        preparation.cancelAssist();
        mainHandler.removeCallbacks(prepareTick);
        setPageMuted(videoWebView,true);
        preferWebThisPage=false;
        clearSurface();
        // Keep confirmed episode identity separate from the retained webpage.
        nativeHistoryContext=historyContextPage==videoPageGeneration?currentHistoryContext:null;
        if(nativeHistoryContext==null && currentProgramPage() && programSelection!=null && programSelection.exact())try {
            nativeHistoryContext=new JSONObject().put("program",new JSONObject().put("source",programSelection.source)
                .put("item",programSelection.item).put("episode",programSelection.episode));
        }catch(Exception ignored){}
        hideFullscreenVideo();
        destroyCompanion();
        if(resolverPageReady && (programRevision==0 || currentProgramPage())) {
            handoffUrl=url;
            webHandoff.begin(videoPageGeneration,programRevision,fromWeb);
            videoWebView.evaluateJavascript(handoffScript+(fromWeb?"('handoff')":"('hold')"),null);
        }
        videoWebView.setVisibility(View.GONE);
        nativePlayerView.setVisibility(View.VISIBLE);
        String referer = details!=null && "no-referrer".equals(details.optString("referrerPolicy")) ? "" : MediaSourcePolicy.origin(sourcePageUrl);
        if(recoveryPosition>=0){if(!fromWeb)position=recoveryPosition;recoveryPosition=-1;}
        if(peerStream!=null)nativePlayer.openPeer(peerStream,position);
        else nativePlayer.open(url, playbackHeaders.snapshot(url,referer,videoWebView.getSettings().getUserAgentString()), position,
            details!=null && "application/x-mpegURL".equals(details.optString("mime")));
        if(nativeFullscreen) {
            mainContent.setVisibility(View.GONE);
            updateRoomControls();
        } else showVideoTab();
        if(keepFullscreen)enterNativeFullscreen();
    }

    private void completeNativeHandoff() {
        if(peerStream!=null)peerDecoded=true;
        if(destroyed || !sessionActive || finding || !nativePlayer.isActive())return;
        if(!webHandoff.commit(videoPageGeneration,programRevision))return;
        handoffUrl=failedHandoffUrl="";
        ++videoPageGeneration;
        // Only a decoded native frame permits disposing the fallback document.
        videoWebView.loadUrl("about:blank");
    }

    private boolean canAssist(boolean decoderPending){
        return preparingBuiltin() && guardEpisodeMedia() && resolverPageReady && currentProgramPage()
            && !awaitingEpisode && !protectedPage && preparationFailure.isEmpty()
            && nativeHandoffPage!=videoPageGeneration && activeCandidateCount==0 && !surfaceScript.isEmpty()
            && videoContainer.isShown() && (episodePicker==null || !episodePicker.isOpen() && !episodePicker.findingReplacement())
            && preparation.shouldAssist(android.os.SystemClock.elapsedRealtime(),decoderPending);
    }
    private boolean assisting(){
        return preferWebThisPage && preparation.wantsReturn(videoPageGeneration);
    }
    private void watchForNative(){
        if(!preferWebThisPage || !guardEpisodeMedia() || protectedPage || MediaSourcePolicy.preferWeb(requestedPageUrl))return;
        preparation.assist(videoPageGeneration,android.os.SystemClock.elapsedRealtime());
        lastDiscovery=0;activeCandidateCount=0;lastActiveCandidate="";
        mainHandler.removeCallbacks(prepareTick);mainHandler.post(prepareTick);
    }
    private void startAssistedPlayback(boolean decoderPending){
        if(!canAssist(decoderPending))return;
        // Time spent scanning is not evidence of a playable video. Retry
        // behind the gate; only a verified surface can replace it automatically.
        prepareWaitingVideo();
    }
    private void returnToWeb() {
        preparation.cancelAssist();
        if(!sessionActive || finding || requestedPageUrl.isEmpty())return;
        clearSurface();
        // A later selection made inside the website may be a different episode.
        // Never carry a failed native player's local position into that video.
        recoveryPosition=-1;
        // This WebView owns the temporary blob URL. Reloading here used to
        // discard the episode/position that the gate had just confirmed.
        boolean keepPage=webPlayerReady() || (!nativePlayer.isActive() && resolverPageReady && currentProgramPage()
            && !awaitingEpisode && preparationFailure.isEmpty()) || (webHandoff.matches(videoPageGeneration,programRevision)
            && (programRevision==0 || currentProgramPage()) && resolverPageReady && !awaitingEpisode);
        webHandoff.clear();
        ++videoPageGeneration;exitNativeFullscreen();
        stopPeer();
        nativePlayer.release();
        nativePlayerView.setVisibility(View.GONE);
        videoWebView.setVisibility(View.VISIBLE);
        preferWebThisPage = true;
        mainHandler.removeCallbacks(prepareTick);
        resumeMediaPage(videoWebView,true);
        if(keepPage){
            readyWebSamples=0;showVideoTab();
            applyWebPicture(false);
            setStatus("已保留本集的网页播放器；如果画面暂停，点一下播放。");return;
        }
        sourcePageUrl=requestedPageUrl;
        awaitingEpisode=programSelection!=null && (!programSelection.exact() || programSelection.needsConfirmation());
        appliedProgramRevision=0;episodeStarted=System.currentTimeMillis();
        showVideoTab();
        videoWebView.loadUrl(sourcePageUrl);
    }

    private boolean canReturnFromGate(){
        return guardEpisodeMedia() && !protectedPage && !MediaSourcePolicy.preferWeb(requestedPageUrl)
            && !awaitingEpisode && resolverPageReady && currentProgramPage() && preparationFailure.isEmpty();
    }
    private boolean webPlayerReady() {
        return readyWebSamples>=2 && !awaitingEpisode && !protectedPage && !nativePlayer.isActive()
            && resolverPageReady && UrlPolicy.isHttpsWebUrl(videoWebView.getUrl()) && (programRevision==0 || currentProgramPage());
    }
    private void updatePlaybackGate() {
        if(playbackGate==null)return;
        boolean waiting=sessionActive && !finding && !preferWebThisPage && nativePlayer!=null && !nativePlayer.isActive();
        playbackGate.setVisibility(waiting?View.VISIBLE:View.GONE);
        videoWebView.setImportantForAccessibility(waiting?View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS:View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
        videoWebView.setFocusable(!waiting);
        // setFocusable(false) also clears touch-mode focus. Restore it when
        // the user switches to the original page to complete a form.
        videoWebView.setFocusableInTouchMode(!waiting);
        if(!waiting)return;
        playbackGate.findViewById(R.id.gateChange).setVisibility(programRevision==0 || !ownerKey.isEmpty() || guestSources()?View.VISIBLE:View.GONE);
        playbackGate.findViewById(R.id.gateChoices).setVisibility(!protectedPage && !mediaCandidates.isEmpty()?View.VISIBLE:View.GONE);
        boolean expired=!preparation.active(android.os.SystemClock.elapsedRealtime());
        boolean webOnly=protectedPage || MediaSourcePolicy.preferWeb(requestedPageUrl);
        boolean webReady=webPlayerReady();
        ((Button)playbackGate.findViewById(R.id.gateOriginal)).setText(canReturnFromGate()?"网页播放，自动接回":webReady?"用网页播放本集":"手动打开原网页");
        playbackGate.findViewById(R.id.gateRetry).setVisibility(expired && !webOnly?View.VISIBLE:View.GONE);
        String note=peerStream!=null?"正在尝试 P2P，连不上会自动切回网页解析…":
            webOnly?"这个来源需要在原网页播放。":!preparationFailure.isEmpty()?preparationFailure:
            webReady?(expired?"已找到本集，暂时只能用网页播放。":"网页已经加载本集，正在尝试兼容播放。"):
            !resolverPageReady?(expired?"播放页加载超时，可以重新识别或换源。":"正在加载本集的播放页 · "+videoWebView.getProgress()+"%"):
            awaitingEpisode?(expired?"未能确认所选集数，未切换到其他视频。":"正在核对所选集数…"):
            expired?(mediaCandidates.isEmpty()?(scanDiagnostic.isEmpty()?"没有识别到可内置播放的视频。":scanDiagnostic):"找到了视频线路，但无法确定哪条是正片。可点「选线路」。"):
            canAssist(false) && mediaCandidates.isEmpty()?"正在检查本集画面，确认后自动播放…":
            "正在识别本集的视频（还剩 "+preparation.secondsLeft(android.os.SystemClock.elapsedRealtime())+" 秒）…";
        ((TextView)playbackGate.findViewById(R.id.gateMessage)).setText(note);
        if((expired || webReady) && foreground)setStatus(webReady?"网页播放器已就绪，可直接继续本集。":note);
    }

    private void chooseEnhancement(){
        boolean web=preferWebThisPage && !nativePlayer.isActive();
        String[] labels=web?new String[]{"关闭（原画）","效率档 · 轻微调色","质量档 · 适中调色","超清增强 · 加强调色"}:AnimeEnhancement.LABELS;
        new AlertDialog.Builder(this)
            .setTitle(web?"画质增强 · 网页仅调色，对应档位将在内置播放时生效":"本机画质增强")
            .setSingleChoiceItems(labels,nativePlayer.enhancement(),(dialog,index)->{
                dialog.dismiss();
                nativePlayer.setEnhancement(index);
                applyWebPicture(true);
            }).setNegativeButton("取消",null).show();
    }
    private void applyWebPicture(boolean notify){
        if(!preferWebThisPage || nativePlayer.isActive() || !foreground || finding || pictureScript.isEmpty())return;
        int page=videoPageGeneration,mode=nativePlayer.enhancement();
        videoWebView.evaluateJavascript(pictureScript+"("+js(protectedPage?"off":AnimeEnhancement.MODES[mode])+")",ok->{
            if(notify && mode!=0 && page==videoPageGeneration && preferWebThisPage && (protectedPage || !"true".equals(ok)))
                Toast.makeText(this,"当前网页不支持调色。已保存档位，内置播放时生效。",Toast.LENGTH_LONG).show();
        });
    }

    private void choosePlayback() {
        final int page=videoPageGeneration;
        List<String> urls = new ArrayList<>(mediaCandidates.keySet());
        List<String> labels = new ArrayList<>();
        labels.add("手动打开原网页");
        labels.add(preferWebThisPage && guardEpisodeMedia() && currentProgramPage() && !protectedPage?"接回内置播放（保留当前网页）":"重新尝试内置播放");
        for (String url : urls) labels.add("内置播放：" + MediaSourcePolicy.displayName(url));
        new AlertDialog.Builder(this).setTitle(urls.isEmpty() ? "暂未识别到可内置播放的资源" : "选择播放方式")
            .setItems(labels.toArray(new String[0]), (dialog, index) -> {
                if(page!=videoPageGeneration || !sessionActive || finding){reportError("影片已切换，请重新选择播放方式。");return;}
                if (index == 0) { returnToWeb(); }
                else if (index == 1) { retryCurrentProgram(); }
                else {
                    String url = urls.get(index - 2);
                    JSONObject details = mediaCandidates.get(url);
                    if(details==null){reportError("线路已经变化，请重新选择。");return;}
                    preparation.cancelAssist();cancelHandoff();
                    openNative(url, details.optDouble("position", 0));
                }
            }).setNegativeButton("取消", null).show();
    }

    private void chooseSample() {
        String[] titles = {"Big Buck Bunny · 预告片", "Sintel · 预告片"};
        String[] urls = {
            "https://media.w3.org/2010/05/bunny/trailer.mp4",
            "https://media.w3.org/2010/05/sintel/trailer.mp4"
        };
        new AlertDialog.Builder(this).setTitle("先用公开影片测试播放与同步")
            .setItems(titles, (dialog, index) -> videoUrlInput.setText(urls[index]))
            .setNegativeButton("取消", null).show();
    }

    private void setStatus(String text) {
        statusText.setText(text);
        ((TextView)findViewById(R.id.setupStatus)).setText(text);
        if(sessionActive && !finding)updatePlaybackStatus();
    }
    private void updatePlaybackStatus() {
        boolean ready=nativePlayer!=null && nativePlayer.isActive() && statusText.getText().toString().startsWith("内置播放已就绪")
            || roomSurface && statusText.getText().toString().startsWith("兼容播放 · 已接上");
        statusText.setVisibility(ready?View.GONE:View.VISIBLE);
    }

    private void hideKeyboard() {
        View focused = getCurrentFocus();
        if (focused == null) return;
        InputMethodManager manager = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        if (manager != null) manager.hideSoftInputFromWindow(focused.getWindowToken(), 0);
    }

    private void readSharedText(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        if (!"text/plain".equals(intent.getType())) return;
        String shared = intent.getStringExtra(Intent.EXTRA_TEXT);
        if (shared == null || shared.trim().isEmpty()) return;
        String room = UrlPolicy.extractRoom(shared, SERVER_HOST);
        if (!room.isEmpty()) {
            roomInput.setText(shared.trim());
        } else {
            String url = UrlPolicy.extractFirstHttpsUrl(shared);
            if (!url.isEmpty()) videoUrlInput.setText(url);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        showSetup();
        readSharedText(intent);
        if(!videoUrlInput.getText().toString().isEmpty())setEntryAdvanced(true);
    }

    private boolean keepVerification() {
        return preferences.getBoolean(KEEP_VERIFICATION,false);
    }

    private void renderVerificationChoice() {
        if(destroyed || verificationChoice.isEmpty() || !CatalogMetadataPolicy.catalogue(catalogWebView.getUrl(),SERVER_ORIGIN))return;
        catalogWebView.evaluateJavascript(verificationChoice+"("+js(SERVER_ORIGIN)+","+keepVerification()+")",null);
    }

    private void confirmVerificationChoice() {
        boolean enabled=keepVerification();
        AlertDialog.Builder dialog=new AlertDialog.Builder(this)
            .setTitle(enabled?"保留验证已开启":"开启保留验证？")
            .setMessage("开启后，在推荐首页按返回会回到桌面，退出房间并停止视频和语音。片源验证页会留在后台，方便下次找片。\n\n仅建议在个人设备上开启。系统清理后台或网站要求重新验证时，仍需手动验证。")
            .setNegativeButton("取消",null)
            .setPositiveButton(enabled?"关闭保留":"开启保留",(d,w)->{
                preferences.edit().putBoolean(KEEP_VERIFICATION,!enabled).apply();
                renderVerificationChoice();
            });
        if(enabled)dialog.setNeutralButton("彻底退出",(d,w)->finishAndRemoveTask());
        dialog.show();
    }

    // The click must be a real gesture. Only that click can authorize a delayed
    // result from this document; never loosen the normal navigation checks.
    private int quickPlayEpoch;
    private boolean quickPlayActive(int epoch, int flow) {
        return !destroyed && foreground && finding && !originalFinderActive && !requestBusy
            && epoch==quickPlayEpoch && flow==flowGeneration
            && CatalogMetadataPolicy.catalogue(catalogWebView.getUrl(),SERVER_ORIGIN);
    }
    private void awaitQuickPlay(String token, int epoch, int flow, long until) {
        if(!quickPlayActive(epoch,flow) || android.os.SystemClock.elapsedRealtime()>=until)return;
        String script="location.origin==="+js(SERVER_ORIGIN)+" && (location.pathname==='/' || location.pathname==='/discover')"
            +" && window.TogetherWatchCatalogNavigation?.takeQuickPlay?.("+js(token)+")";
        catalogWebView.evaluateJavascript(script,raw->{
            if(!quickPlayActive(epoch,flow) || android.os.SystemClock.elapsedRealtime()>=until)return;
            String path;
            try {path=new JSONArray("["+raw+"]").optString(0,"");}catch(Exception invalid){return;}
            if("pending".equals(path)){
                mainHandler.postDelayed(()->awaitQuickPlay(token,epoch,flow,until),160);
                return;
            }
            if(!path.startsWith("/discover/play/") || path.length()>640)return;
            ProgramPolicy.Selection selected=ProgramPolicy.handoff(SERVER_ORIGIN+path,SERVER_ORIGIN);
            if(selected!=null && selected.exact()){
                ++quickPlayEpoch;
                chooseSelection(selected);
            }
        });
    }

    private final class FinderPageClient extends WebViewClient {
        private final boolean catalogue;
        FinderPageClient(boolean catalogue) {this.catalogue=catalogue;}
        @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request) {
            if(!request.isForMainFrame())return !"https".equalsIgnoreCase(request.getUrl().getScheme());
            String url=request.getUrl().toString();
            if(catalogue) {
                // Only explicit actions from our first-party catalogue may
                // select a room source. Source sites receive no native bridge.
                if(!finding || !request.hasGesture() || !UrlPolicy.isTrustedServerUrl(view.getUrl(),SERVER_HOST))return true;
                ++quickPlayEpoch;
                String quickPrefix=SERVER_ORIGIN+"/client/quick-play/";
                if(url.startsWith(quickPrefix)){
                    String token=url.substring(quickPrefix.length());
                    if(view==catalogWebView && token.matches("[0-9]{1,16}-[0-9]{1,9}"))
                        awaitQuickPlay(token,quickPlayEpoch,flowGeneration,android.os.SystemClock.elapsedRealtime()+18000);
                    return true;
                }
                if(url.equals(SERVER_ORIGIN+"/client/keep-verification")) {
                    if(foreground && !originalFinderActive && view==catalogWebView && CatalogMetadataPolicy.catalogue(view.getUrl(),SERVER_ORIGIN))
                        confirmVerificationChoice();
                    return true;
                }
                if(url.equals(SERVER_ORIGIN+"/downloads")){clientUpdates.check(true);return true;}
                if(url.equals(SERVER_ORIGIN+"/#roomEntry")) {
                    showSetup();roomInput.setText("");videoUrlInput.setText("");return true;
                }
                if(url.equals(SERVER_ORIGIN+"/") || url.equals(SERVER_ORIGIN+"/discover")) {
                    view.evaluateJavascript("window.TogetherWatchCatalogNavigation?.home()",null);return true;
                }
                ProgramPolicy.Selection selection=ProgramPolicy.handoff(url,SERVER_ORIGIN);
                if(selection!=null){chooseSelection(selection);return true;}
                if(!UrlPolicy.normalizeHttpsUrl(url).isEmpty())openFinderPage(url);
                return true;
            }
            return UrlPolicy.normalizeHttpsUrl(url).isEmpty();
        }
        @Override public void onPageFinished(WebView view,String url) {
            if(catalogue){renderVerificationChoice();return;}
            if(!foreground || !finding || !originalFinderActive)parkMediaPage(view);
            else if(!pageLayoutScript.isEmpty())view.evaluateJavascript(pageLayoutScript,null);
        }
        @Override public void onPageStarted(WebView view,String url,Bitmap icon) {
            if(catalogue && catalogMetadata!=null){++quickPlayEpoch;catalogMetadata.navigation();}
        }
        @Override public void onReceivedError(WebView view,WebResourceRequest request,WebResourceError error) {
            if(finding && request.isForMainFrame())reportError("找片页面加载失败，可返回上一步或稍后重试。");
        }
        @Override public void onReceivedSslError(WebView view,SslErrorHandler handler,android.net.http.SslError error) {handler.cancel();}
    }

    private final class VideoPageClient extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            // Keep only public request context in this document's bounded cache.
            // Credentials are not copied; no request context goes to the server.
            String url = request.getUrl().toString();
            int generation = videoPageGeneration;
            if (UrlPolicy.isHttpsWebUrl(url)) mainHandler.post(() -> {
                if (generation == videoPageGeneration && !nativePlayer.isActive()) {
                    playbackHeaders.observe(url,request.getRequestHeaders());
                    if (MediaSourcePolicy.isMedia(url)) rememberCandidate(url, null);
                }
            });
            return null;
        }
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if(finding && request.isForMainFrame() && request.hasGesture()
                    && UrlPolicy.isTrustedServerUrl(view.getUrl(),SERVER_HOST)
                    && uri.toString().equals(SERVER_ORIGIN+"/")) {
                showFinder();return true;
            }
            if(finding && request.isForMainFrame() && request.hasGesture()
                    && UrlPolicy.isTrustedServerUrl(view.getUrl(),SERVER_HOST)
                    && uri.toString().equals(SERVER_ORIGIN+"/#roomEntry")) {
                showSetup();roomInput.setText("");videoUrlInput.setText("");
                setStatus("粘贴朋友的邀请链接或房间号，确认后加入同一个房间。");return true;
            }
            ProgramPolicy.Selection selected=ProgramPolicy.handoff(uri.toString(),SERVER_ORIGIN);
            if(request.isForMainFrame() && selected!=null) {
                if(finding && request.hasGesture() && UrlPolicy.isTrustedServerUrl(view.getUrl(),SERVER_HOST))chooseSelection(selected);
                else reportError("请在找片页点击具体集数后创建房间。");
                return true;
            }
            if ("https".equalsIgnoreCase(uri.getScheme()) && !UrlPolicy.normalizeHttpsUrl(uri.toString()).isEmpty()) {
                return false;
            }
            setStatus("已阻止非 HTTPS 或本地地址：" + uri.getScheme());
            return true;
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap favicon) {
            super.onPageStarted(view, url, favicon);
            if(roomSurface){
                if(fullscreenView==videoWebView)hideFullscreenVideo();
                clearSurface();preferWebThisPage=false;
                readyWebSamples=0;mediaCandidates.clear();
                preparation.start(android.os.SystemClock.elapsedRealtime());
                prepareMutedPage();
                updatePlaybackGate();mainHandler.removeCallbacks(prepareTick);mainHandler.post(prepareTick);
            }
            if ("about:blank".equals(url)) return;
            boolean resumeAssist=assisting() && guardEpisodeMedia() && programSelection.page.equals(url);
            preparation.cancelAssist();cancelHandoff();
            webHandoff.clear();
            playbackHeaders.clear();
            resolverPageReady=false;
            scanDiagnostic="";readyWebSamples=0;
            finishPlayerHold(false);
            videoLoading=true;
            videoPageGeneration += 1;
            if(!preferWebThisPage && programSelection!=null && programSelection.needsConfirmation())awaitingEpisode=true;
            protectedPage = false;
            if(resumeAssist)watchForNative();
            mediaCandidates.clear();
            lastActiveCandidate = "";
            activeCandidateCount = 0;
            if(!finding)sourcePageUrl = url;
            destroyCompanion();
            if(!finding)setStatus("网页加载中…");
        }

        @Override public void onPageCommitVisible(WebView view,String url) {
            super.onPageCommitVisible(view,url);
            if(url.equals(view.getUrl()) && UrlPolicy.isHttpsWebUrl(url))resolverPageReady=true;
        }
        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            if(!url.equals(view.getUrl()))return;
            resolverPageReady=UrlPolicy.isHttpsWebUrl(url);
            videoLoading=false;
            if(!pageLayoutScript.isEmpty())view.evaluateJavascript(pageLayoutScript,null);
            if(finding || !foreground){parkMediaPage(view);return;}
            if (!sessionActive || nativePlayer.isActive() || !UrlPolicy.isHttpsWebUrl(url)) return;
            int generation = videoPageGeneration;
            if(programRevision>0){
                if(awaitingEpisode && currentProgramPage())episodeStarted=System.currentTimeMillis();
                setStatus("网页已打开，正在确认房间片源与播放器…");return;
            }
            // Both room types use the local timing bridge; no bookmarklet popup.
            setStatus("网页已打开，正在识别播放器并连接房间同步…");
            discoverMedia();
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            super.onReceivedError(view, request, error);
            if (!finding && request.isForMainFrame()) {
                if(preparingBuiltin() && view.getUrl()!=null && view.getUrl().equals(request.getUrl().toString())){
                    preparationFailure="播放页没有加载成功，请重新识别或换源。";preparation.stop();updatePlaybackGate();
                    if(requestedPageUrl.equals(request.getUrl().toString()) &&
                        (error.getErrorCode()==ERROR_CONNECT || error.getErrorCode()==ERROR_TIMEOUT || error.getErrorCode()==ERROR_HOST_LOOKUP))
                        findReplacement(videoPageGeneration,true);
                }
                statusText.setVisibility(View.VISIBLE);
                setStatus("网页加载失败，可返回找片重试：" + error.getDescription());
            }
        }

        @Override
        public void onReceivedSslError(WebView view, SslErrorHandler handler, android.net.http.SslError error) {
            handler.cancel();
            if(finding)return;
            statusText.setVisibility(View.VISIBLE);
            setStatus("网页证书异常，已停止访问");
        }
    }

    private final class VideoChromeClient extends WebChromeClient {
        @Override public void onPermissionRequest(PermissionRequest request) {runOnUiThread(request::deny);}
        @Override
        public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
            if(view==videoWebView && !preferWebThisPage)return false;
            if(finding || programRevision>0) {
                if(!isUserGesture)return false;
                final boolean wasFinding=finding;
                final boolean trustedOrigin=UrlPolicy.isTrustedServerUrl(view.getUrl(),SERVER_HOST);
                final int popupGeneration=videoPageGeneration;
                closeRoutingPopup();
                WebView popup=new WebView(MainActivity.this);
                routingPopup=popup;
                configureWebView(popup,false);
                // No third-party JS runs in this temporary routing window.
                popup.getSettings().setJavaScriptEnabled(false);
                popup.setWebViewClient(new WebViewClient(){
                    private boolean routed;
                    private void route(String url){
                        if(routed || "about:blank".equals(url))return;routed=true;
                        if(destroyed || routingPopup!=popup || popupGeneration!=videoPageGeneration){mainHandler.post(()->{if(routingPopup==popup)closeRoutingPopup();});return;}
                        ProgramPolicy.Selection selected=ProgramPolicy.handoff(url,SERVER_ORIGIN);
                        if(wasFinding && finding && trustedOrigin && selected!=null)chooseSelection(selected);
                        else if(!UrlPolicy.normalizeHttpsUrl(url).isEmpty() && selected==null) {
                            if(wasFinding && finding)openFinderPage(url);else if(!wasFinding)videoWebView.loadUrl(url);
                        }
                        mainHandler.post(()->{if(routingPopup==popup)closeRoutingPopup();});
                    }
                    @Override public boolean shouldOverrideUrlLoading(WebView w,WebResourceRequest r){route(r.getUrl().toString());return true;}
                    @Override public void onPageStarted(WebView w,String url,Bitmap icon){w.stopLoading();route(url);}
                    @Override public void onReceivedSslError(WebView w,SslErrorHandler handler,android.net.http.SslError error){handler.cancel();}
                });
                WebView.WebViewTransport transport=(WebView.WebViewTransport)resultMsg.obj;
                transport.setWebView(popup);resultMsg.sendToTarget();
                mainHandler.postDelayed(()->{if(routingPopup==popup)closeRoutingPopup();},15000);return true;
            }
            destroyCompanion();
            companionWebView = new WebView(MainActivity.this);
            configureWebView(companionWebView, false);
            companionWebView.setWebViewClient(new CompanionPageClient());
            companionWebView.setWebChromeClient(new WebChromeClient());
            popupContainer.addView(companionWebView, new FrameLayout.LayoutParams(1, 1));

            WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
            transport.setWebView(companionWebView);
            resultMsg.sendToTarget();
            return true;
        }

        @Override
        public void onCloseWindow(WebView window) {
            destroyCompanion();
        }

        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            if(!finding && (!preferWebThisPage || roomSurface)){callback.onCustomViewHidden();return;}
            showFullscreenVideo(view, callback);
        }

        @Override
        public void onHideCustomView() {
            hideFullscreenVideo();
        }
    }

    private final class CompanionPageClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return !UrlPolicy.isTrustedServerUrl(request.getUrl().toString(), SERVER_HOST);
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap favicon) {
            super.onPageStarted(view, url, favicon);
            if (!"about:blank".equals(url) && !UrlPolicy.isTrustedServerUrl(url, SERVER_HOST)) {
                mainHandler.post(MainActivity.this::destroyCompanion);
            }
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            if (!UrlPolicy.isTrustedServerUrl(url, SERVER_HOST) || !url.contains("/companion")) return;
            String script = "(function(){"
                + "localStorage.setItem('tw_last_room'," + js(activeRoom) + ");"
                + "localStorage.setItem('tw_username'," + js(activeNickname) + ");"
                + "const room=document.getElementById('webCompanionRoom');if(room)room.value=" + js(activeRoom) + ";"
                + "const name=document.getElementById('webCompanionUsername');if(name)name.value=" + js(activeNickname) + ";"
                + "setTimeout(function(){document.getElementById('webCompanionConnect')?.click();},250);"
                + "return true;})()";
            view.evaluateJavascript(script, ignored -> setStatus("同步助手已启动，请等待播放器识别"));
        }

        @Override
        public void onReceivedSslError(WebView view, SslErrorHandler handler, android.net.http.SslError error) {
            handler.cancel();
        }
    }

    private final class RoomChromeClient extends WebChromeClient {
        @Override
        public void onPermissionRequest(PermissionRequest request) {
            runOnUiThread(() -> handleRoomPermissionRequest(request));
        }

        @Override
        public void onPermissionRequestCanceled(PermissionRequest request) {
            if (pendingAudioPermission == request) pendingAudioPermission = null;
        }

        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            showFullscreenVideo(view, callback);
        }

        @Override
        public void onHideCustomView() {
            hideFullscreenVideo();
        }
    }

    private void handleRoomPermissionRequest(PermissionRequest request) {
        if (!foreground || !sessionActive || !trustedRoomPage() || !UrlPolicy.isTrustedServerUrl(request.getOrigin().toString(), SERVER_HOST)) {
            request.deny();
            return;
        }
        boolean asksForAudio = Arrays.asList(request.getResources())
            .contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE);
        if (!asksForAudio) {
            request.deny();
            return;
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
            request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
            return;
        }
        cancelPendingMicrophone();pendingAudioPermission = request;
        requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQUEST_MICROPHONE);
    }

    private void cancelPendingMicrophone() {
        if (pendingAudioPermission != null) pendingAudioPermission.deny();
        pendingAudioPermission = null;
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQUEST_MICROPHONE || pendingAudioPermission == null) return;
        PermissionRequest request = pendingAudioPermission;
        pendingAudioPermission = null;
        if (foreground && sessionActive && trustedRoomPage()
            && UrlPolicy.isTrustedServerUrl(request.getOrigin().toString(),SERVER_HOST)
            && grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
        } else {
            request.deny();
            Toast.makeText(this, "未取得当前房间的麦克风授权。可到系统设置 → 应用 → 一起看 → 权限开启麦克风，再点加入语音。", Toast.LENGTH_LONG).show();
        }
    }

    private void fetchAndInjectHelper(int generation, String pageUrl) {
        networkExecutor.execute(() -> {
            try {
                String source = downloadUtf8(HELPER_URL + "?v=" + System.currentTimeMillis());
                mainHandler.post(() -> injectHelperIfCurrent(source, generation, pageUrl));
            } catch (IOException error) {
                mainHandler.post(() -> {
                    if (generation == videoPageGeneration && !destroyed && !nativePlayer.isActive())
                        setStatus("同步助手下载失败，可在「更多 → 播放方式与故障处理」中重试");
                });
            }
        });
    }

    private String downloadUtf8(String rawUrl) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(rawUrl).openConnection();
        connection.setConnectTimeout(10_000);
        connection.setReadTimeout(15_000);
        connection.setInstanceFollowRedirects(false);
        connection.setRequestProperty("Accept", "application/javascript,text/javascript");
        connection.setRequestProperty("User-Agent", "TogetherWatchAndroid/" + BuildConfig.VERSION_NAME);
        try {
            if (connection.getResponseCode() != HttpURLConnection.HTTP_OK) {
                throw new IOException("helper HTTP " + connection.getResponseCode());
            }
            try (InputStream input = connection.getInputStream();
                 ByteArrayOutputStream output = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[8192];
                int total = 0;
                int read;
                while ((read = input.read(buffer)) != -1) {
                    total += read;
                    if (total > MAX_HELPER_BYTES) throw new IOException("helper too large");
                    output.write(buffer, 0, read);
                }
                return new String(output.toByteArray(), StandardCharsets.UTF_8);
            }
        } finally {
            connection.disconnect();
        }
    }

    private void injectHelperIfCurrent(String source, int generation, String expectedUrl) {
        if (destroyed || !foreground || finding || programRevision>0 || !sessionActive || nativePlayer.isActive() || generation != videoPageGeneration) return;
        if (videoWebView.getUrl() == null || !videoWebView.getUrl().equals(expectedUrl)) return;
        String payload = source + "\n;window.TogetherWatchBookmarklet?.start(" + js(SERVER_ORIGIN) + ");";
        videoWebView.evaluateJavascript(payload, ignored -> mainHandler.postDelayed(() -> {
            if (destroyed || nativePlayer.isActive() || generation != videoPageGeneration) return;
            videoWebView.evaluateJavascript(
                "Boolean(window.__TW_BOOKMARK_COMPANION__)",
                ready -> setStatus("true".equals(ready)
                    ? "助手已加载：正在连接房间并寻找播放器"
                    : "该网页暂未启动助手，请尝试刷新或换用受支持页面")
            );
        }, 700));
    }

    private void destroyCompanion() {
        if (companionWebView == null) return;
        popupContainer.removeView(companionWebView);
        companionWebView.stopLoading();
        companionWebView.loadUrl("about:blank");
        companionWebView.destroy();
        companionWebView = null;
    }

    private void closeRoutingPopup() {
        if(routingPopup==null)return;
        WebView old=routingPopup;routingPopup=null;old.stopLoading();old.destroy();
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }

    private boolean containsTouch(View view, float x, float y) {
        if (view == null || !view.isShown()) return false;
        android.graphics.Rect r = new android.graphics.Rect();
        return view.getGlobalVisibleRect(r) && r.contains((int)x, (int)y);
    }

    private boolean touchesPlayerControl(View view, float x, float y) {
        if (!containsTouch(view,x,y)) return false;
        if (view instanceof TextView && view.isClickable() || view instanceof android.widget.ImageButton || view instanceof android.widget.SeekBar
                || view instanceof androidx.media3.ui.DefaultTimeBar
                || view instanceof android.widget.ImageView && view.isClickable()) return true;
        if (view instanceof ViewGroup) {
            ViewGroup group=(ViewGroup)view;
            for(int i=0;i<group.getChildCount();i++) if(touchesPlayerControl(group.getChildAt(i),x,y))return true;
        }
        return false;
    }

    @Override public boolean dispatchTouchEvent(MotionEvent event) {
        // The overlay handles unlock; system Back remains independent.
        if (playerControls!=null && playerControls.isLocked()) return super.dispatchTouchEvent(event);
        int action=event.getActionMasked();
        if(action==MotionEvent.ACTION_DOWN) {
            finishPlayerHold(false);
            playerTouchConsumed=false;
            holdX=event.getRawX();holdY=event.getRawY();holdDownTime=event.getDownTime();
            holdNativeMode=nativePlayer!=null && nativePlayer.isActive();
            holdTouchTarget=fullscreenView!=null?fullscreenView:holdNativeMode?nativePlayerView:videoWebView;
            touchCandidate=foreground && sessionActive && !finding && !awaitingEpisode && (holdNativeMode || !videoLoading)
                && containsTouch(holdTouchTarget,holdX,holdY) && !containsTouch(fullscreenControls,holdX,holdY)
                && !(holdNativeMode && touchesPlayerControl(nativePlayerView,holdX,holdY))
                && !(roomSurface && touchesPlayerControl(playerControls,holdX,holdY));
            if(touchCandidate) {
                int[] location=new int[2];holdTouchTarget.getLocationOnScreen(location);
                holdNx=(holdX-location[0])/Math.max(1,holdTouchTarget.getWidth());
                holdNy=(holdY-location[1])/Math.max(1,holdTouchTarget.getHeight());
                // Keep the seek bar / native fullscreen controls available for dragging.
                if(fullscreenView!=null && holdNy>.80f)touchCandidate=false;
                if(holdNativeMode && (holdX-location[0]<dp(24) || location[0]+holdTouchTarget.getWidth()-holdX<dp(24)))touchCandidate=false;
                if(touchCandidate && holdNativeMode) {
                    swipeOriginX=location[0];swipeOriginY=location[1];
                    swipeBrightnessBefore=getWindow().getAttributes().screenBrightness;
                    playerSwipe.begin(nativePlayer.gestureSession(),holdX-swipeOriginX,holdY-swipeOriginY,
                        holdTouchTarget.getWidth(),holdTouchTarget.getHeight(),ViewConfiguration.get(this).getScaledTouchSlop()*2,
                        nativePlayer.gesturePosition(),nativePlayer.gestureDuration(),nativePlayer.gestureSeekable(),
                        nativePlayer.gestureVolume(),currentWindowBrightness());
                }
            }
            doubleTapEligible=touchCandidate && holdNativeMode;
            doubleTapSession=holdNativeMode?nativePlayer.gestureSession():-1;
            if(touchCandidate && roomSurface && playerControls.surface()!=null && playerControls.surface().active()){
                doubleTapEligible=true;
                doubleTapSession=playerControls.surface().session();
            }
            if(!doubleTapEligible)playerDoubleTap.reset();
            if(touchCandidate) {
                final int token=holdToken;
                if(!holdNativeMode)videoWebView.evaluateJavascript(webHoldScript("canHold"),result->{
                    if(token==holdToken && touchCandidate)webHoldEligible="true".equals(result);
                });
                mainHandler.postDelayed(startPlayerHold,450);
            }
        } else if(action==MotionEvent.ACTION_POINTER_DOWN || action==MotionEvent.ACTION_CANCEL) {
            doubleTapEligible=false;
            playerDoubleTap.reset();
            boolean consumed=playerTouchConsumed;finishPlayerHold(false);
            if(action==MotionEvent.ACTION_CANCEL)playerTouchConsumed=false;
            if(consumed)return true;
        } else if(action==MotionEvent.ACTION_MOVE && touchCandidate) {
            if(Math.hypot(event.getRawX()-holdX,event.getRawY()-holdY)>ViewConfiguration.get(this).getScaledTouchSlop()){
                doubleTapEligible=false;playerDoubleTap.reset();
            }
            if(playerSwipe.armed && !holdRequested && !holdGestureActive) {
                if(!nativePlayer.isActive() || nativePlayer.gestureSession()!=playerSwipe.session) {
                    boolean consumed=playerTouchConsumed;finishPlayerHold(false);if(consumed)return true;
                } else {
                    int previous=playerSwipe.mode;
                    if(Math.hypot(event.getRawX()-holdX,event.getRawY()-holdY)>ViewConfiguration.get(this).getScaledTouchSlop()*2)
                        mainHandler.removeCallbacks(startPlayerHold);
                    int mode=playerSwipe.move(event.getRawX()-swipeOriginX,event.getRawY()-swipeOriginY);
                    if(mode!=PlayerSwipe.NONE) {
                        if(previous==PlayerSwipe.NONE) {
                            mainHandler.removeCallbacks(startPlayerHold);playerTouchConsumed=true;
                            MotionEvent cancel=MotionEvent.obtain(event);cancel.setAction(MotionEvent.ACTION_CANCEL);
                            super.dispatchTouchEvent(cancel);cancel.recycle();
                            if(mode==PlayerSwipe.VOLUME)localVolumeRevision++;
                            mainHandler.removeCallbacks(hideFullscreenUi);hideFullscreenUi.run();
                        }
                        updateSwipeHint();return true;
                    }
                    return super.dispatchTouchEvent(event);
                }
            }
            if(Math.hypot(event.getRawX()-holdX,event.getRawY()-holdY)>ViewConfiguration.get(this).getScaledTouchSlop()*2) {
                boolean consumed=playerTouchConsumed;finishPlayerHold(false);if(consumed)return true;
            }
        } else if(action==MotionEvent.ACTION_UP) {
            boolean consumed=playerTouchConsumed, tap=touchCandidate;
            boolean doubleTap=false;
            int tapSession=nativePlayer!=null?nativePlayer.gestureSession():-1;
            SurfacePlayback web=playerControls==null?null:playerControls.surface();
            if(web!=null)tapSession=web.session();
            if(tap && doubleTapEligible && (holdNativeMode || web!=null) && doubleTapSession==tapSession && !consumed && !holdRequested && !holdGestureActive
                && Math.hypot(event.getRawX()-holdX,event.getRawY()-holdY)<=ViewConfiguration.get(this).getScaledTouchSlop())
                doubleTap=playerDoubleTap.tap(tapSession,event.getDownTime(),event.getEventTime(),event.getRawX(),event.getRawY(),
                    ViewConfiguration.getDoubleTapTimeout(),ViewConfiguration.get(this).getScaledDoubleTapSlop());
            else playerDoubleTap.reset();
            doubleTapEligible=false;
            finishPlayerSwipe(true);
            finishPlayerHold(holdGestureActive);
            playerTouchConsumed=false;
            if(consumed)return true;
            if(doubleTap){
                MotionEvent cancel=MotionEvent.obtain(event);cancel.setAction(MotionEvent.ACTION_CANCEL);
                super.dispatchTouchEvent(cancel);cancel.recycle();
                if(web!=null){web.toggle();playerControls.show();}
                else if(nativePlayer.gestureToggle(tapSession))playerControls.show();
                return true;
            }
            // The view may have been reattached or covered during rotation.
            // Wake it on this tap, without also delivering a delayed click
            // which would immediately toggle it off again.
            if(tap && nativeFullscreen && holdNativeMode && doubleTapSession==tapSession
                && !playerControls.isShowing()
                && Math.hypot(event.getRawX()-holdX,event.getRawY()-holdY)<=ViewConfiguration.get(this).getScaledTouchSlop()){
                MotionEvent cancel=MotionEvent.obtain(event);cancel.setAction(MotionEvent.ACTION_CANCEL);
                super.dispatchTouchEvent(cancel);cancel.recycle();
                playerControls.show();
                return true;
            }
            boolean handled=super.dispatchTouchEvent(event);
            if(tap && fullscreenView!=null && !roomSurface) {
                if(fullscreenControls!=null && fullscreenControls.getVisibility()==View.VISIBLE)hideFullscreenUi.run();
                else showFullscreenControls();
            }
            return handled;
        }
        return playerTouchConsumed || super.dispatchTouchEvent(event);
    }

    private String webHoldScript(String method) {
        return "window.__twAndroidPage?.holdAt("+js(method)+","+holdNx+","+holdNy+","+(fullscreenView!=null)+")";
    }

    private void startPlayerHold() {
        if(!touchCandidate || destroyed || !foreground || (!holdNativeMode && !webHoldEligible))return;
        playerDoubleTap.reset();
        playerSwipe.reset(); // A long press cannot turn into a swipe mid-gesture.
        holdRequested=true;playerTouchConsumed=true;
        final int token=holdToken;
        MotionEvent cancel=MotionEvent.obtain(holdDownTime,android.os.SystemClock.uptimeMillis(),MotionEvent.ACTION_CANCEL,holdX,holdY,0);
        super.dispatchTouchEvent(cancel);cancel.recycle();
        if(holdNativeMode) {
            if(nativePlayer.beginHold())activatePlayerHold();else finishPlayerHold(false);
        } else videoWebView.evaluateJavascript(webHoldScript("beginHold"),result->{
            if(token!=holdToken)return;
            if("true".equals(result))activatePlayerHold();else finishPlayerHold(false);
        });
    }

    private void activatePlayerHold() {
        holdGestureActive=true;holdObserved=false;mainHandler.removeCallbacks(hideFullscreenUi);hideFullscreenUi.run();
        holdSpeedHint=new TextView(this);holdSpeedHint.setText("▶▶ 临时倍速中 · 松手恢复");
        holdSpeedHint.setTextColor(0xffffffff);holdSpeedHint.setTextSize(13);holdSpeedHint.setPadding(dp(12),dp(6),dp(12),dp(6));
        holdSpeedHint.setBackgroundColor(0x99000000);holdSpeedHint.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        FrameLayout host=(nativeFullscreen || fullscreenView!=null)?fullscreenContainer:videoContainer;
        FrameLayout.LayoutParams layout=new FrameLayout.LayoutParams(-2,-2,Gravity.TOP|Gravity.CENTER_HORIZONTAL);
        layout.topMargin=dp(10);host.addView(holdSpeedHint,layout);
    }

    private void finishPlayerHold(boolean commit) {
        finishPlayerSwipe(false);
        mainHandler.removeCallbacks(startPlayerHold);
        boolean requested=holdRequested, active=holdGestureActive;
        touchCandidate=false;holdRequested=false;holdGestureActive=false;webHoldEligible=false;holdToken++;
        if(nativePlayer!=null)nativePlayer.endHold(commit && active);
        if(requested && !holdNativeMode && videoWebView!=null && !destroyed)
            videoWebView.evaluateJavascript("window.__twAndroidPage?.endHold("+(commit && active)+")",null);
        if(holdSpeedHint!=null && holdSpeedHint.getParent() instanceof ViewGroup)((ViewGroup)holdSpeedHint.getParent()).removeView(holdSpeedHint);
        holdSpeedHint=null;
    }

    private float currentWindowBrightness() {
        float value=getWindow().getAttributes().screenBrightness;
        if(value<0)try {
            value=android.provider.Settings.System.getInt(getContentResolver(),android.provider.Settings.System.SCREEN_BRIGHTNESS,128)/255f;
        }catch(RuntimeException ignored){value=.5f;}
        return (float)PlayerSwipe.clamp(value,.05,1);
    }
    private void windowBrightness(float value) {
        WindowManager.LayoutParams attributes=getWindow().getAttributes();
        attributes.screenBrightness=value;getWindow().setAttributes(attributes);
    }
    private void restoreWindowBrightness() {
        if(!Float.isNaN(brightnessBeforeSwipes)){windowBrightness(brightnessBeforeSwipes);brightnessBeforeSwipes=Float.NaN;}
    }
    private static String swipeTime(double seconds) {
        long s=Math.max(0,Math.round(seconds));
        return s>=3600?String.format(java.util.Locale.ROOT,"%d:%02d:%02d",s/3600,s/60%60,s%60):
            String.format(java.util.Locale.ROOT,"%02d:%02d",s/60,s%60);
    }
    private void updateSwipeHint() {
        String label;
        if(playerSwipe.mode==PlayerSwipe.SEEK) {
            long delta=Math.round(playerSwipe.target-playerSwipe.startTime);
            label=(delta>=0?"快进  +":"后退  ")+delta+" 秒\n"+swipeTime(playerSwipe.target)+" / "+swipeTime(playerSwipe.duration)+"\n松手跳转";
        } else if(playerSwipe.mode==PlayerSwipe.VOLUME) {
            nativePlayer.gestureVolume(playerSwipe.session,playerSwipe.value);
            label="视频音量  "+Math.round(playerSwipe.value*100)+"%";
        } else if(playerSwipe.mode==PlayerSwipe.BRIGHTNESS) {
            if(Float.isNaN(brightnessBeforeSwipes))brightnessBeforeSwipes=swipeBrightnessBefore;
            windowBrightness((float)playerSwipe.value);
            label="屏幕亮度  "+Math.round(playerSwipe.value*100)+"%";
        } else label="当前视频暂不支持拖动进度";
        if(swipeHint==null) {
            swipeHint=new TextView(this);swipeHint.setTextColor(0xffffffff);swipeHint.setTextSize(16);
            swipeHint.setGravity(Gravity.CENTER);swipeHint.setPadding(dp(20),dp(14),dp(20),dp(14));
            android.graphics.drawable.GradientDrawable background=new android.graphics.drawable.GradientDrawable();
            background.setColor(0xcc161820);background.setCornerRadius(dp(14));swipeHint.setBackground(background);
            swipeHint.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            FrameLayout host=nativeFullscreen?fullscreenContainer:videoContainer;
            host.addView(swipeHint,new FrameLayout.LayoutParams(-2,-2,Gravity.CENTER));
        }
        swipeHint.setText(label);
    }
    private void finishPlayerSwipe(boolean commit) {
        int mode=playerSwipe.mode, expected=playerSwipe.session;
        boolean current=nativePlayer!=null && nativePlayer.isActive() && nativePlayer.gestureSession()==expected;
        double volume=commit?playerSwipe.value:playerSwipe.startVolume;
        if(mode==PlayerSwipe.VOLUME) {
            localVolumeRevision++;
            if(current)nativePlayer.gestureVolume(expected,volume);
            if(commit && current && trustedRoomPage()) {
                // Reuse the existing local-only slider and persistence, including
                // older server pages. No room-wide sound or voice volume command.
                int percent=(int)Math.round(volume*100);
                roomWebView.evaluateJavascript("(()=>{const s=document.getElementById('mobileVideoVolume');if(s){s.value="+percent+";s.dispatchEvent(new Event('input',{bubbles:true}));}})()",null);
            }
        } else if(mode==PlayerSwipe.BRIGHTNESS && !commit)windowBrightness(swipeBrightnessBefore);
        double target=playerSwipe.seekOnRelease(current?nativePlayer.gestureSession():-1,commit);
        if(current && Double.isFinite(target))nativePlayer.gestureSeek(expected,target);
        if(swipeHint!=null && swipeHint.getParent() instanceof ViewGroup)((ViewGroup)swipeHint.getParent()).removeView(swipeHint);
        swipeHint=null;
    }

    private void showFullscreenVideo(View view, WebChromeClient.CustomViewCallback callback) {
        finishPlayerHold(false);
        exitNativeFullscreen();
        if (fullscreenView != null) {
            if(callback!=null)callback.onCustomViewHidden();
            return;
        }
        fullscreenView = view;
        updateFullscreenBack();
        fullscreenCallback = callback;
        mainContent.setVisibility(View.GONE);
        setupPanel.setVisibility(View.GONE);
        if(view==videoWebView)videoContainer.removeView(view);
        fullscreenContainer.addView(view, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        ));
        fullscreenContainer.setVisibility(View.VISIBLE);
        enterImmersive();
        if(view==videoWebView && roomSurface){placeSurfaceControls(true);return;}
        addWebOverlay(fullscreenContainer);
        addWebFullscreenControls();
    }

    private void addWebOverlay(FrameLayout host){
        webFullscreenDanmaku=new DanmakuView(this,()->danmakuTime+(danmakuPlaying?Math.min(1.5,(android.os.SystemClock.elapsedRealtime()-danmakuSampleAt)/1000.0)*danmakuSpeed:0),()->0);
        host.addView(webFullscreenDanmaku,new FrameLayout.LayoutParams(-1,-1));
        webFullscreenDanmaku.setVisibility(nativePlayer.danmakuEnabled() && !finding?View.VISIBLE:View.GONE);
        webFullscreenDanmaku.update(lastDanmakuPacket);
    }
    private void removeWebOverlay(){
        if(webFullscreenDanmaku==null)return;
        webFullscreenDanmaku.update(null);
        ((ViewGroup)webFullscreenDanmaku.getParent()).removeView(webFullscreenDanmaku);
        webFullscreenDanmaku=null;
    }

    private void hideFullscreenVideo() {
        if (fullscreenView == null) return;
        finishPlayerHold(false);
        fullscreenContainer.removeView(fullscreenView);
        if(fullscreenView==videoWebView){
            videoContainer.addView(videoWebView,0,new FrameLayout.LayoutParams(-1,-1));
        }
        if(roomSurface && fullscreenView==videoWebView)placeSurfaceControls(false);
        else removeWebOverlay();
        removeFullscreenControls();
        fullscreenContainer.setVisibility(View.GONE);
        fullscreenView = null;
        updateFullscreenBack();
        if (fullscreenCallback != null) fullscreenCallback.onCustomViewHidden();
        fullscreenCallback = null;
        leaveImmersive();
        mainContent.setVisibility(View.VISIBLE);
    }

    private void enterWebFullscreen() {
        if(!preferWebThisPage)return;
        // A verified surface is already video-only, including when the
        // decoder lives in a child frame. Keep the controls with that frame.
        if(roomSurface){
            if(fullscreenView==null)showFullscreenVideo(videoWebView,null);
            return;
        }
        // This requests the page's real video fullscreen, not a larger WebView
        // containing menus, adverts and empty page margins.
        videoWebView.evaluateJavascript("(function(){const v=Array.from(document.querySelectorAll('video')).sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0];if(!v||!v.requestFullscreen)return false;v.requestFullscreen().catch(()=>{});return true;})()", result -> {
            // WebView may reject a scripted request for lack of a browser user
            // gesture. Verify the actual callback instead of claiming success.
            mainHandler.postDelayed(() -> {
                if (!destroyed && sessionActive && fullscreenView == null && !nativeFullscreen) {
                    Toast.makeText(this, "请点原网页播放器里的全屏按钮；网页未允许直接全屏", Toast.LENGTH_LONG).show();
                }
            }, 800);
        });
    }

    private void enterNativeFullscreen() {
        playerDoubleTap.reset();
        if (nativeFullscreen || !nativePlayer.isActive()) return;
        finishPlayerHold(false);
        hideFullscreenVideo();
        nativeFullscreen = true;
        updateFullscreenBack();
        ((ViewGroup) nativePlayerView.getParent()).removeView(nativePlayerView);
        fullscreenContainer.addView(nativePlayerView, new FrameLayout.LayoutParams(-1, -1));
        videoContainer.removeView(playbackGate);
        fullscreenContainer.addView(playbackGate,new FrameLayout.LayoutParams(-1,-1));
        playbackGate.findViewById(R.id.gateExitFull).setVisibility(View.VISIBLE);
        mainContent.setVisibility(View.GONE);
        fullscreenContainer.setVisibility(View.VISIBLE);
        playerControls.setFullscreenButtonState(true);
        enterImmersive();
    }

    private void exitNativeFullscreen() {
        playerDoubleTap.reset();
        if (!nativeFullscreen) return;
        finishPlayerHold(false);
        nativeFullscreen = false;
        updateFullscreenBack();
        fullscreenContainer.removeView(nativePlayerView);
        fullscreenContainer.removeView(playbackGate);
        videoContainer.addView(playbackGate,new FrameLayout.LayoutParams(-1,-1));
        playbackGate.findViewById(R.id.gateExitFull).setVisibility(View.GONE);
        removeFullscreenControls();
        videoContainer.addView(nativePlayerView, new FrameLayout.LayoutParams(-1, -1));
        playerControls.setFullscreenButtonState(false);
        fullscreenContainer.setVisibility(View.GONE);
        mainContent.setVisibility(View.VISIBLE);
        leaveImmersive();
    }

    private void addWebFullscreenControls() {
        removeFullscreenControls();
        fullscreenControls = new LinearLayout(this);
        fullscreenControls.setOrientation(LinearLayout.HORIZONTAL);
        Button exit = new Button(this);
        exit.setText("‹ 返回");
        exit.setContentDescription("退出全屏");
        styleFullscreenButton(exit);
        exit.setOnClickListener(v -> hideFullscreenVideo());
        fullscreenControls.addView(exit);
        if(sessionActive && (programRevision==0 || !ownerKey.isEmpty() || guestSources())) {
            Button episodes=new Button(this);episodes.setText(guestSources()?"换源":"选集 / 换源");styleFullscreenButton(episodes);
            episodes.setOnClickListener(v->showCurrentEpisodes());fullscreenControls.addView(episodes);
        }
        Button picture=new Button(this);picture.setText("画质增强");styleFullscreenButton(picture);
        picture.setOnClickListener(v->chooseEnhancement());fullscreenControls.addView(picture);
        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(-2, -2, Gravity.TOP | Gravity.START);
        params.setMargins(dp(12), dp(8), dp(12), 0);
        fullscreenContainer.addView(fullscreenControls, params);
        showFullscreenControls();
    }

    private void styleFullscreenButton(Button button) {
        button.setTextSize(13);button.setTextColor(0xffffffff);button.setAllCaps(false);
        button.setBackgroundColor(0x66000000);button.setMinWidth(0);button.setMinimumWidth(0);
        button.setMinHeight(0);button.setMinimumHeight(0);button.setPadding(dp(12),0,dp(12),0);
        LinearLayout.LayoutParams p=new LinearLayout.LayoutParams(-2,dp(48));p.setMarginEnd(dp(8));button.setLayoutParams(p);
    }

    private void showFullscreenControls() {
        if(fullscreenControls==null || holdGestureActive)return;
        fullscreenControls.setVisibility(View.VISIBLE);
        mainHandler.removeCallbacks(hideFullscreenUi);mainHandler.postDelayed(hideFullscreenUi,2500);
    }

    private void removeFullscreenControls() {
        mainHandler.removeCallbacks(hideFullscreenUi);
        if (fullscreenControls != null) fullscreenContainer.removeView(fullscreenControls);
        fullscreenControls = null;
    }

    private void enterImmersive() {
        hideKeyboard();
        orientationBeforeFullscreen = getRequestedOrientation();
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        applyImmersive(true);
    }

    private void leaveImmersive() {
        applyImmersive(false);
        setRequestedOrientation(orientationBeforeFullscreen);
    }

    private void applyImmersive(boolean fullscreen) {
        View root = findViewById(R.id.root);
        root.setFitsSystemWindows(!fullscreen);
        if (fullscreen) root.setPadding(0, 0, 0, 0);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), !fullscreen);
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), root);
        bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        if (fullscreen) bars.hide(WindowInsetsCompat.Type.systemBars());
        else bars.show(WindowInsetsCompat.Type.systemBars());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams attributes = getWindow().getAttributes();
            attributes.layoutInDisplayCutoutMode = fullscreen
                ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
            getWindow().setAttributes(attributes);
        }
        root.requestApplyInsets();
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if(!focused) { finishPlayerHold(false);mainHandler.removeCallbacks(hideFullscreenUi);hideFullscreenUi.run(); }
        if (focused && (nativeFullscreen || fullscreenView != null)) {
            applyImmersive(true);
            if(nativeFullscreen || roomSurface)playerControls.show();else showFullscreenControls();
        }
    }

    private void openExternal(String url) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        } catch (ActivityNotFoundException ignored) {
            Toast.makeText(this, "没有应用可以打开此链接", Toast.LENGTH_SHORT).show();
        }
    }

    private static String activeLegalVersion() {
        return BuildConfig.LEGAL_NOTICE_VERSION;
    }

    private static String js(String value) {
        return JSONObject.quote(value == null ? "" : value);
    }

    private void updateFullscreenBack() {
        if(fullscreenBack!=null)fullscreenBack.update(nativeFullscreen || fullscreenView!=null,foreground);
    }

    private void handleFullscreenBack() {
        // One gesture dismisses one layer; never forward a stale callback to the app exit path.
        if(episodePicker!=null && episodePicker.isOpen()){episodePicker.close();return;}
        if (nativeFullscreen) { showVideoTab(); return; }
        if (fullscreenView != null) hideFullscreenVideo();
    }

    private void handleBackNavigation() {
        ++quickPlayEpoch;
        if(episodePicker!=null && episodePicker.isOpen()){episodePicker.close();return;}
        // Loading a new episode must not block leaving the fullscreen overlay.
        if(nativeFullscreen || fullscreenView!=null){handleFullscreenBack();return;}
        if(requestBusy || backPending)return;
        if(setupPanel.getVisibility()==View.VISIBLE){showPreviousFinder();return;}
        if (videoContainer.getVisibility() != View.VISIBLE) {
            showVideoTab();
            return;
        }
        if(finding && originalFinderActive && originalFinderWebView!=null) {
            if(originalFinderWebView.canGoBack())originalFinderWebView.goBack();else showFinder();
            return;
        }
        if(finding) {
            if(catalogueBackScript.isEmpty()){reportError("返回组件暂不可用，请重新打开软件。");return;}
            backPending=true;
            final int epoch=flowGeneration;
            catalogWebView.evaluateJavascript(catalogueBackScript.trim()+"("+js(SERVER_ORIGIN)+")", handled->{
                backPending=false;
                if(destroyed || epoch!=flowGeneration || !foreground || nativeFullscreen || fullscreenView!=null
                    || !finding || originalFinderActive || "\"handled\"".equals(handled))return;
                // The recommendation home is the end of navigation, even if a room was retained.
                if("\"home\"".equals(handled))leaveHome();
                else reportError("页面还未准备好，请稍后再按返回。");
            });
            return;
        }
        if(sessionActive && trustedRoomPage()){
            final int epoch=flowGeneration;
            backPending=true;
            roomWebView.evaluateJavascript("(()=>{const d=document.querySelector('#accountDialog[open]')||document.querySelector('#roomSettings[open]');"
                +"if(!d)return false;d.close();return true;})()",handled->{
                backPending=false;
                if(!destroyed && epoch==flowGeneration && foreground && !finding && !nativeFullscreen && fullscreenView==null
                    && !"true".equals(handled))showPreviousFinder();
            });
            return;
        }
        showPreviousFinder();
    }

    private void leaveHome() {
        if(!keepVerification()){finish();return;}
        // Keep only the existing task and its query tabs. No background
        // service, wake lock, automatic verification or simulated activity.
        if(sessionActive){showSetup();showFinder();}
        if(!moveTaskToBack(true))finish();
    }

    @Override
    protected void onStop() {
        ++quickPlayEpoch;
        if(episodePicker!=null)episodePicker.close();
        finishPlayerHold(false);
        restoreWindowBrightness();
        mainHandler.removeCallbacks(hideFullscreenUi);
        hideFullscreenUi.run();
        foreground = false;
        parkPeer();
        cancelHandoff();
        preparation.resetSample();
        discoveryPage=-1;
        playerDoubleTap.reset();
        if(roomPage!=null)roomPage.pause();
        updateFullscreenBack();
        if(catalogMetadata!=null)catalogMetadata.pause();
        cancelPendingMicrophone();
        closeRoutingPopup();
        ++bridgeGeneration;
        if (nativePlayer != null) nativePlayer.pauseLocally();
        parkMediaPage(videoWebView);
        parkMediaPage(originalFinderWebView);
        if (roomWebView != null && UrlPolicy.isTrustedServerUrl(roomWebView.getUrl(), SERVER_HOST)) {
            roomWebView.evaluateJavascript("window.TogetherWatchMobile?.suspend()", null);
        }
        super.onStop();
    }

    private void resumeRoomMedia() {
        if(!sessionActive || finding || !foreground)return;
        if(!nativePlayer.isActive() && !webHandoff.matches(videoPageGeneration,programRevision))
            resumeMediaPage(videoWebView,preferWebThisPage);
        else videoWebView.onResume();
        nativePlayer.resumeLoading();
    }

    @Override
    protected void onResume() {
        super.onResume();
        foreground = true;
        if(peerReload && sessionActive && !finding)openProgramPage(requestedPageUrl,true);
        if(catalogMetadata!=null)catalogMetadata.resume();
        if(roomPage!=null)roomPage.resume();
        updateFullscreenBack();
        if(finding && originalFinderActive)resumeMediaPage(originalFinderWebView,true);
        resumeRoomMedia();
        if(clientUpdates!=null)clientUpdates.check(false);
        if (sessionActive && !finding) {
            mainHandler.removeCallbacks(prepareTick);mainHandler.post(prepareTick);
            restartBridge();
        }
    }

    @Override
    protected void onDestroy() {
        stopPeer();
        if(fullscreenBack!=null)fullscreenBack.close();
        if(clientUpdates!=null)clientUpdates.close();
        if(episodePicker!=null)episodePicker.close();
        finishPlayerHold(false);
        destroyed = true;
        if(catalogMetadata!=null)catalogMetadata.close();
        if(metadataTabs!=null)metadataTabs.destroy();
        sessionActive = false;
        if(roomPage!=null)roomPage.close();
        ++bridgeGeneration;
        mainHandler.removeCallbacksAndMessages(null);
        nativePlayer.release();
        cancelPendingMicrophone();
        destroyCompanion();
        closeRoutingPopup();
        if (videoWebView != null) videoWebView.destroy();
        if (catalogWebView != null) catalogWebView.destroy();
        if (originalFinderWebView != null) originalFinderWebView.destroy();
        if (roomWebView != null) roomWebView.destroy();
        cookieWrites.shutdown();
        networkExecutor.shutdownNow();
        super.onDestroy();
    }
}
