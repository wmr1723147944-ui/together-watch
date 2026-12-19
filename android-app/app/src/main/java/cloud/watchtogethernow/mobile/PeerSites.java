package cloud.watchtogethernow.mobile;

import android.annotation.SuppressLint;
import android.content.Context;
import android.net.Uri;
import android.webkit.*;
import cloud.watchtogethernow.peer.PeerSearch;
import java.util.ArrayList;
import java.util.List;
import org.json.*;

/** Disposable search pages with no JS bridge, downloads, popups, media autoplay or external navigation. */
final class PeerSites {
    private final List<WebView> views=new ArrayList<>();
    private boolean closed;
    @SuppressLint("SetJavaScriptEnabled")
    PeerSites(Context context,String script,String title,PeerSearch index){
        for(String host:new String[]{"sidhub.cc","www.2bt0.com"}){
            WebView view=new WebView(context);
            views.add(view);
            WebSettings s=view.getSettings();
            s.setAllowFileAccess(false);
            s.setAllowContentAccess(false);
            s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
            s.setMediaPlaybackRequiresUserGesture(true);
            s.setBlockNetworkImage(true);
            s.setJavaScriptEnabled(true);
            view.setDownloadListener((url,agent,disposition,mime,size)->{});
            view.setWebViewClient(new WebViewClient(){
                private boolean allowed(Uri u){
                    return "https".equals(u.getScheme()) && u.getUserInfo()==null && u.getPort()==-1 &&
                        u.getHost()!=null && u.getHost().matches("(www\\.)?(sidhub\\.cc|seedog\\.cc|2bt0\\.com)");
                }
                @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest req){
                    return !req.isForMainFrame() || !allowed(req.getUrl());
                }
                @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest req){
                    return allowed(req.getUrl())?null:new WebResourceResponse("text/plain","UTF-8",null);
                }
                @Override public boolean onRenderProcessGone(WebView v,RenderProcessGoneDetail detail){
                    views.remove(v);v.destroy();return true;
                }
            });
            view.loadUrl("https://"+host+"/");
            poll(view,script+"("+JSONObject.quote(title)+",",0,index);
        }
    }
    private void poll(WebView view,String script,int stage,PeerSearch index){
        // A detached WebView has no View.post queue until attached.
        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(()->{
            if(closed || !views.contains(view))return;
            view.evaluateJavascript(script+stage+")",result->{
                if(closed || !views.contains(view))return;
                int next=stage;
                try{
                    if(result!=null && result.length()<16384){
                        JSONObject data=new JSONObject(result);
                        JSONArray rows=data.optJSONArray("rows");
                        if(rows!=null){
                            for(int i=0;i<Math.min(4,rows.length());i++){
                                JSONObject row=rows.getJSONObject(i);
                                index.offerMagnet(row.getString("title"),row.getString("magnet"));
                            }
                            return;
                        }
                        next=data.optInt("stage",stage);
                    }
                }catch(JSONException ignored){}
                poll(view,script,next,index);
            });
        },450);
    }
    void close(){
        closed=true;
        for(WebView view:views){view.stopLoading();view.destroy();}
        views.clear();
    }
}
