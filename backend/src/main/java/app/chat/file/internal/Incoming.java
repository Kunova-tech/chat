package app.chat.file.internal;

import app.chat.file.FileStorage;
import java.io.IOException;
import java.io.InputStream;
import org.springframework.web.multipart.MultipartFile;

/**
 * 要存的一个上传文件：用户给的文件名、大小，和怎么把内容放进存储。
 * 有两种来源：一个请求传完的（multipart，小文件和语音），分片上传传完的（{@link UploadSessions}，大文件）
 */
interface Incoming {

    /** 用户那边的文件名（还没清理过） */
    String originalName();

    /** 大小（multipart 是请求里说的，分片上传是收到的） */
    long size();

    /** 把内容写到 key 下，返回字节数；超过 maxBytes 抛 FileTooLargeException */
    long storeInto(FileStorage storage, String key, long maxBytes) throws IOException;

    /** 文件的记录写进数据库以后叫一次（在同一个事务里）：来源可以收掉了。事务没成的话来源要还在，能再来一次 */
    default void recorded() {
    }

    static Incoming of(MultipartFile file) {
        return new Incoming() {
            @Override
            public String originalName() {
                return file.getOriginalFilename();
            }

            @Override
            public long size() {
                return file.getSize();
            }

            @Override
            public long storeInto(FileStorage storage, String key, long maxBytes) throws IOException {
                try (InputStream in = file.getInputStream()) {
                    return storage.store(key, in, maxBytes);
                }
            }
        };
    }
}
