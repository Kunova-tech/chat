package app.chat.file.internal;

import app.chat.shared.web.ApiException;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import org.apache.poi.openxml4j.opc.OPCPackage;
import org.apache.poi.openxml4j.opc.PackageAccess;
import org.apache.poi.openxml4j.util.ZipSecureFile;
import org.apache.poi.ss.usermodel.BuiltinFormats;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.ss.usermodel.DateUtil;
import org.apache.poi.ss.usermodel.FillPatternType;
import org.apache.poi.ss.usermodel.HorizontalAlignment;
import org.apache.poi.ss.util.CellRangeAddress;
import org.apache.poi.ss.util.CellReference;
import org.apache.poi.util.XMLHelper;
import org.apache.poi.xssf.eventusermodel.ReadOnlySharedStringsTable;
import org.apache.poi.xssf.eventusermodel.XSSFReader;
import org.apache.poi.xssf.model.StylesTable;
import org.apache.poi.xssf.usermodel.XSSFColor;
import org.apache.poi.xssf.usermodel.XSSFRelation;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.xml.sax.Attributes;
import org.xml.sax.InputSource;
import org.xml.sax.SAXException;
import org.xml.sax.helpers.DefaultHandler;

/**
 * 把 xlsx 读成页面里能画的表格（ADR-0038）：每一格显示的字（按 Excel 的数字格式）、粗体、底色、字色、列宽、合并的格子。
 * 一行行读，不把整本装进内存。公式给上次存下的结果，不重新算；图表、图片、条件格式不管。
 * 隐藏的工作表、行、列不给（和在 Excel 里打开看到的一样）。太大的只读前面一部分，cut 为 true。
 * 日志只记大小和用时（ADR-0011）。
 */
@Component
class SheetGrids {

    private static final Logger log = LoggerFactory.getLogger(SheetGrids.class);

    static final int MAX_ROWS = 5_000;
    static final int MAX_COLS = 200;
    static final int MAX_SHEETS = 50;
    /** 整本一共最多多少格（有字或者有底色的） */
    static final int MAX_CELLS = 200_000;
    private static final int MAX_TEXT = 2_000;
    private static final int MAX_MERGES = 5_000;
    /** 所有不同的字放在一起要整个读进内存，解压后超过这么大的不读 */
    private static final long MAX_STRINGS_BYTES = 80L * 1024 * 1024;

    static {
        ZipSecureFile.setMaxEntrySize(512L * 1024 * 1024);
    }

    /** 样子：b 粗体，bg 底色，fg 字色（#rrggbb），al 对齐（left / center / right）；没有的是 null */
    record Style(Boolean b, String bg, String fg, String al) {
    }

    /** 一列：第几列（0 起）、宽多少像素；w = 0 是隐藏 */
    record Col(int i, int w) {
    }

    /** 一行：第几行（1 起），c 里每格是 [第几列（0 起）, 显示的字, styles 里的第几个] */
    record Row(int r, List<Object[]> c) {
    }

    /** merges 每个是 [第一行, 第一列, 最后一行, 最后一列]，行从 1 起、列从 0 起 */
    record Sheet(String name, List<Col> cols, List<Row> rows, List<int[]> merges, List<Integer> hiddenRows, boolean cut) {
    }

    record Grid(List<Style> styles, List<Sheet> sheets) {
    }

    private record SheetRef(String name, String relId) {
    }

    /** 同时最多读两本，多了排队 */
    private final Semaphore slots = new Semaphore(2);

