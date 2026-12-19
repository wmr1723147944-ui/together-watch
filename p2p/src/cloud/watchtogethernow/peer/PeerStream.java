package cloud.watchtogethernow.peer;

import java.io.*;
import java.nio.file.*;
import java.security.*;
import java.util.concurrent.*;
import org.libtorrent4j.*;
import org.libtorrent4j.swig.*;

/** One disposable, device-local stream. No listener for HTTP requests, no room transport. */
public final class PeerStream implements AutoCloseable {
    private final File dir;
    private final PeerSearch search;
    private final SessionManager manager=new SessionManager();
    private volatile boolean closed;
    private TorrentInfo info;
    private TorrentHandle handle;
    private File movie;
    private int cached=-1;
    private byte[] piece;
    private int window=-1;
    public long size;
    public String extension;

    public PeerStream(File parent, PeerSearch search) throws IOException{
        this.search=search;
        dir=Files.createTempDirectory(parent.toPath(),"tw-peer-").toFile();
    }
    static void restrict(SessionManager manager) {
        ip_filter filter=new ip_filter();
        for(String range:new String[]{
            "0.0.0.0 0.255.255.255","10.0.0.0 10.255.255.255","100.64.0.0 100.127.255.255",
            "127.0.0.0 127.255.255.255","169.254.0.0 169.254.255.255","172.16.0.0 172.31.255.255",
            "192.0.0.0 192.0.0.255","192.168.0.0 192.168.255.255","198.18.0.0 198.19.255.255",
            "224.0.0.0 255.255.255.255",":: 1fff:ffff:ffff:ffff:ffff:ffff:ffff:ffff","4000:: ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff"}){
            String[] ends=range.split(" ");
            filter.add_rule(Address.parseIp(ends[0]).swig(),Address.parseIp(ends[1]).swig(),1);
        }
        manager.swig().set_ip_filter(filter);
    }
    public synchronized void start(Episode ep) throws Exception {
        if(closed)throw new IOException();
        search.start();
        SettingsPack cfg=new SettingsPack();
        for(settings_pack.bool_types option:new settings_pack.bool_types[]{
            settings_pack.bool_types.enable_lsd,settings_pack.bool_types.enable_natpmp,settings_pack.bool_types.enable_upnp})
            cfg.setBoolean(option.swigValue(),false);
        cfg.setBoolean(settings_pack.bool_types.ssrf_mitigation.swigValue(),true);
        cfg.setInteger(settings_pack.int_types.connections_limit.swigValue(),48);
        cfg.setInteger(settings_pack.int_types.upload_rate_limit.swigValue(),128*1024);
        manager.start(new SessionParams(cfg));
        restrict(manager);
        long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(7);
        while(!closed && System.nanoTime()<deadline){
            PeerSearch.Candidate candidate=search.next(200);
            if(candidate==null)continue;
            byte[] bytes=candidate.data;
            if(bytes==null)bytes=manager.fetchMagnet("magnet:?xt=urn:btih:"+candidate.hash,4,dir);
            if(bytes==null || bytes.length>2*1024*1024)continue;
            TorrentInfo ti;
            try {ti=new TorrentInfo(bytes);}catch(RuntimeException invalid){continue;}
            if(!accept(ti,ep) || (candidate.hash!=null && !candidate.hash.equalsIgnoreCase(ti.infoHash().toHex())))continue;
            attach(ti);
            search.close();
            return;
        }
        throw new IOException("No matching peers");
    }

    static boolean accept(TorrentInfo ti,Episode ep){
        if(!ti.isValid() || !ti.swig().v1() || ti.isPrivate() || ti.numFiles()!=1 ||
            ti.totalSize()<=0 || ti.totalSize()>6L*1024*1024*1024 || ti.pieceLength()>8*1024*1024 ||
            ti.files().fileFlags(0).to_int()!=0)return false;
        String name=ti.files().fileName(0);
        return name.matches("(?i).+\\.(mp4|m4v|mkv|webm)") && ep.matches(name);
    }
    private void attach(TorrentInfo ti) throws IOException {
        info=ti;
        size=ti.totalSize();
        if(closed || dir.getUsableSpace()<size+268435456L)throw new IOException("Low storage");
        String name=ti.files().fileName(0);
        extension=name.substring(name.lastIndexOf('.')+1).toLowerCase(java.util.Locale.ROOT);
        movie=new File(dir,"play."+extension);
        // Construct new params from the info dictionary only. Don't inherit trackers,
        // web seeds, paths, peers or resume data from the remote torrent.
        AddTorrentParams p=new AddTorrentParams();
        p.setTorrentInfo(ti);
        p.setSavePath(dir.getAbsolutePath());
        int_string_map names=new int_string_map();
        names.put(0,movie.getName());
        p.swig().set_renamed_files(names);
        p.setFlags(p.getFlags().and_(TorrentFlags.AUTO_MANAGED.inv()).and_(TorrentFlags.PAUSED.inv())
            .or_(TorrentFlags.APPLY_IP_FILTER).or_(TorrentFlags.SEQUENTIAL_DOWNLOAD));
        ErrorCode error=new ErrorCode(new error_code());
        handle=new SessionHandle(manager.swig()).addTorrent(p,error);
        if(error.getValue()!=0 || handle==null || !handle.isValid())throw new IOException("Unavailable");
        handle.setPieceDeadline(ti.numPieces()-1,500);
        prioritize(0);
    }
    private void prioritize(int index){
        if(index>=window && window>=0 && index<window+4)return;
        if(window>=0)handle.clearPieceDeadlines();
        window=index;
        for(int j=0;j<8 && index+j<info.numPieces();j++)handle.setPieceDeadline(index+j,j*250);
    }
    public synchronized int read(long offset,byte[] dst,int begin,int count) throws IOException {
        if(closed || offset<0 || handle==null)throw new IOException("Closed");
        if(offset>=size)return -1;
        int index=(int)(offset/info.pieceLength());
        if(index!=cached){
            prioritize(index);
            long end=System.nanoTime()+TimeUnit.SECONDS.toNanos(7);
            while(true){
                if(closed || System.nanoTime()>=end)throw new IOException("Buffer timeout");
                if(handle.havePiece(index) && movie.isFile() && readVerified(index))break;
                try{Thread.sleep(60);}catch(InterruptedException e){throw new InterruptedIOException();}
            }
            cached=index;
        }
        int inPiece=(int)(offset%info.pieceLength());
        int n=Math.min(count, piece.length-inPiece);
        System.arraycopy(piece,inPiece,dst,begin,n);
        return n;
    }

    private boolean readVerified(int index) throws IOException {
        byte[] buf=new byte[info.pieceSize(index)];
        try(RandomAccessFile file=new RandomAccessFile(movie,"r")){
            file.seek((long)index*info.pieceLength());
            file.readFully(buf);
        }catch(EOFException e){return false;}
        try{
            if(!Sha1Hash.fromBytes(MessageDigest.getInstance("SHA-1").digest(buf)).toHex()
                .equals(info.hashForPiece(index).toHex()))return false;
        }catch(NoSuchAlgorithmException e){throw new IOException(e);}
        piece=buf;
        return true;
    }
    @Override public void close(){
        closed=true;
        search.close();
        synchronized(this){
            manager.stop();
            piece=null;
            if(movie!=null)movie.delete();
            dir.delete();
        }
    }
}
