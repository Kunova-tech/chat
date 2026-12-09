package app.chat.conversation.internal;

/**
 * 图文穿插：正文里每张夹在字中间的图片位置是一个 U+FFFC（第 n 个对应这条消息第 n 张图片附件），
 * 由前端写进去、前端显示。推送、动态、引用、置顶这些只要字的预览里把它换成空格。
 */
final class InlineImages {

    static final char MARK = '￼';

    private InlineImages() {
    }

    /** 去掉图片位置，只留字 */
    static String plain(String body) {
        return body == null ? "" : body.replace(MARK, ' ');
    }
}
