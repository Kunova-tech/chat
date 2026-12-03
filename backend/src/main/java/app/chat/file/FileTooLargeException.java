package app.chat.file;

import java.io.IOException;

public class FileTooLargeException extends IOException {

    public FileTooLargeException(long maxBytes) {
        super("File exceeds the limit of " + maxBytes + " bytes");
    }
}
