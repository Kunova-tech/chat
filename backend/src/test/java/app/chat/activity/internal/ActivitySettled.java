package app.chat.activity.internal;

import org.springframework.context.ApplicationContext;

/** 别的模块的测试看「动态」之前用：动态是后台线程记的，先等排着的写完 */
public final class ActivitySettled {

    private ActivitySettled() {
    }

    public static void await(ApplicationContext context) {
        context.getBean(ActivityRecorder.class).settle();
    }
}
