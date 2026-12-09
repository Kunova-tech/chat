package app.chat.mobile;

import static org.junit.Assert.assertEquals;

import app.chat.mobile.BackPolicy.Action;
import org.junit.Test;

/** 系统返回键：网页在听就交给网页，不然 WebView 后退，退不了放到后台 */
public class BackPolicyTest {

    @Test
    public void theWebPageDecidesWhenItListens() {
        assertEquals(Action.WEB, BackPolicy.decide(true, true));
        assertEquals(Action.WEB, BackPolicy.decide(true, false));
    }

    @Test
    public void withoutTheWebPageGoBackInHistory() {
        assertEquals(Action.HISTORY, BackPolicy.decide(false, true));
    }

    @Test
    public void nothingToGoBackToMinimizesInsteadOfClosing() {
        assertEquals(Action.MINIMIZE, BackPolicy.decide(false, false));
    }
}
