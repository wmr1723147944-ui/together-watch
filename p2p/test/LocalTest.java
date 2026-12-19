package cloud.watchtogethernow.peer;

import org.libtorrent4j.*;
import org.libtorrent4j.swig.settings_pack;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.*;

public class LocalTest {
    static void check(boolean ok,String message){if(!ok)throw new AssertionError(message);}
    static void match() throws Exception{
        Episode ep=new Episode("星空之旅 第四季","线路 11 · 第14集");
        check(ep.matches("[字幕组] 星空之旅 第四季 / Space S4 - 14 [1080p].mp4"),"bilingual episode");
        check(ep.matches("星空之旅 S04E14.mp4"),"S04E14");
        check(!ep.matches("星空之旅 S04E15.mp4"),"wrong episode");
        check(!ep.matches("星空之旅 S03E14.mp4"),"wrong season");
        check(!ep.matches("星空之旅 第四季 [01-14].mp4"),"batch");
        check(!ep.matches("星空之旅续集 第四季 [14].mp4"),"different series");
        String xml="<item><title><![CDATA[星空之旅 第四季 [14]]]></title><enclosure url=\"https://acg.rip/t/1234.torrent\" /></item>";
        check(PeerSearch.links(ep,"acg.rip",xml).size()==1,"ACG RSS");
        check(PeerSearch.links(ep,"acg.rip",xml.replace("acg.rip","127.0.0.1")).isEmpty(),"wrong origin");
        String hash="abcdef1234".repeat(4);
        check(PeerSearch.links(ep,"mikanime.tv",xml.replace("acg.rip/t/1234","mikanime.tv/Download/20261201/"+hash)).size()==1,"Mikan");
        try(PeerSearch search=new PeerSearch(ep)){
            search.offerMagnet("星空之旅 S04E14","magnet:?xt=urn:btih:"+hash+"&tr=http://localhost/");
            check(hash.equals(search.next(100).hash),"drop untrusted tracker");
        }
    }
    static SessionParams local(){
        SettingsPack cfg=new SettingsPack();
        cfg.setString(settings_pack.string_types.listen_interfaces.swigValue(),"127.0.0.1:0");
        for(settings_pack.bool_types o:new settings_pack.bool_types[]{settings_pack.bool_types.enable_upnp,
            settings_pack.bool_types.enable_natpmp,settings_pack.bool_types.enable_lsd,settings_pack.bool_types.enable_dht})
            cfg.setBoolean(o.swigValue(),false);
        return new SessionParams(cfg);
    }
    static TorrentInfo fixture(byte[] file)throws Exception{
        ByteArrayOutputStream b=new ByteArrayOutputStream();
        String name="Synthetic [01].mp4";
        b.write(("d4:infod6:lengthi"+file.length+"e4:name"+name.length()+":"+name+
            "12:piece lengthi65536e6:pieces"+(file.length/65536*20)+":").getBytes(StandardCharsets.US_ASCII));
        for(int i=0;i<file.length;i+=65536)b.write(MessageDigest.getInstance("SHA-1").digest(Arrays.copyOfRange(file,i,i+65536)));
        b.write("ee".getBytes(StandardCharsets.US_ASCII));
        return new TorrentInfo(b.toByteArray());
    }

    public static void main(String[] args)throws Exception{
        match();
        byte[] data=new byte[65536*32];
        new Random(51).nextBytes(data);
        TorrentInfo ti=fixture(data);
        Episode ep=new Episode("Synthetic","第01集");
        check(PeerStream.accept(ti,ep),"safe file");
        SessionManager seed=new SessionManager();
        File root=Files.createTempDirectory(new File(args[0]).toPath(),"local-test-").toFile();
        File source=new File(root,ti.files().fileName(0));
        Files.write(source.toPath(),data);
        try(PeerStream reader=new PeerStream(root,new PeerSearch(ep))){
            seed.start(local());
            seed.download(ti,root);
            var field=PeerStream.class.getDeclaredField("manager");field.setAccessible(true);
            SessionManager client=(SessionManager)field.get(reader);
            client.start(local());
            var attach=PeerStream.class.getDeclaredMethod("attach",TorrentInfo.class);attach.setAccessible(true);
            attach.invoke(reader,ti);
            for(int i=0;i<100 && (seed.find(ti.infoHash())==null || !seed.find(ti.infoHash()).havePiece(31));i++)Thread.sleep(50);
            check(seed.find(ti.infoHash()).havePiece(31),"seed ready");
            client.find(ti.infoHash()).swig().connect_peer(new TcpEndpoint("127.0.0.1",seed.swig().listen_port()).swig());
            for(int i:new int[]{0,data.length-2048,123456}){
                byte[] buf=new byte[1024];
                int n=reader.read(i,buf,0,buf.length);
                check(n==buf.length && Arrays.equals(buf,Arrays.copyOfRange(data,i,i+n)),"offset "+i);
            }
            PeerStream.restrict(client);
            System.out.println("PASS: matching, two loopback peers, head/tail/backward reads");
        }finally{seed.stop();source.delete();root.delete();}
    }
}
