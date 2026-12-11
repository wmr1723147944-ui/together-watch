package cloud.watchtogethernow.mobile;

/** Geometry shared by the GL writer and the display crop. The enhanced image
 * occupies the first two thirds; the original occupies the final third. */
final class FramePair {
    static final int NONE=0, HORIZONTAL=1, VERTICAL=2;
    static int axis(int width,int height,int textureLimit,int slots) {
        if(3L*Math.min(width,height)>textureLimit || (long)width*height*(slots+6)*4>224L*1024*1024)
            return NONE;
        return width<height?HORIZONTAL:VERTICAL;
    }
    static int surfaceSpan(int display){return display+(display+1)/2;}
    // Adjust for integer surface dimensions on devices with an odd viewport.
    static float originalScale(int display,int surface){return surface>0?3f*display/surface:1f;}
    static float originalOffset(int display){return -2f*display;}
    private FramePair(){}
}
