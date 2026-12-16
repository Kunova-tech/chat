package app.chat.mobile.clip;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class ClipRulesTest {

    @Test
    public void findsImagesAmongTheTypes() {
        assertTrue(ClipRules.hasImageType(new String[] { "text/uri-list", "image/png" }));
        assertTrue(ClipRules.hasImageType(new String[] { "IMAGE/JPEG" }));
        assertTrue(ClipRules.hasImageType(new String[] { "image/*" }));
        assertFalse(ClipRules.hasImageType(new String[] { "text/plain", "text/html" }));
        assertFalse(ClipRules.hasImageType(new String[] {}));
        assertFalse(ClipRules.hasImageType(null));
        assertFalse(ClipRules.hasImageType(new String[] { null }));
    }

    @Test
    public void takesTheTypeFromTheDescriptionWhenTheAppWontSay() {
        assertEquals("image/png", ClipRules.firstImageType(new String[] { "text/plain", "image/png" }));
        assertEquals(null, ClipRules.firstImageType(new String[] { "image/*" }));
        assertEquals(null, ClipRules.firstImageType(new String[] { "text/plain" }));
        assertEquals(null, ClipRules.firstImageType(null));
    }

    @Test
    public void namesTheFileSoTheWebSeesAnImage() {
        assertEquals("猫.jpg", ClipRules.fileName("猫.jpg", "image/jpeg"));
        assertEquals("1702345.jpg", ClipRules.fileName("1702345", "image/jpeg"));
        assertEquals("image.png", ClipRules.fileName(null, "image/png"));
        assertEquals("image.webp", ClipRules.fileName("  ", "image/webp"));
        assertEquals("image.png", ClipRules.fileName(null, null));
        assertEquals("a.gif", ClipRules.fileName("a", "image/gif"));
    }
}
