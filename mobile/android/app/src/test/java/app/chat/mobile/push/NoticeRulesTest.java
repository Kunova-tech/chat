package app.chat.mobile.push;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import app.chat.mobile.push.NoticeRules.Notice;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

public class NoticeRulesTest {

    /** 越后面越旧 */
    private static List<Notice> notices(int count) {
        List<Notice> list = new ArrayList<>();
        for (int i = 0; i < count; i++) {
            list.add(new Notice("c" + i, 1, 1000 - i, true));
        }
        return list;
    }

    @Test
    public void nothingIsRemovedWhileThereIsRoom() {
        assertTrue(NoticeRules.toRemove(notices(NoticeRules.KEEP - 1), "call:1").isEmpty());
    }

    @Test
    public void theOldestMakesRoomForACall() {
        List<Notice> old = NoticeRules.toRemove(notices(NoticeRules.KEEP), "call:1");
        assertEquals(1, old.size());
        assertEquals("c39", old.get(0).tag);
    }

    @Test
    public void aFullTrayIsBroughtBackUnderTheLimit() {
        assertEquals(50 + 1 - NoticeRules.KEEP, NoticeRules.toRemove(notices(50), "call:1").size());
    }

    @Test
    public void replacingANoticeNeedsNoRoom() {
        assertTrue(NoticeRules.toRemove(notices(NoticeRules.KEEP), "c3").isEmpty());
    }

    @Test
    public void callsAndOngoingNoticesStay() {
        List<Notice> list = notices(NoticeRules.KEEP - 1);
        list.add(new Notice("call:0", 1, 0, false));
        assertEquals("c38", NoticeRules.toRemove(list, "call:1").get(0).tag);
    }
}
