package cloud.watchtogethernow.mobile;

import org.junit.Test;
import static org.junit.Assert.*;

public class ProgramPolicyTest {
    private final String server="https://watchtogethernow.cloud";
    @Test public void xingchenRoomAndPickerPreserveLineAndEpisode() {
        String root="https://www.xingchenys.com";
        ProgramPolicy.Selection s=ProgramPolicy.fromPage(root+"/watch/9129-2-4/");
        assertEquals("xingchen",s.source);assertEquals("9129",s.item);assertEquals("2-4",s.episode);
        assertTrue(s.exact());assertFalse(s.needsConfirmation());
        String route=server+"/discover/play/xingchen/9129/";
        assertNull(ProgramPolicy.pickerSelection(route+"2-4",server,s));
        assertEquals(root+"/watch/9129-2-5/",ProgramPolicy.pickerSelection(route+"2-5",server,s).page);
        for(String invalid:new String[]{root+"/movie/9129/",root+"/watch/1-0-1/",root+"/watch/1-1-1/?token=x",root+".evil.test/watch/1-1-1/"})
            assertNull(ProgramPolicy.fromPage(invalid));
    }
    @Test public void pickerAllowsReviewedSourceSwitchButNotCurrentRetiredOrRemote() {
        ProgramPolicy.Selection current=ProgramPolicy.create("cupfox","12","ep2");
        ProgramPolicy.Selection next=ProgramPolicy.pickerSelection(server+"/discover/play/kanju/av_demo/ep-e2",server,current);
        assertNotNull(next);assertEquals("kanju",next.source);assertEquals("ep-e2",next.episode);
        assertNotNull(ProgramPolicy.pickerSelection(server+"/discover/play/cupfox/12/ep3",server,current));
        for(String url:new String[]{server+"/discover/play/cupfox/12/ep2",server+"/discover/play/huarw/12/12-1-1",
            "https://www.kanju.ai/player/av_demo?episode=e2","https://evil.test/discover/play/kanju/av_demo/ep-e2",
            server+"/discover/play/kanju/av_demo/ep-e2?token=x","javascript:alert(1)"})
            assertNull(ProgramPolicy.pickerSelection(url,server,current));
    }
    @Test public void invitationHandoffCarriesOnlyPublicEpisodeIdentity() {
        ProgramPolicy.Selection s=ProgramPolicy.handoff(server+"/discover/play/kanju/abc/ep-part%3A2",server);
        assertNotNull(s);assertEquals("https://www.kanju.ai/player/abc?episode=part%3A2",s.page);
        assertTrue(s.exact());assertTrue(s.needsConfirmation());
        assertNull(ProgramPolicy.handoff("https://evil.example/discover/play/kanju/abc/ep-2",server));
        assertNull(ProgramPolicy.handoff(server+"/discover/play/kanju/abc/ep-2?token=secret",server));
        assertNull(ProgramPolicy.handoff(server+"/discover/play/kanju/abc/ep-2#secret",server));
        assertNull(ProgramPolicy.handoff(server+"/discover/play/kanju/abc%2Fdef/ep-2",server));
    }
    @Test public void supportedPublicPagesRoundTrip() {
        String[][] fixtures={
            {"sample","sintel","video"},{"sample","bunny","video"},
            {"kanju","abc:123","ep-part:5"},{"kanju","abc","page"},
            {"huarw","39057471","39057471-1"},{"yhdmoe","123","EP5"},
            {"fcma","123-2","4"},{"ddys","test-movie","page"},
            {"blender","12345678-1234-1234-1234-123456789abc","video"},
            {"233dm","123456789012345678901234","1-3"},{"pkavi","23","1-4"}
        };
        for(String[] f:fixtures){
            ProgramPolicy.Selection s=ProgramPolicy.create(f[0],f[1],f[2]);assertNotNull(s);
            ProgramPolicy.Selection actual=ProgramPolicy.fromPage(s.page);assertNotNull(s.page,actual);
            assertEquals(s.source,actual.source);assertEquals(s.item,actual.item);assertEquals(s.episode,actual.episode);
        }
        assertTrue(ProgramPolicy.create("cupfox","123","ep3").needsConfirmation());
        assertFalse(ProgramPolicy.create("ddys","movie","page").exact());
    }
    @Test public void rejectCredentialsUnknownRoutesAndMalformedEpisodeIds() {
        for(String url:new String[]{"http://www.kanju.ai/player/abc","https://user:secret@www.kanju.ai/player/abc",
            "https://www.kanju.ai:8443/player/abc","https://www.kanju.ai.evil.example/player/abc",
            "https://www.kanju.ai/player/abc?token=secret","https://www.kanju.ai/player/abc?episode=1&episode=2",
            "https://www.kanju.ai/player/abc?episode=%2Fprivate","https://www.kanju.ai/player/abc#secret",
            "https://www.pkavi.com/py/1-1-2.html?token=private"})assertNull(url,ProgramPolicy.fromPage(url));
        assertNull(ProgramPolicy.create("kanju","../x","ep-1"));
        assertNull(ProgramPolicy.create("unknown","x","page"));
        assertNull(ProgramPolicy.create("pkavi","123","0-2"));
    }
    @Test public void onlyPublicLineIsRetainedForAnExactEpisode() {
        ProgramPolicy.Selection s=ProgramPolicy.fromPage("https://kanju.ai/player/abc?episode=3&line=2&from=search&resume=25&adult=false");
        assertNotNull(s);assertEquals("2",s.line);assertEquals("https://www.kanju.ai/player/abc?episode=3&line=2",s.page);
        assertNull(ProgramPolicy.withLine(ProgramPolicy.create("kanju","abc","ep-3"),"a&other=x"));
        assertNull(ProgramPolicy.withLine(ProgramPolicy.create("kanju","abc","page"),"2"));
    }
}
