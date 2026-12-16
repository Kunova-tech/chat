package app.chat.mobile.video;

/**
 * 看视频全屏时怎么摆（纯计算，方便测试）。外壳问网页全屏的那个视频多大（evaluateJavascript 回来的 JSON），
 * 横拍的（宽比高大）转横屏，和网页在手机浏览器里的做法一样；竖拍的、问不到的不动，跟着手机转。
 */
public final class FullscreenRules {

    private FullscreenRules() {}

    /** 在页面里问全屏的那个视频多大：回 [宽, 高]，不是视频、还不知道多大时回 null */
    public static final String SIZE_SCRIPT =
        "(function(){var e=document.fullscreenElement;"
            + "var v=e&&(e.tagName==='VIDEO'?e:e.querySelector&&e.querySelector('video'));"
            + "return v&&v.videoWidth>0?[v.videoWidth,v.videoHeight]:null})()";

    /** 网页答上来了（有宽有高）：答不上来时外壳过一会儿再问 */
    public static boolean known(String result) {
        return size(result) != null;
    }

    /** @param result evaluateJavascript 回来的字符串，比如 "[1280,720]"、"null" */
    public static boolean landscape(String result) {
        double[] size = size(result);
        return size != null && size[0] > size[1];
    }

    /** "[宽,高]" 里的两个数，都大于 0 才算；别的（null、空、不是数）回 null */
    private static double[] size(String result) {
        if (result == null) {
            return null;
        }
        String s = result.trim();
        if (!s.startsWith("[") || !s.endsWith("]")) {
            return null;
        }
        String[] parts = s.substring(1, s.length() - 1).split(",");
        if (parts.length != 2) {
            return null;
        }
        try {
            double width = Double.parseDouble(parts[0].trim());
            double height = Double.parseDouble(parts[1].trim());
            return width > 0 && height > 0 ? new double[] { width, height } : null;
        } catch (NumberFormatException e) {
            return null;
        }
    }
}
