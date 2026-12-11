package cloud.watchtogethernow.mobile;

import android.content.Context;
import android.opengl.GLES20;
import android.os.Handler;
import android.os.Looper;
import androidx.media3.common.VideoFrameProcessingException;
import androidx.media3.common.util.GlProgram;
import androidx.media3.common.util.GlUtil;
import androidx.media3.common.util.Size;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.effect.BaseGlShaderProgram;
import androidx.media3.effect.GlEffect;
import androidx.media3.effect.GlShaderProgram;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import org.json.JSONArray;
import org.json.JSONObject;

/** SDR-only local display effect. No reference to the player, its source, or the room. */
@androidx.annotation.OptIn(markerClass = UnstableApi.class)
final class AnimeEnhancement implements GlEffect {
    interface Notice { void show(String text); }
    interface Layout { void set(int axis,int width,int height); }
    static final String[] MODES={"off","efficiency","quality","ultra"};
    static final String[] LABELS={"关闭（原画）","效率档 · 较省算力","质量档 · 需要较强 GPU","超清增强 · 先修复再放大（耗电较高）"};
    static int index(String value) {return "ultra".equals(value)?3:"quality".equals(value)?2:"efficiency".equals(value)?1:0;}
    private final int mode;
    private final Notice notice;
    private final Layout layout;
    AnimeEnhancement(int mode,Notice notice,Layout layout){this.mode=mode;this.notice=notice;this.layout=layout;}
    @Override public GlShaderProgram toGlShaderProgram(Context context,boolean useHdr) throws VideoFrameProcessingException {
        try{return new Pipeline(context,mode,useHdr,notice,layout);}
        catch(GlUtil.GlException e){throw VideoFrameProcessingException.from(e);}
    }
    private static final String VERTEX="attribute vec2 xy; varying vec2 uv; void main(){uv=xy*.5+.5;gl_Position=vec4(xy,0.,1.);}";
    private static final float[] QUAD={-1,-1,1,-1,-1,1,1,1};
    private static final class Pass {
        final GlProgram program;
        final int[] inputs;
        final int output;
        Pass(GlProgram p,int[] in,int out){program=p;inputs=in;output=out;}
    }
    private static final class Pipeline extends BaseGlShaderProgram {
        final boolean hdr;
        final int mode;
        final Context context;
        final Notice notice;
        final GlProgram copy;
        final ArrayList<Pass> passes=new ArrayList<>();
        int[] textures={},fbos={};
        final int[] target=new int[1],viewport=new int[4];
        int width,height,axis;
        final Layout layout;
        final Handler ui=new Handler(Looper.getMainLooper());
        Pipeline(Context ctx,int mode,boolean hdr,Notice notice,Layout layout) throws GlUtil.GlException {
            super(hdr,1);
            this.context=ctx;this.hdr=hdr;this.mode=mode;this.notice=notice;this.layout=layout;
            copy=new GlProgram(VERTEX,"precision highp float;varying vec2 uv;uniform sampler2D t0;void main(){gl_FragColor=texture2D(t0,uv);}");
            copy.setBufferAttribute("xy",QUAD,2);
        }
        private void report(String why){
            new Handler(Looper.getMainLooper()).post(()->notice.show(why+"，本集显示原画"));
        }
        @Override public Size configure(int w,int h) {
            clear();width=w;height=h;axis=0;ui.post(()->layout.set(0,w,h));
            if(hdr){report("HDR 保留原有色彩");return new Size(w,h);}
            GLES20.glGetIntegerv(GLES20.GL_FRAMEBUFFER_BINDING,target,0);
            int previous=target[0];
            try(InputStream in=context.getAssets().open("enhancement/"+MODES[mode]+".json")) {
                ByteArrayOutputStream bytes=new ByteArrayOutputStream();
                byte[] buf=new byte[8192];int count;
                while((count=in.read(buf))!=-1)bytes.write(buf,0,count);
                JSONObject graph=new JSONObject(bytes.toString(StandardCharsets.UTF_8.name()));
                JSONArray list=graph.getJSONArray("passes");int slots=graph.getInt("slots");
                int[] limit=new int[1]; GLES20.glGetIntegerv(GLES20.GL_MAX_TEXTURE_SIZE,limit,0);
                if((long)w*h>2073600L || Math.max(w,h)*2>limit[0] || (long)w*h*slots*4>160L*1024*1024)
                    throw new IllegalStateException("size");
                // Keep the whole 2x enhanced picture. Pack the untouched frame
                // in the last third on the short axis (the view expands it).
                int pairAxis=FramePair.axis(w,h,limit[0],slots);
                GLES20.glGetIntegerv(GLES20.GL_MAX_TEXTURE_IMAGE_UNITS,limit,0);
                for(int i=0;i<list.length();i++){
                    JSONObject p=list.getJSONObject(i);JSONArray binds=p.getJSONArray("inputs");
                    if(binds.length()>limit[0])throw new IllegalStateException("texture units");
                    int[] inputs=new int[binds.length()];
                    for(int j=0;j<inputs.length;j++)inputs[j]=binds.getInt(j);
                    GlProgram program=new GlProgram(VERTEX,"#define PACKED_FEATURES\n"+p.getString("fragment"));
                    passes.add(new Pass(program,inputs,p.getInt("output")));
                    program.setBufferAttribute("xy",QUAD,2);
                    program.setFloatsUniformIfPresent("srcSize",new float[]{w,h});
                }
                textures=new int[slots];fbos=new int[slots];
                for(int i=0;i<slots;i++){
                    textures[i]=GlUtil.createTexture(w,h,false);fbos[i]=GlUtil.createFboForTexture(textures[i]);
                    if(GLES20.glCheckFramebufferStatus(GLES20.GL_FRAMEBUFFER)!=GLES20.GL_FRAMEBUFFER_COMPLETE)
                        throw new IllegalStateException("incomplete framebuffer");
                }
                axis=pairAxis;ui.post(()->layout.set(pairAxis,w,h));
                return new Size(w*(axis==1?3:2),h*(axis==2?3:2));
            } catch(Exception e) {
                clear();report("当前设备或分辨率不支持这个增强档位");return new Size(w,h);
            } finally {GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER,previous);}
        }
        @Override public void drawFrame(int input,long pts) throws VideoFrameProcessingException {
            GLES20.glGetIntegerv(GLES20.GL_FRAMEBUFFER_BINDING,target,0);
            GLES20.glGetIntegerv(GLES20.GL_VIEWPORT,viewport,0);
            try {
                if(!passes.isEmpty()){
                    try {
                        for(Pass p:passes){
                            if(p.output<0)pictureViewport(false);else {
                                GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER,fbos[p.output]);
                                GLES20.glViewport(0,0,width,height);
                            }
                            p.program.use();
                            for(int i=0;i<p.inputs.length;i++)
                                p.program.setSamplerTexIdUniform("t"+i,p.inputs[i]<0?input:textures[p.inputs[i]],i);
                            p.program.bindAttributesAndUniforms();GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP,0,4);
                        }
                        if(axis!=0){pictureViewport(true);copyInput(input);}
                        GlUtil.checkGlError();return;
                    } catch(GlUtil.GlException | RuntimeException e){restoreTarget();clear();report("增强渲染中断");}
                }
                pictureViewport(false);copyInput(input);
                if(axis!=0){pictureViewport(true);copyInput(input);}
            } catch(GlUtil.GlException e){throw VideoFrameProcessingException.from(e,pts);}
            finally {restoreTarget();}
        }
        private void copyInput(int input) throws GlUtil.GlException{
            copy.use();copy.setSamplerTexIdUniform("t0",input,0);copy.bindAttributesAndUniforms();
            GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP,0,4);
        }
        private void pictureViewport(boolean original){
            restoreTarget();int x=viewport[0],y=viewport[1],w=viewport[2],h=viewport[3];
            if(axis==1){int n=w*2/3;GLES20.glViewport(original?x+n:x,y,original?w-n:n,h);}
            // GL origin is bottom left; the original occupies the bottom third.
            if(axis==2){int n=h/3;GLES20.glViewport(x,original?y:y+n,w,original?n:h-n);}
        }
        private void restoreTarget(){
            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER,target[0]);
            GLES20.glViewport(viewport[0],viewport[1],viewport[2],viewport[3]);
        }
        private void clear(){
            for(Pass p:passes)try{p.program.delete();}catch(GlUtil.GlException ignored){}
            passes.clear();
            GLES20.glDeleteFramebuffers(fbos.length,fbos,0);GLES20.glDeleteTextures(textures.length,textures,0);
            textures=new int[0];fbos=new int[0];
        }
        @Override public void release() throws VideoFrameProcessingException {
            try{clear();copy.delete();}catch(GlUtil.GlException e){throw VideoFrameProcessingException.from(e);}
            finally{super.release();}
        }
    }
}
