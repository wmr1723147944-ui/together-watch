package cloud.watchtogethernow.peer;

import java.text.Normalizer;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Only match the confirmed episode. Never guess a pack's file from its position. */
public final class Episode {
    private static final Pattern SEASON = Pattern.compile("第\\s*([0-9一二三四五六七八九十]+)\\s*[季期]|(?i)\\bs(?:eason\\s*)?0*(\\d{1,2})(?=\\b|e\\d)");
    private static final Pattern NUMBER = Pattern.compile("(?i)(?:第\\s*|(?<![a-z])(?:ep?|episode)\\s*|s\\d{1,2}e)0*(\\d{1,4})(?=\\s*[集话話期]|\\b|v\\d)|(?:\\[|【|\\s-\\s*)0*(\\d{1,4})(?=v\\d|\\]|】|\\s|$)");
    private static final Pattern RANGE = Pattern.compile("\\d\\s*[-~至]\\s*\\d|全集|合集|\\d+\\.\\d+\\s*[集话話]");
    public final String query;
    private final int season, number;
    private final String key;

    public Episode(String title, String label) {
        if (title == null || title.length()>160 || label == null || label.length()>100) throw new IllegalArgumentException();
        String name = normalize(title);
        season = season(name);
        query = SEASON.matcher(name).replaceAll(" ").trim();
        key = key(query);
        String part = normalize(label).replaceFirst("^线路\\s*\\d+\\s*[·:|/-]?\\s*", "");
        number = part.matches("\\d{1,4}") ? Integer.parseInt(part) :
            part.matches("正片|电影|HD|高清|蓝光|[1-48]K|(?:HD|BD)?(?:720|1080|2160)[pP]?") ? 0 : number(part);
        if (key.length()<2 || number<0 || season<1 || RANGE.matcher(part).find()) throw new IllegalArgumentException();
    }

    private static String normalize(String s) {
        return Normalizer.normalize(s, Normalizer.Form.NFKC).trim();
    }
    private static String key(String s) {
        return s.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]", "");
    }
    private static int season(String s) {
        Matcher m = SEASON.matcher(s);
        if (!m.find()) return 1;
        String n=m.group(1)==null?m.group(2):m.group(1);
        if (n.matches("\\d{1,2}")) return Integer.parseInt(n);
        return "零一二三四五六七八九十".indexOf(n);
    }
    private static int number(String s) {
        Matcher m=NUMBER.matcher(s);
        while(m.find()){
            int n=Integer.parseInt(m.group(1)==null?m.group(2):m.group(1));
            if(n>0 && n!=720 && n!=1080 && n<1900)return n;
        }
        return -1;
    }
    public boolean matches(String release) {
        if (release==null || release.length()>512) return false;
        String s=normalize(release).replaceAll("(?i)\\.(mp4|mkv|webm|m4v)$","").replace('_',' ');
        if (season(s)!=season || s.matches("(?i).*(预告|花絮|特典|\\b(?:ova|oad|sample|trailer|pv)\\b).*"))return false;
        s=SEASON.matcher(s.replaceAll("(?i)(s\\d{1,2})(e\\d+)","$1 $2")).replaceAll(" ");
        if(RANGE.matcher(s).find())return false;
        int n=number(s);
        if (number==0 ? n!=-1 : n!=number) return false;
        String clean=NUMBER.matcher(s).replaceAll(" ").replaceAll("\\[[^\\]]*\\]|【[^】]*】"," ");
        for(String alias:clean.split("[/|]")){
            String candidate=key(alias.replaceFirst("(?i)[ .-]+(?:19\\d\\d|20\\d\\d|\\d{3,4}p|web[- .]?dl|bluray|bdrip).*",""));
            if(candidate.equals(key)) return true;
        }
        return false;
    }
}
