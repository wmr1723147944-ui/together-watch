package cloud.watchtogethernow.peer;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.*;

/** ACG and Mikan publish RSS. The two HTML sources submit public result rows from isolated web views. */
public final class PeerSearch implements AutoCloseable {
    private final ExecutorService pool=Executors.newFixedThreadPool(2);
    private final BlockingQueue<Candidate> results=new ArrayBlockingQueue<>(8);
    private final Set<HttpURLConnection> active=Collections.newSetFromMap(new ConcurrentHashMap<>());
    private volatile boolean closed;
    private final Episode episode;
    private static final Pattern ITEM=Pattern.compile("(?is)<item\\b[^>]*>(.*?)</item>");
    private static final Pattern TITLE=Pattern.compile("(?is)<title[^>]*>(.*?)</title>");
    private static final Pattern LINK=Pattern.compile("(?i)<enclosure\\b[^>]*?\\burl=['\"]([^'\"]{1,1024})['\"]");
    private static final Pattern HASH=Pattern.compile("(?i)^magnet:\\?xt=urn:btih:([a-f0-9]{40})(?:&.*)?$");

    static final class Candidate {
        final byte[] data;
        final String hash;
        Candidate(byte[] data,String hash){this.data=data;this.hash=hash;}
    }

    public PeerSearch(Episode episode) {
        this.episode=episode;
    }
    public void start(){
        String q;
        try { q=URLEncoder.encode(episode.query,"UTF-8"); }
        catch(UnsupportedEncodingException e){throw new AssertionError(e);}
        String query=q;
        pool.submit(()->rss("mikanime.tv","/RSS/Search?searchstr="+query));
        pool.submit(()->rss("acg.rip","/.xml?term="+query));
    }
    public void offerMagnet(String title,String magnet){
        if(closed || magnet==null || magnet.length()>4096 || !episode.matches(title))return;
        Matcher m=HASH.matcher(magnet);
        // Never accept tracker, webseed, peer or filename parameters from a page.
        if(m.matches())results.offer(new Candidate(null,m.group(1)));
    }
    Candidate next(long millis) throws InterruptedException {
        return results.poll(millis,TimeUnit.MILLISECONDS);
    }
    private void rss(String host,String path){
        try {
            String xml=new String(get(new URL("https",host,path),1024*1024),StandardCharsets.UTF_8);
            for(URL url:links(episode,host,xml)){
                if(closed)return;
                try {
                    byte[] data=get(url,2*1024*1024);
                    if(data.length>64 && data[0]=='d') {
                        results.offer(new Candidate(data,null));
                        return;
                    }
                }catch(IOException ignored){}
            }
        }catch(IOException ignored){}
    }
    static List<URL> links(Episode ep,String host,String xml) {
        List<URL> urls=new ArrayList<>();
        Matcher item=ITEM.matcher(xml);
        while(urls.size()<3 && item.find()){
            String entry=item.group(1);
            Matcher title=TITLE.matcher(entry), link=LINK.matcher(entry);
            if(!title.find() || !link.find() || !ep.matches(title.group(1).replace("<![CDATA[","").replace("]]>","").replace("&amp;","&")))continue;
            try{
                URI u=URI.create(link.group(1).replace("&amp;","&"));
                if("https".equals(u.getScheme()) && host.equals(u.getHost()) && u.getRawUserInfo()==null &&
                    u.getPort()==-1 && u.getRawPath().matches("(?i)/(?:download/\\d{8}/[0-9a-f]{40}|t/\\d+|\\d+)\\.torrent"))
                    urls.add(u.toURL());
            }catch(Exception ignored){}
        }
        return urls;
    }
    private byte[] get(URL url,int max) throws IOException {
        HttpURLConnection c=(HttpURLConnection)url.openConnection();
        c.setInstanceFollowRedirects(false);
        c.setUseCaches(false);
        c.setConnectTimeout(3000);
        c.setReadTimeout(3000);
        active.add(c);
        try {
            if(closed || c.getResponseCode()!=200 || c.getContentLengthLong()>max)throw new IOException();
            try(InputStream input=c.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
                byte[] buf=new byte[8192];
                for(int n;(n=input.read(buf))!=-1;){
                    if(closed || out.size()+n>max)throw new IOException();
                    out.write(buf,0,n);
                }
                return out.toByteArray();
            }
        }finally{active.remove(c);c.disconnect();}
    }
    @Override public void close(){
        closed=true;
        pool.shutdownNow();
        for(HttpURLConnection c:active)c.disconnect();
        results.clear();
    }
}
