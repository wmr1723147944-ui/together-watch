package cloud.watchtogethernow.peer;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.Base64;

/** Only the parent can read media. Commands and replies never use a local HTTP port. */
public final class Worker {
    static String decode(String value){
        return new String(Base64.getDecoder().decode(value),StandardCharsets.UTF_8);
    }
    public static void main(String[] args) {
        DataOutputStream out=new DataOutputStream(System.out);
        System.setOut(System.err);
        try(BufferedReader in=new BufferedReader(new InputStreamReader(System.in,StandardCharsets.US_ASCII))){
            Episode ep=new Episode(decode(in.readLine()),decode(in.readLine()));
            PeerSearch index=new PeerSearch(ep);
            try(PeerStream stream=new PeerStream(new File(args[0]),index)){
                Thread reader=new Thread(()->{
                    try {
                        stream.start(ep);
                        out.writeLong(stream.size);
                        out.writeUTF(stream.extension);
                        out.flush();
                    }catch(Throwable e){
                        // A miss is common: free the session and its directory before exiting.
                        stream.close();
                        System.exit(1);
                    }
                });
                reader.start();
                byte[] block=new byte[128*1024];
                String line;
                while((line=in.readLine())!=null){
                    String[] parts=line.split(" ");
                    if(parts[0].equals("m")){
                        index.offerMagnet(decode(parts[1]),decode(parts[2]));
                        continue;
                    }
                    reader.join();
                    int count=stream.read(Long.parseLong(parts[0]),block,0,Math.min(block.length,Integer.parseInt(parts[1])));
                    if(count<=0)break;
                    out.writeInt(count);
                    out.write(block,0,count);
                    out.flush();
                }
            }
        }catch(Throwable e){System.exit(1);}
    }
}
