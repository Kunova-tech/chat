package app.chat.file.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import app.chat.file.FileTooLargeException;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class LocalDiskFileStorageTests {

    @TempDir
    Path root;

    private static InputStream bytes(String s) {
        return new ByteArrayInputStream(s.getBytes(StandardCharsets.UTF_8));
    }

    @Test
    void storesAndReadsBack() throws IOException {
        var storage = new LocalDiskFileStorage(root);
        String key = storage.newKey();

        long written = storage.store(key, bytes("hello"), 100);

        assertThat(written).isEqualTo(5);
        try (InputStream in = storage.open(key)) {
            assertThat(new String(in.readAllBytes(), StandardCharsets.UTF_8)).isEqualTo("hello");
        }
    }

    @Test
    void storeKeepingLeavesTheSourceAndEitherCanBeDeleted() throws IOException {
        var storage = new LocalDiskFileStorage(root);
        var source = Files.writeString(root.resolve("part"), "hello");
        String key = storage.newKey();

        assertThat(storage.storeKeeping(key, source, 100)).isEqualTo(5);
        assertThat(source).exists();
        Files.delete(source);
        try (InputStream in = storage.open(key)) {
            assertThat(new String(in.readAllBytes(), StandardCharsets.UTF_8)).isEqualTo("hello");
        }
        var large = Files.writeString(root.resolve("large"), "too large");
        assertThatThrownBy(() -> storage.storeKeeping(storage.newKey(), large, 3)).isInstanceOf(FileTooLargeException.class);
        assertThat(large).exists();
    }

    @Test
    void rejectsFilesOverTheLimitAndLeavesNothingBehind() throws IOException {
        var storage = new LocalDiskFileStorage(root);
        String key = storage.newKey();

        assertThatThrownBy(() -> storage.store(key, bytes("too large"), 3)).isInstanceOf(FileTooLargeException.class);

        try (var files = Files.walk(root)) {
            assertThat(files.filter(Files::isRegularFile)).isEmpty();
        }
    }

    @Test
    void rejectsKeysThatTryToEscapeTheRoot() throws IOException {
        var storage = new LocalDiskFileStorage(root);

        assertThatThrownBy(() -> storage.open("../../etc/passwd")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> storage.open("ab/not-a-uuid")).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> storage.open(null)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void deleteIsIdempotent() throws IOException {
        var storage = new LocalDiskFileStorage(root);
        String key = storage.newKey();
        storage.store(key, bytes("x"), 10);

        storage.delete(key);
        storage.delete(key);

        assertThatThrownBy(() -> storage.open(key)).isInstanceOf(IOException.class);
    }
}
