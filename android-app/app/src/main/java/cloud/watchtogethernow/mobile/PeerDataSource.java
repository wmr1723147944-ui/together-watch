package cloud.watchtogethernow.mobile;

import android.net.Uri;
import androidx.media3.common.C;
import androidx.media3.datasource.BaseDataSource;
import androidx.media3.datasource.DataSpec;
import cloud.watchtogethernow.peer.PeerStream;
import java.io.IOException;

/** Direct reads from the local engine. No cleartext network exception or local web server. */
final class PeerDataSource extends BaseDataSource {
    private final PeerStream stream;
    private long offset, remaining;
    private Uri uri;
    PeerDataSource(PeerStream stream){super(false);this.stream=stream;}
    @Override public long open(DataSpec spec) throws IOException {
        transferInitializing(spec);
        if(!"tw-peer".equals(spec.uri.getScheme()) || spec.position>stream.size)throw new IOException("Invalid range");
        uri=spec.uri;
        offset=spec.position;
        remaining=stream.size-offset;
        if(spec.length!=C.LENGTH_UNSET)remaining=Math.min(spec.length,remaining);
        transferStarted(spec);
        return remaining;
    }
    @Override public int read(byte[] buffer,int start,int length) throws IOException {
        if(length==0)return 0;
        if(remaining==0)return C.RESULT_END_OF_INPUT;
        int n=stream.read(offset,buffer,start,(int)Math.min(remaining,length));
        if(n<0)return C.RESULT_END_OF_INPUT;
        remaining-=n;
        offset+=n;
        bytesTransferred(n);
        return n;
    }
    @Override public Uri getUri(){return uri;}
    @Override public void close(){if(uri!=null){uri=null;transferEnded();}}
}
