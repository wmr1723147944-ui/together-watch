package cloud.watchtogethernow.mobile;

import android.app.Activity;
import android.app.AlertDialog;
import android.graphics.Bitmap;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.CheckBox;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONTokener;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.concurrent.Executor;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Supplier;

/** Polls only our catalogue main frame; original sites receive no native bridge. */
final class CatalogMetadataController {
    private static final String LOG_TAG="TogetherWatchCatalog";
    private final Activity activity;
    private final WebView catalogue;
    private final ViewGroup queryHost;
    private final String adapters,bridge,origin,verificationFocus;
    private final BooleanSupplier enabled;
    private final Consumer<WebView> configure;
    private final Executor disk;
    private final Handler handler=new Handler(Looper.getMainLooper());
    // One tab per source for the lifetime of the activity. A picker owns its
    // jobs, never the tab or the finder that previously used it.
    static final class Tabs {
        final LinkedHashMap<String,Page> pages=new LinkedHashMap<>();
        final String focusScript;
        Tabs(String focusScript){this.focusScript=focusScript;}
        void destroy(){
            for(Page page:pages.values()){detach(page.view);page.view.destroy();}
            pages.clear();
        }
    }
    private final LinkedHashMap<String,Page> pages;
    private final LinkedHashMap<String,Job> jobs=new LinkedHashMap<>();
    private String documentToken="";
    private int generation;
    private boolean closed,paused;
    private Supplier<WebView> playingPage=()->null;
    private String playingDirectory="";
    private EpisodeDirectoryCache directoryCache;
    private boolean preferDirectoryCache;
    private final Runnable ticker=this::tick;