    /** 读不出来（坏了、有密码、不是 xlsx）422 preview_failed；字太多 413 preview_too_large；排队太久 503 */
    Grid read(Path file) {
        long started = System.nanoTime();
        try {
            if (!slots.tryAcquire(30, TimeUnit.SECONDS)) {
                throw DocumentPreviews.unavailable();
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw DocumentPreviews.unavailable();
        }
        try (var pkg = OPCPackage.open(file.toFile(), PackageAccess.READ)) {
            for (var part : pkg.getPartsByContentType(XSSFRelation.SHARED_STRINGS.getContentType())) {
                if (part.getSize() > MAX_STRINGS_BYTES) {
                    throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "preview_too_large",
                        "This workbook is too large to open here; download it instead");
                }
            }
            var grid = new Reading(pkg).grid();
            log.info("preview.sheet_read sheets={} ms={}", grid.sheets().size(), (System.nanoTime() - started) / 1_000_000);
            return grid;
        } catch (ApiException e) {
            throw e;
        } catch (Exception e) {
            // 出错信息里可能带着表格内容，只记是哪一种
            log.warn("preview.sheet_failed {}", e.getClass().getSimpleName());
            throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "preview_failed",
                "This file couldn't be turned into a preview");
        } finally {
            slots.release();
        }
    }

    /** 读一本：格式、共用的字，然后一张张工作表 */
    private static final class Reading {

        private final XSSFReader reader;
        private final StylesTable styles;
        private final ReadOnlySharedStringsTable strings;
        private final DataFormatter formatter = new DataFormatter(Locale.ENGLISH);
        private final List<SheetRef> refs = new ArrayList<>();
        private final List<Style> palette = new ArrayList<>();
        private final Map<Style, Integer> paletteIndex = new HashMap<>();
        /** 表里的样式号（数字和文字分开，数字默认靠右）→ palette 里的第几个 */
        private final Map<Integer, Integer> seen = new HashMap<>();
        private boolean date1904;
        private int cells;

        Reading(OPCPackage pkg) throws Exception {
            reader = new XSSFReader(pkg);
            styles = reader.getStylesTable();
            strings = new ReadOnlySharedStringsTable(pkg);
        }

        Grid grid() throws Exception {
            try (var in = reader.getWorkbookData()) {
                parse(in, new WorkbookHandler());
            }
            var sheets = new ArrayList<Sheet>();
            for (var ref : refs) {
                if (sheets.size() == MAX_SHEETS) {
                    break;
                }
                var handler = new SheetHandler();
                try (var in = reader.getSheet(ref.relId())) {
                    parse(in, handler);
                } catch (Enough e) {
                    handler.cut = true;
                }
                sheets.add(new Sheet(ref.name(), handler.cols, handler.rows, handler.merges, handler.hiddenRows, handler.cut));
            }
            return new Grid(palette, sheets);
        }

        private static void parse(InputStream in, DefaultHandler handler) throws Exception {
            var xml = XMLHelper.newXMLReader();
            xml.setContentHandler(handler);
            xml.parse(new InputSource(in));
        }

        private int style(int index, boolean number) {
            return seen.computeIfAbsent(index * 2 + (number ? 1 : 0), k -> {
                Boolean bold = null;
                String bg = null;
                String fg = null;
                String align = number ? "right" : null;
                if (index >= 0 && index < styles.getNumCellStyles()) {
                    var s = styles.getStyleAt(index);
                    bold = s.getFont().getBold() ? true : null;
                    fg = hex(s.getFont().getXSSFColor());
                    if (s.getFillPattern() == FillPatternType.SOLID_FOREGROUND) {
                        bg = hex(s.getFillForegroundXSSFColor());
                    }
                    if (s.getAlignment() == HorizontalAlignment.LEFT) {
                        align = "left";
                    } else if (s.getAlignment() == HorizontalAlignment.RIGHT) {
                        align = "right";
                    } else if (s.getAlignment() == HorizontalAlignment.CENTER
                        || s.getAlignment() == HorizontalAlignment.CENTER_SELECTION) {
                        align = "center";
                    }
                }
                // 白底、黑字就是默认的样子
                var made = new Style(bold, "#ffffff".equals(bg) ? null : bg, "#000000".equals(fg) ? null : fg, align);
                return paletteIndex.computeIfAbsent(made, m -> {
                    palette.add(m);
                    return palette.size() - 1;
                });
            });
        }

        private static String hex(XSSFColor color) {
            if (color == null || color.isAuto()) {
                return null;
            }
            // 65 号是「窗口背景」，就是白：在线编辑器存回来的白字用它
            if (color.isIndexed() && color.getIndexed() == 65) {
                return "#ffffff";
            }
            var tinted = color.getRGBWithTint();
            // 用编号记的老颜色（黄色 13 号之类）只有 getRGB 认识
            var rgb = tinted == null ? color.getRGB() : tinted;
            return rgb == null || rgb.length < 3 ? null
                : String.format("#%02x%02x%02x", rgb[rgb.length - 3], rgb[rgb.length - 2], rgb[rgb.length - 1]);
        }

        private String number(String raw, int index) {
            double value;
            try {
                value = Double.parseDouble(raw);
            } catch (NumberFormatException e) {
                return raw;
            }
            int format = 0;
            String pattern = null;
            if (index >= 0 && index < styles.getNumCellStyles()) {
                var s = styles.getStyleAt(index);
                format = s.getDataFormat();
                pattern = s.getDataFormatString();
            }
            // 「系统的短日期」每台电脑显示不一样，写成不会看错月和日的样子
            if (format == 14) {
                pattern = "yyyy-mm-dd";
            } else if (format == 22) {
                pattern = "yyyy-mm-dd h:mm";
            } else if (pattern == null) {
                pattern = BuiltinFormats.getBuiltinFormat(format) == null ? "General" : BuiltinFormats.getBuiltinFormat(format);
            }
            // 「yyyy"年"m"月"d"日"」：POI 会把日期格式里的引号也写出来，字本来就不用引
            if (pattern.indexOf('"') >= 0 && DateUtil.isADateFormat(format, pattern)) {
                pattern = pattern.replaceAll("\"([^\"A-Za-z]*)\"", "$1");
            }
            return formatter.formatRawCellContents(value, format == 14 || format == 22 ? 0xff : format, pattern, date1904);
        }

        /** 工作簿：有哪些工作表（隐藏的不要）、日期从哪一年算 */
        private final class WorkbookHandler extends DefaultHandler {
            @Override
            public void startElement(String uri, String name, String qName, Attributes a) {
                if (name.equals("workbookPr")) {
                    date1904 = truthy(a.getValue("date1904"));
                } else if (name.equals("sheet")) {
                    var state = a.getValue("state");
                    String rel = null;
                    for (int i = 0; i < a.getLength(); i++) {
                        if (a.getLocalName(i).equals("id")) {
                            rel = a.getValue(i);
                        }
                    }
                    if (rel != null && (state == null || state.equals("visible"))) {
                        refs.add(new SheetRef(a.getValue("name"), rel));
                    }
                }
            }
        }

        private final class SheetHandler extends DefaultHandler {
            final List<Col> cols = new ArrayList<>();
            final List<Row> rows = new ArrayList<>();
            final List<int[]> merges = new ArrayList<>();
            final List<Integer> hiddenRows = new ArrayList<>();
            private final Set<Integer> hiddenCols = new HashSet<>();
            boolean cut;
            private int row;
            private int col;
            private boolean rowHidden;
            private Row current;
            private String type;
            private int style;
            private String value;
            private StringBuilder text;

            @Override
            public void startElement(String uri, String name, String qName, Attributes a) throws SAXException {
                switch (name) {
                    case "col" -> column(a);
                    case "row" -> {
                        row = a.getValue("r") == null ? row + 1 : Integer.parseInt(a.getValue("r"));
                        col = -1;
                        if (row > MAX_ROWS) {
                            throw new Enough();
                        }
                        rowHidden = truthy(a.getValue("hidden"));
                        if (rowHidden) {
                            hiddenRows.add(row);
                        }
                        current = new Row(row, new ArrayList<>());
                    }
                    case "c" -> {
                        col = a.getValue("r") == null ? col + 1 : new CellReference(a.getValue("r")).getCol();
                        type = a.getValue("t");
                        style = a.getValue("s") == null ? 0 : Integer.parseInt(a.getValue("s"));
                        value = null;
                    }
                    case "v", "t" -> text = new StringBuilder();
                    // 注音（日文的假名）不是格子里的字
                    case "rPh" -> text = null;
                    case "mergeCell" -> merge(a.getValue("ref"));
                    default -> { }
                }
            }

            @Override
            public void characters(char[] ch, int start, int length) {
                if (text != null) {
                    text.append(ch, start, length);
                }
            }

            @Override
            public void endElement(String uri, String name, String qName) throws SAXException {
                switch (name) {
                    case "v", "t" -> {
                        if (text != null) {
                            value = value == null || name.equals("v") ? text.toString() : value + text;
                        }
                        text = null;
                    }
                    case "c" -> cell();
                    case "row" -> {
                        if (!current.c().isEmpty()) {
                            rows.add(current);
                        }
                    }
                    default -> { }
                }
            }

            private void cell() throws SAXException {
                if (col >= MAX_COLS) {
                    cut = true;
                    return;
                }
                if (rowHidden || hiddenCols.contains(col)) {
                    return;
                }
                boolean number = value != null && (type == null || type.equals("n"));
                String shown = value == null ? "" : switch (type == null ? "n" : type) {
                    case "s" -> strings.getItemAt(Integer.parseInt(value.strip())).getString();
                    case "b" -> value.strip().equals("1") ? "TRUE" : "FALSE";
                    case "n" -> number(value, style);
                    default -> value;
                };
                int look = style(style, number);
                if (shown.isEmpty() && palette.get(look).bg() == null) {
                    return;
                }
                if (++cells > MAX_CELLS) {
                    throw new Enough();
                }
                current.c().add(new Object[] {col, shown.length() > MAX_TEXT ? shown.substring(0, MAX_TEXT) + "…" : shown, look});
            }

            private void column(Attributes a) {
                int from = Integer.parseInt(a.getValue("min")) - 1;
                int to = Math.min(Integer.parseInt(a.getValue("max")) - 1, MAX_COLS - 1);
                boolean hidden = truthy(a.getValue("hidden"));
                var width = a.getValue("width");
                for (int i = from; i <= to; i++) {
                    if (hidden) {
                        hiddenCols.add(i);
                        cols.add(new Col(i, 0));
                    } else if (width != null) {
                        // Excel 的列宽是几个数字宽：每个 7 像素，两边留 5
                        cols.add(new Col(i, (int) Math.clamp(Math.round(Double.parseDouble(width) * 7 + 5), 24, 600)));
                    }
                }
            }

            private void merge(String ref) {
                if (ref == null || merges.size() >= MAX_MERGES) {
                    return;
                }
                var range = CellRangeAddress.valueOf(ref);
                if (range.getFirstColumn() < MAX_COLS && range.getFirstRow() < MAX_ROWS) {
                    merges.add(new int[] {range.getFirstRow() + 1, range.getFirstColumn(),
                        Math.min(range.getLastRow() + 1, MAX_ROWS), Math.min(range.getLastColumn(), MAX_COLS - 1)});
                }
            }
        }

        private static boolean truthy(String v) {
            return "1".equals(v) || "true".equals(v);
        }
    }

    /** 读够了，不再往下读 */
    private static final class Enough extends SAXException {
        private static final long serialVersionUID = 1L;
    }
}