    CatalogMetadataController(Activity activity,WebView catalogue,ViewGroup queryHost,String adapters,String bridge,String origin,
                              BooleanSupplier enabled,Consumer<WebView> configure,Executor disk,Tabs tabs) {
        pages=tabs.pages;verificationFocus=tabs.focusScript;
        this.activity=activity;this.catalogue=catalogue;this.queryHost=queryHost;this.adapters=adapters;this.bridge=bridge;this.origin=origin;
        this.enabled=enabled;this.configure=configure;this.disk=disk;
        handler.post(ticker);
    }
    private boolean trusted() {return !closed && CatalogMetadataPolicy.catalogue(catalogue.getUrl(),origin);}
    void preferPlayingPage(Supplier<WebView> supplier,String reader) {playingPage=supplier;playingDirectory=reader;}
    void useDirectories(EpisodeDirectoryCache cache,boolean prefer) {directoryCache=cache;preferDirectoryCache=prefer;}
    private String guard() {return "location.origin==="+JSONObject.quote(origin)+" && ['/', '/discover'].includes(location.pathname)";}
    void navigation() {generation++;documentToken="";cancelAll(false);}
    void flush() {try{disk.execute(()->CookieManager.getInstance().flush());}catch(java.util.concurrent.RejectedExecutionException ignored){}}
    void pause() {
        if(closed || paused)return;
        paused=true;
        handler.removeCallbacks(ticker);
        cancelAll(true);
        flush();
    }
    void resume() {
        if(closed || !paused)return;
        paused=false;
        handler.post(ticker);
    }
    void close() {
        if(closed)return;closed=true;generation++;handler.removeCallbacksAndMessages(null);cancelAll(false);flush();
    }
    private static void detach(WebView view) {
        if(view.getParent() instanceof ViewGroup)((ViewGroup)view.getParent()).removeView(view);
    }
    private void mount(Page page,boolean interactive) {
        detach(page.view);
        page.view.setFocusable(interactive);page.view.setFocusableInTouchMode(interactive);
        page.view.setImportantForAccessibility(interactive?View.IMPORTANT_FOR_ACCESSIBILITY_AUTO:View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        page.view.getSettings().setBuiltInZoomControls(interactive);
        page.view.getSettings().setOffscreenPreRaster(!interactive);
        // An unattached WebView has no visible window/compositor. Dynamic sites
        // that wait for a rendering frame can then work only in the manual dialog.
        // Mount under the opaque catalogue, not GONE/alpha=0/outside the viewport.
        // No automatic dialog, keyboard focus or touch/accessibility interception.
        if(!interactive)queryHost.addView(page.view,0,new FrameLayout.LayoutParams(-1,-1));
        page.view.onResume();
    }
    private void cancelAll(boolean reply) {for(Job job:new ArrayList<>(jobs.values()))finish(job,status("cancelled"),reply);}
    private static JSONObject status(String value) {JSONObject o=new JSONObject();try{o.put("status",value);}catch(Exception ignored){}return o;}
    private void next() {
        handler.removeCallbacks(ticker);
        if(!closed && !paused)handler.postDelayed(ticker,250);
    }
    private void tick() {
        if(closed || paused)return;
        if(!enabled.getAsBoolean() || !trusted()){cancelAll(true);next();return;}
        final int epoch=generation;
        if(documentToken.isEmpty()) {
            // Recheck location inside the evaluated script as navigation can
            // race with getUrl(). Never use addJavascriptInterface on a site.
            catalogue.evaluateJavascript("(()=>{if(!("+guard()+"))return null;"+adapters+";"+bridge+";return window.__twMetadataQueue?.token;})()",raw->{
                if(closed)return;
                if(epoch==generation && trusted())try {
                    Object token=new JSONTokener(raw).nextValue();
                    if(token instanceof String && ((String)token).matches("[a-zA-Z0-9-]{1,80}"))documentToken=(String)token;
                }catch(Exception ignored){}
                next();
            });return;
        }
        final String token=documentToken;
        catalogue.evaluateJavascript("(()=>{if(!("+guard()+"))return null;return window.__twMetadataQueue?.drain();})()",raw->{
            if(closed)return;
            if(epoch==generation && trusted() && enabled.getAsBoolean())try {
                if(raw.length()>16384)throw new IllegalArgumentException();
                JSONObject data=new JSONObject(raw);
                if(!token.equals(data.optString("token")))throw new IllegalArgumentException();
                JSONArray cancelled=data.optJSONArray("cancelled");
                if(cancelled!=null)for(int i=0;i<Math.min(16,cancelled.length());i++) {
                    Job job=jobs.get(cancelled.optString(i));if(job!=null)finish(job,status("cancelled"),false);
                }
                JSONArray requests=data.optJSONArray("requests");
                if(requests!=null)for(int i=0;i<Math.min(2,requests.length());i++)start(requests.optJSONObject(i),token,epoch);
            }catch(Exception ignored){if(epoch==generation && trusted() && ("null".equals(raw) || raw==null))navigation();}
            next();
        });
    }
    private void reply(String token,String id,JSONObject result) {
        if(!trusted())return;
        catalogue.evaluateJavascript("(()=>{if("+guard()+")window.__twMetadataQueue?.complete("
            +JSONObject.quote(token)+","+JSONObject.quote(id)+","+result+");})()",null);
    }
    private void publish(Job job,JSONObject result) {
        if(!current(job) || !job.req.optString("kind").equals("search"))return;
        String snapshot=result.toString();
        if(snapshot.equals(job.lastProgress))return;
        job.lastProgress=snapshot;
        // Public metadata only; the page queue normalizes and checks token/id
        // again. Old catalogue scripts safely ignore this optional update.
        catalogue.evaluateJavascript("(()=>{if("+guard()+")window.__twMetadataQueue?.update?.("
            +JSONObject.quote(job.token)+","+JSONObject.quote(job.id)+","+snapshot+");})()",null);
    }
    private static final class Page {
        final String source;
        final WebView view;
        String requested="";
        long completedAt;
        String resultStatus="";
        Job job;
        boolean dead;
        int navigation;
        Page(String source,Activity activity,Consumer<WebView> configure,LinkedHashMap<String,Page> pages) {
            this.source=source;view=new WebView(activity);configure.accept(view);
            view.getSettings().setMediaPlaybackRequiresUserGesture(true);
            // Seed a viewport until the attached host/dialog lays the view out.
            // Query pages share the app's own CookieManager, never server cookies.
            int width=activity.getResources().getDisplayMetrics().widthPixels;
            int height=Math.max(width,activity.getResources().getDisplayMetrics().heightPixels);
            view.measure(android.view.View.MeasureSpec.makeMeasureSpec(width,android.view.View.MeasureSpec.EXACTLY),
                android.view.View.MeasureSpec.makeMeasureSpec(height,android.view.View.MeasureSpec.EXACTLY));
            view.layout(0,0,width,height);
            view.setWebChromeClient(new WebChromeClient(){
                @Override public void onPermissionRequest(PermissionRequest request){request.deny();}
            });
            view.setWebViewClient(new WebViewClient(){
                @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r) {
                    boolean allowed=r.isForMainFrame()?CatalogMetadataPolicy.allowed(source,r.getUrl().toString()):"https".equals(r.getUrl().getScheme());
                    if(!allowed && r.isForMainFrame() && job!=null)job.owner.finish(job,status("unavailable"),true);
                    return !allowed;
                }
                @Override public void onPageStarted(WebView v,String url,Bitmap icon) {
                    navigation++;
                    if(!CatalogMetadataPolicy.allowed(source,url) && job!=null){v.stopLoading();job.owner.finish(job,status("unavailable"),true);}
                }
                @Override public void onReceivedError(WebView v,WebResourceRequest r,WebResourceError error) {
                    if(r.isForMainFrame() && job!=null && r.getUrl().toString().equals(job.req.optString("url"))) {
                        if(!job.owner.retry(job))job.owner.finish(job,status("unavailable"),true);
                    }
                }
                @Override public void onReceivedSslError(WebView v,SslErrorHandler h,android.net.http.SslError e) {
                    h.cancel();if(job!=null)job.owner.finish(job,status("unavailable"),true);
                }
                @Override public boolean onRenderProcessGone(WebView v,RenderProcessGoneDetail detail) {
                    dead=true;if(job!=null)job.owner.finish(job,status("unavailable"),true);
                    pages.remove(source,Page.this);detach(v);v.destroy();return true;
                }
            });
        }
    }
    private final class Job {
        final CatalogMetadataController owner=CatalogMetadataController.this;
        final String id,token;
        final int epoch;
        final JSONObject req;
        final Page page;
        final boolean interactive;
        final long deadline;
        final long startedAt=SystemClock.elapsedRealtime();
        final Runnable poll=()->read(this);
        AlertDialog dialog;
        Runnable watchdog;
        boolean done,resumed,retried,readFailureLogged;
        Runnable reload;
        Runnable playingFallback;
        boolean pageStarted;
        boolean focusVerification=true;
        long emptySince;
        long verificationSince;
        long posterSince;
        JSONObject partial;
        String lastProgress="";
        String lastStatus="unavailable";
        Job(String id,String token,int epoch,JSONObject req,Page page,boolean interactive) {
            this.id=id;this.token=token;this.epoch=epoch;this.req=req;this.page=page;this.interactive=interactive;
            deadline=startedAt+(interactive?178000:28000);
        }
    }
    private void start(JSONObject data,String token,int epoch) {
        if(data==null)return;
        String id=data.optString("id");if(!id.matches("[a-zA-Z0-9_-]{1,80}"))return;
        JSONObject req=CatalogMetadataPolicy.request(data.optString("kind"),data.optJSONObject("payload"));
        if(req==null || !(data.opt("interactive") instanceof Boolean)){
            // Log only the fixed failure stage, never the payload/query/account.
            Log.w(LOG_TAG,"request_rejected");reply(token,id,status("unavailable"));return;
        }
        String source=req.optString("source");Page page=pages.get(source);
        if(preferDirectoryCache && !data.optBoolean("interactive") && directoryCache!=null) {
            JSONObject cached=directoryCache.get(req,SystemClock.elapsedRealtime());
            if(cached!=null){reply(token,id,cached);return;}
        }
        if(jobs.size()>=2 || jobs.containsKey(id) || page!=null && page.job!=null){reply(token,id,status("busy"));return;}
        if(page==null){page=new Page(source,activity,configure,pages);pages.put(source,page);}
        Job job=new Job(id,token,epoch,req,page,data.optBoolean("interactive"));
        jobs.put(id,job);page.job=job;
        WebView playing=playingPage.get();
        String at=playing==null?null:playing.getUrl();
        if(!job.interactive && "detail".equals(req.optString("kind")) && !playingDirectory.isEmpty()
            && CatalogMetadataPolicy.allowed(source,at)) {
            // A lost callback must not block the ordinary metadata reader.
            job.playingFallback=()->startPage(job);
            handler.postDelayed(job.playingFallback,900);
            playing.evaluateJavascript("(()=>{"+adapters+";return ("+playingDirectory.trim()+")("+req+","+JSONObject.quote(at)+");})()",raw->{
                if(!current(job) || job.pageStarted)return;
                handler.removeCallbacks(job.playingFallback);
                if(at.equals(playing.getUrl()))try {
                    if(raw!=null && raw.length()<=1024*1024) {
                        JSONObject result=new JSONObject(raw);
                        if(result.optString("status").equals("ok") && result.optString("source_id").equals(source)
                            && result.optString("item_id").equals(req.optString("item")) && result.optString("page_url").equals(req.optString("url"))
                            && result.optJSONArray("episodes")!=null && result.optJSONArray("episodes").length()>0) {
                            if(!"partial".equals(result.optString("selection_scope"))){finish(job,result,true);return;}
                            job.partial=result;
                        }
                    }
                }catch(Exception ignored){}
                startPage(job);
            });
        } else startPage(job);
    }
    private void startPage(Job job) {
        if(!current(job) || job.pageStarted)return;
        job.pageStarted=true;
        Page page=job.page;String source=page.source;
        mount(page,job.interactive);
        if(job.interactive) {
            // Only an explicit catalogue button can open this dialog. Search
            // background requests never trigger a verification popup.
            String name=source.equals("xingchen")?"星辰影视":source.equals("pkavi")?"七味网":source.equals("kanju")?"看剧 AI":source.equals("huarw")?"华人影院":"233 动漫";
            LinearLayout header=new LinearLayout(activity);
            header.setGravity(android.view.Gravity.CENTER_VERTICAL);
            int inset=Math.round(12*activity.getResources().getDisplayMetrics().density);
            header.setPadding(inset,0,inset,0);
            TextView title=new TextView(activity);
            title.setText("原站查询 · "+name);
            title.setTextSize(16);
            header.addView(title,new LinearLayout.LayoutParams(0,ViewGroup.LayoutParams.WRAP_CONTENT,1));
            CheckBox focus=new CheckBox(activity);
            focus.setText("只看验证");
            focus.setChecked(true);
            focus.setMinHeight(4*inset);
            focus.setOnCheckedChangeListener((button,checked)->{
                if(!current(job))return;
                job.focusVerification=checked;
                updateVerificationView(job,checked);
            });
            header.addView(focus);
            AlertDialog dialog=new AlertDialog.Builder(activity).setCustomTitle(header)
                .setView(page.view).setNegativeButton("取消",(d,w)->finish(job,status("cancelled"),true))
                .setNeutralButton("显示键盘",null)
                .setPositiveButton("已完成，继续",null).create();job.dialog=dialog;
            dialog.setOnCancelListener(d->finish(job,status("cancelled"),true));
            // AlertDialog checks for native text editors in onCreate. A web
            // form can appear much later, after this window has blocked IME.
            dialog.create();
            Window window=dialog.getWindow();
            window.clearFlags(WindowManager.LayoutParams.FLAG_ALT_FOCUSABLE_IM);
            window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
            window.setLayout(ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.MATCH_PARENT);
            dialog.show();
            page.view.requestFocus();
            // Keep the site's selected field and input type. Never read or
            // inject the answer, reload the form or dismiss on a keyboard tap.
            dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener(v->{
                if(current(job) && page.view.requestFocus())
                    WindowCompat.getInsetsController(window,page.view).show(WindowInsetsCompat.Type.ime());
            });
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v->{
                if(!job.done)job.page.view.loadUrl(job.req.optString("url"));
            });
        }
        String url=job.req.optString("url");
        if(!url.equals(page.requested) || !CatalogMetadataPolicy.allowed(source,page.view.getUrl())
            || (page.resultStatus.equals("ok") || page.resultStatus.equals("no_episodes")) && SystemClock.elapsedRealtime()-page.completedAt>60000) {
            page.requested=url;page.view.loadUrl(url);
        }
        handler.postDelayed(job.poll,400);
    }
    private boolean current(Job job) {return !closed && !job.done && job.epoch==generation && documentToken.equals(job.token) && trusted() && enabled.getAsBoolean();}
    private boolean retry(Job job) {
        // One reload for a failed connection/fully loaded unusable document.
        // Never reload a verification form, partial results or an active login.
        if(!current(job) || job.interactive || job.retried || job.partial!=null
            || !job.lastStatus.equals("unavailable") || job.deadline-SystemClock.elapsedRealtime()<6000)return false;
        job.retried=true;
        job.reload=()->{if(current(job))job.page.view.loadUrl(job.req.optString("url"));};
        handler.postDelayed(job.reload,800);return true;
    }
    private void timeout(Job job) {
        if(job.done)return;
        Log.w(LOG_TAG,"read_timeout source="+job.req.optString("source"));
        finish(job,job.partial!=null?job.partial:status(job.lastStatus),true);
    }
    private String focusCode(boolean enabled) {
        return "try{("+verificationFocus+")("+enabled+");}catch(e){}";
    }
    private void updateVerificationView(Job job,boolean enabled) {
        String at=job.page.view.getUrl();
        if(job.interactive && CatalogMetadataPolicy.allowed(job.page.source,at))
            job.page.view.evaluateJavascript("(()=>{if(location.href!=="+JSONObject.quote(at)+")return;"+focusCode(enabled)+"})()",null);
    }
    private void read(Job job) {
        if(!current(job)){finish(job,status("cancelled"),true);return;}
        if(SystemClock.elapsedRealtime()>job.deadline){timeout(job);return;}
        Page page=job.page;String at=page.view.getUrl();final int navigation=page.navigation;
        if(!CatalogMetadataPolicy.allowed(page.source,at)){handler.postDelayed(job.poll,500);return;}
        // Never export page HTML, scripts, cookies or a login form. Only the
        // shared adapter's bounded, public title/episode metadata is returned.
        // Metadata may already be present while slow images/ads keep the page loading.
        String code="(()=>{if(location.href!=="+JSONObject.quote(at)+" || !document.body)return null;"
            +(job.interactive && job.focusVerification?focusCode(true):"")
            +adapters+";const a=window.TogetherWatchCatalogAdapters,r="+job.req+";return {expected:a.expectedPage(r,location.href),data:a.pollDirectory(document,r,"+JSONObject.quote(job.id)+")};})()";
        // WebView callbacks can be lost on renderer failure. Keep a deadline
        // watchdog, independent of the JavaScript callback.
        job.watchdog=()->timeout(job);
        handler.postDelayed(job.watchdog,Math.max(1,job.deadline-SystemClock.elapsedRealtime()));
        page.view.evaluateJavascript(code,raw->{
            if(job.watchdog!=null)handler.removeCallbacks(job.watchdog);
            if(!current(job))return;
            if(navigation==page.navigation && at.equals(page.view.getUrl()))try {
                if(raw==null || raw.length()>1024*1024)throw new IllegalArgumentException();
                JSONObject envelope=new JSONObject(raw),result=envelope.getJSONObject("data");
                String state=result.optString("status");
                job.lastStatus=state.equals("verification_required")?state:"unavailable";
                if(state.equals("access_blocked")){finish(job,result,true);return;}
                // Allow a brief holding page to resolve using the existing
                // WebView session. Do not navigate or interact with the form.
                if(state.equals("verification_required") && !job.interactive) {
                    long now=SystemClock.elapsedRealtime();
                    if(job.verificationSince==0)job.verificationSince=now;
                    if(now-job.verificationSince>=4500){finish(job,result,true);return;}
                } else job.verificationSince=0;
                if(state.equals("unavailable") && page.view.getProgress()==100
                    && SystemClock.elapsedRealtime()-job.startedAt>=12000)retry(job);
                if(envelope.optBoolean("expected") && (state.equals("ok") || state.equals("no_episodes"))) {
                    boolean empty=state.equals("no_episodes") || job.req.optString("kind").equals("search") && result.optJSONArray("results")!=null && result.optJSONArray("results").length()==0;
                    if(!empty){
                        if(!result.optBoolean("directory_pending") || job.partial==null || job.partial.optJSONArray("episodes")==null
                            || result.optJSONArray("episodes").length()>=job.partial.optJSONArray("episodes").length())job.partial=result;
                        if(result.optBoolean("directory_pending")){handler.postDelayed(job.poll,400);return;}
                        publish(job,result);
                        JSONArray rows=result.optJSONArray("results");boolean missing=false;
                        if(job.req.optString("kind").equals("search") && rows!=null)for(int i=0;i<rows.length();i++) {
                            JSONObject row=rows.optJSONObject(i);
                            if(row!=null && (row.isNull("poster_url") || row.optString("poster_url").isEmpty()))missing=true;
                        }
                        long now=SystemClock.elapsedRealtime();
                        if(job.posterSince==0)job.posterSince=now;
                        if(!missing || now-job.posterSince>=1500 || job.deadline-now<600){finish(job,result,true);return;}
                    }
                    if(job.emptySince==0)job.emptySince=SystemClock.elapsedRealtime();
                    if(empty && SystemClock.elapsedRealtime()-job.emptySince>2000){finish(job,result,true);return;}
                } else {job.emptySince=0;job.posterSince=0;job.partial=null;}
                if(job.interactive && !job.resumed && !envelope.optBoolean("expected") && state.equals("ok")) {
                    job.resumed=true;page.view.loadUrl(job.req.optString("url"));
                }
            }catch(Exception ignored){
                if(!job.readFailureLogged){
                    job.readFailureLogged=true;
                    Log.w(LOG_TAG,"read_response_invalid source="+job.req.optString("source"));
                }
            }
            if(current(job))handler.postDelayed(job.poll,500);
        });
    }
    private void finish(Job job,JSONObject result,boolean send) {
        if(!job.done && send && directoryCache!=null)directoryCache.remember(job.req,result,SystemClock.elapsedRealtime());
        if(job.done)return;job.done=true;handler.removeCallbacks(job.poll);jobs.remove(job.id);job.page.job=null;
        job.page.completedAt=SystemClock.elapsedRealtime();job.page.resultStatus=result.optString("status");
        if(job.watchdog!=null)handler.removeCallbacks(job.watchdog);
        if(job.reload!=null)handler.removeCallbacks(job.reload);
        if(job.playingFallback!=null)handler.removeCallbacks(job.playingFallback);
        if(job.dialog!=null) {
            job.dialog.setOnCancelListener(null);job.dialog.dismiss();
        }
        detach(job.page.view);
        // Preserve the tab on cancellation too; never reload a half-completed
        // form unless the user chooses a different request.
        if("unavailable".equals(result.optString("status")))job.page.requested="";
        if(!job.page.dead) {
            if(job.interactive)updateVerificationView(job,false);
            job.page.view.getSettings().setOffscreenPreRaster(false);
            job.page.view.evaluateJavascript("document.querySelectorAll('video,audio').forEach(v=>v.pause())",null);
            job.page.view.onPause();
        }
        flush();if(send && job.epoch==generation)reply(job.token,job.id,result);
    }
}
