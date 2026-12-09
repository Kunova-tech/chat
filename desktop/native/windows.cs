// 截图时「鼠标停在窗口上自动框住窗口」要知道屏幕上每个窗口的位置：Electron 没有这个接口，
// 用 Windows 自带的 C# 编译器（csc.exe，.NET Framework 4 里就有）编成一个小程序，外壳截图时跑它读输出。
// 输出：从最上面到最下面，每行一个看得见的窗口「句柄 左 上 右 下」，屏幕真实像素。只读位置，不碰窗口，不读标题和内容。
//
// 带参数 parts 时，每个窗口前面再列出它里面「占了大部分的那一块」：浏览器地址栏下面的网页、Electron 程序标题栏下面的内容。
// 只要宽至少是窗口的 60%、高至少 50% 的，按钮、侧边栏、地址栏这些小块不要（框选时只框整个窗口或这一大块，和微信一样）。
// 这几行的句柄写的也是外面那个窗口的（外壳按句柄跳过 Chat 自己时连里面的一起跳过）。框选时取鼠标下面第一个，就是小的那块。
// 从两处找：子窗口（老式程序），和 Windows 的「界面自动化」（UI Automation，读屏软件用的那套；现在的浏览器只有这里看得到）。
// 界面自动化要问每个程序，卡住的程序会一直不回话，所以在另一个线程里从最上面的窗口问起，到点就把问到的输出。
//
// 带参数 wheel 时一直开着，从输入一行行读「x y 滚多少 要跳过的句柄…」（屏幕真实像素），给那个点下面的窗口发一下滚轮（长截图自动往下滚）。
// 用 PostMessage 发 WM_MOUSEWHEEL，不动真的鼠标，不影响用户正在做的事；有的程序不认这种滚轮，外壳看画面没动就提示用户自己滚。
// 只能用 C# 5 的写法（csc 4.x）。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;

static class Program
{
    [StructLayout(LayoutKind.Sequential)]
    struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    struct POINT { public int X, Y; }

    delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);

    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc proc, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32.dll")] static extern IntPtr SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr hwnd, ref POINT point);
    [DllImport("user32.dll")] static extern IntPtr ChildWindowFromPointEx(IntPtr parent, POINT point, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder name, int max);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out RECT value, int size);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out int value, int size);

    const int GWL_EXSTYLE = -20;
    const int WS_EX_TRANSPARENT = 0x20; // 点不到的透明窗口（各种悬浮层），不算
    const int DWMWA_EXTENDED_FRAME_BOUNDS = 9; // 看得见的边框（GetWindowRect 含 Windows 10/11 看不见的阴影边）
    const int DWMWA_CLOAKED = 14; // 别的桌面上的、挂起的商店应用：「看得见」但其实不在屏幕上

    const double MIN_PART_W = 0.6, MIN_PART_H = 0.5; // 只要占窗口大部分的块：宽、高至少是窗口的这么多
    const int SAME_EDGE = 8; // 四条边都和窗口差不多的块（铺满整个窗口的绘图层）等于整个窗口，不要
    const int MAX_PARTS = 4; // 每个窗口最多列这么多块
    const int MAX_VISIT = 600; // 每个窗口的界面自动化最多看这么多个元素
    const int MAX_DEPTH = 7; // 往里看几层
    const int MAX_WINDOWS = 8; // 只问最上面的这么多个大窗口（下面的多半被挡住了）
    const int DEADLINE_MS = 900; // 到点就输出（截屏本身要 0.5–1 秒，不能让它拖慢框选出来）

    class Win
    {
        public IntPtr Handle;
        public RECT Rect;
        public List<RECT> Parts; // 问完了才有
    }

    static int Main(string[] args)
    {
        // 按每块屏真实像素算（不然缩放 150% 的屏上拿到的是被 Windows 换算过的坐标）
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (Exception) { }
        if (args.Length > 0 && args[0] == "wheel") return WheelLoop();
        if (args.Length > 0 && args[0] == "serve") return Serve();
        Console.Out.Write(Describe(args.Length > 0 && args[0] == "parts" ? ALL_PARTS : NO_PARTS, 0, 0));
        Console.Out.Flush();
        // 界面自动化可能还卡在某个不回话的程序上：不等它
        Environment.Exit(0);
        return 0;
    }

    const int NO_PARTS = 0, ALL_PARTS = 1, PARTS_UNDER = 2;
    const int UNDER_DEADLINE_MS = 400; // 只问鼠标下那个窗口：截图要等它，到点就不等

    /**
     * 一直开着（外壳打开截图快捷键时启动）：省掉每次启动程序、加载界面自动化的时间（约 0.1–0.3 秒）。
     * 一行一个请求：list（只要窗口）、parts（每个窗口的大块）、under x y（只问这个点下面最上面的那个窗口的大块）。
     * 回答和不带参数时一样一行一个，最后一行是「.」
     */
    static int Serve()
    {
        string line;
        while ((line = Console.In.ReadLine()) != null)
        {
            var p = line.Trim().Split(' ');
            int mode = p[0] == "parts" ? ALL_PARTS : p[0] == "under" ? PARTS_UNDER : NO_PARTS;
            int x = 0, y = 0;
            if (mode == PARTS_UNDER && (p.Length < 3 || !int.TryParse(p[1], out x) || !int.TryParse(p[2], out y))) mode = NO_PARTS;
            string text;
            try { text = Describe(mode, x, y); } catch (Exception) { text = ""; }
            Console.Out.Write(text);
            Console.Out.Write(".\n");
            Console.Out.Flush();
        }
        return 0;
    }

    static bool Contains(RECT r, int x, int y) { return x >= r.Left && x < r.Right && y >= r.Top && y < r.Bottom; }

    /** 从最上面到最下面每个窗口一行；mode 不是 NO_PARTS 时窗口前面先列它里面的大块 */
    static string Describe(int mode, int x, int y)
    {
        var wins = TopWindows();
        if (mode != NO_PARTS)
        {
            var worker = new Thread(delegate ()
            {
                int asked = 0;
                foreach (var w in wins)
                {
                    if (asked >= MAX_WINDOWS) break;
                    bool under = Contains(w.Rect, x, y);
                    if (mode == PARTS_UNDER && !under) continue;
                    if (w.Rect.Right - w.Rect.Left < 200 || w.Rect.Bottom - w.Rect.Top < 150)
                    {
                        // 鼠标下最上面的是个小窗口：没有大块可找
                        if (mode == PARTS_UNDER) break;
                        continue;
                    }
                    asked++;
                    var list = new List<RECT>();
                    try { ChildWindows(w, list); } catch (Exception) { }
                    try { Automation(w, list); } catch (Exception) { }
                    list.Sort(delegate (RECT a, RECT b) { return Area(a).CompareTo(Area(b)); });
                    if (list.Count > MAX_PARTS) list.RemoveRange(MAX_PARTS, list.Count - MAX_PARTS);
                    lock (w) w.Parts = list;
                    if (mode == PARTS_UNDER) break;
                }
            });
            worker.IsBackground = true;
            worker.Start();
            worker.Join(mode == PARTS_UNDER ? UNDER_DEADLINE_MS : DEADLINE_MS);
        }
        var output = new StringBuilder();
        foreach (var w in wins)
        {
            List<RECT> list;
            lock (w) list = w.Parts;
            if (list != null) foreach (var r in list) Append(output, w.Handle, r);
            Append(output, w.Handle, w.Rect);
        }
        return output.ToString();
    }

    const uint WM_MOUSEWHEEL = 0x020A;
    const uint CWP_SKIPINVISIBLE = 1, CWP_SKIPDISABLED = 2, CWP_SKIPTRANSPARENT = 4;

    static int WheelLoop()
    {
        var input = Console.In;
        var output = Console.Out;
        string line;
        while ((line = input.ReadLine()) != null)
        {
            var parts = line.Trim().Split(' ');
            int x, y, delta;
            if (parts.Length < 3 || !int.TryParse(parts[0], out x) || !int.TryParse(parts[1], out y) || !int.TryParse(parts[2], out delta))
            {
                output.WriteLine("bad");
                output.Flush();
                continue;
            }
            var skip = new HashSet<long>();
            for (int i = 3; i < parts.Length; i++)
            {
                long h;
                if (long.TryParse(parts[i], out h)) skip.Add(h);
            }
            IntPtr target = IntPtr.Zero;
            try { target = WindowAt(x, y, skip); } catch (Exception) { }
            if (target == IntPtr.Zero)
            {
                output.WriteLine("none");
                output.Flush();
                continue;
            }
            // wParam 高 16 位是滚多少（负数往下），lParam 是屏幕坐标
            long w = ((long)(short)delta) << 16;
            long l = ((long)(ushort)(short)y << 16) | (ushort)(short)x;
            PostMessage(target, WM_MOUSEWHEEL, new IntPtr(w), new IntPtr(l));
            output.WriteLine("ok " + target.ToInt64());
            output.Flush();
        }
        return 0;
    }

    /** 这个点下面最上层的窗口（跳过自己的），再往里找最深的子窗口：真的滚轮也是给它的 */
    static IntPtr WindowAt(int x, int y, HashSet<long> skip)
    {
        IntPtr top = IntPtr.Zero;
        foreach (var w in TopWindows())
        {
            if (skip.Contains(w.Handle.ToInt64())) continue;
            if (x >= w.Rect.Left && x < w.Rect.Right && y >= w.Rect.Top && y < w.Rect.Bottom)
            {
                top = w.Handle;
                break;
            }
        }
        if (top == IntPtr.Zero) return top;
        var h = top;
        for (int depth = 0; depth < 20; depth++)
        {
            var pt = new POINT();
            pt.X = x;
            pt.Y = y;
            if (!ScreenToClient(h, ref pt)) break;
            var child = ChildWindowFromPointEx(h, pt, CWP_SKIPINVISIBLE | CWP_SKIPDISABLED | CWP_SKIPTRANSPARENT);
            if (child == IntPtr.Zero || child == h) break;
            // 浏览器、Electron 铺满整个窗口的绘图层不处理滚轮，给它外面那个
            var name = new StringBuilder(64);
            GetClassName(child, name, 64);
            if (name.ToString().StartsWith("Intermediate D3D Window")) break;
            h = child;
        }
        return h;
    }

    static List<Win> TopWindows()
    {
        var wins = new List<Win>();
        EnumWindows(delegate (IntPtr hwnd, IntPtr lParam)
        {
            if (!IsWindowVisible(hwnd) || IsIconic(hwnd)) return true;
            if ((GetWindowLong(hwnd, GWL_EXSTYLE) & WS_EX_TRANSPARENT) != 0) return true;
            int cloaked;
            if (DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, out cloaked, 4) == 0 && cloaked != 0) return true;
            RECT r;
            if (DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, out r, Marshal.SizeOf(typeof(RECT))) != 0 && !GetWindowRect(hwnd, out r)) return true;
            if (r.Right - r.Left < 8 || r.Bottom - r.Top < 8) return true;
            var w = new Win();
            w.Handle = hwnd;
            w.Rect = r;
            wins.Add(w);
            return true;
        }, IntPtr.Zero);
        return wins;
    }

    static long Area(RECT r) { return (long)(r.Right - r.Left) * (r.Bottom - r.Top); }

    /** 剪到窗口里；太小、铺满整个窗口、和已有的一样的不要 */
    static bool Big(Win w, double width, double height)
    {
        return width >= (w.Rect.Right - w.Rect.Left) * MIN_PART_W && height >= (w.Rect.Bottom - w.Rect.Top) * MIN_PART_H;
    }

    static void AddPart(Win w, List<RECT> list, int left, int top, int right, int bottom)
    {
        var o = w.Rect;
        var c = new RECT();
        c.Left = Math.Max(left, o.Left);
        c.Top = Math.Max(top, o.Top);
        c.Right = Math.Min(right, o.Right);
        c.Bottom = Math.Min(bottom, o.Bottom);
        if (!Big(w, c.Right - c.Left, c.Bottom - c.Top)) return;
        if (Math.Abs(c.Left - o.Left) <= SAME_EDGE && Math.Abs(c.Top - o.Top) <= SAME_EDGE
            && Math.Abs(c.Right - o.Right) <= SAME_EDGE && Math.Abs(c.Bottom - o.Bottom) <= SAME_EDGE) return;
        foreach (var p in list)
            if (Math.Abs(p.Left - c.Left) <= 2 && Math.Abs(p.Top - c.Top) <= 2 && Math.Abs(p.Right - c.Right) <= 2 && Math.Abs(p.Bottom - c.Bottom) <= 2) return;
        list.Add(c);
    }

    static void ChildWindows(Win w, List<RECT> list)
    {
        EnumChildWindows(w.Handle, delegate (IntPtr child, IntPtr lParam)
        {
            if (!IsWindowVisible(child)) return true;
            if ((GetWindowLong(child, GWL_EXSTYLE) & WS_EX_TRANSPARENT) != 0) return true;
            RECT c;
            if (GetWindowRect(child, out c)) AddPart(w, list, c.Left, c.Top, c.Right, c.Bottom);
            return list.Count < 400;
        }, IntPtr.Zero);
    }

    /** 界面自动化：只往大块里面一层层看。网页正文（Document）只要它自己这一块，不往里看（里面成千上万个元素，也会让浏览器变慢） */
    static void Automation(Win w, List<RECT> list)
    {
        var root = AutomationElement.FromHandle(w.Handle);
        var walker = TreeWalker.ControlViewWalker;
        int visited = 0;
        var stack = new Stack<KeyValuePair<AutomationElement, int>>();
        stack.Push(new KeyValuePair<AutomationElement, int>(root, 0));
        while (stack.Count > 0 && visited < MAX_VISIT)
        {
            var top = stack.Pop();
            if (top.Value >= MAX_DEPTH) continue;
            var child = walker.GetFirstChild(top.Key);
            while (child != null && visited < MAX_VISIT)
            {
                visited++;
                var info = child.Current;
                var r = info.BoundingRectangle;
                // 小块不要，也不用往里看（里面只会更小）
                bool big = !r.IsEmpty && Big(w, r.Width, r.Height);
                if (big && !info.IsOffscreen)
                    AddPart(w, list, (int)r.Left, (int)r.Top, (int)Math.Ceiling(r.Right), (int)Math.Ceiling(r.Bottom));
                if (big && info.ControlType != ControlType.Document)
                    stack.Push(new KeyValuePair<AutomationElement, int>(child, top.Value + 1));
                child = walker.GetNextSibling(child);
            }
        }
    }

    static void Append(StringBuilder output, IntPtr handle, RECT r)
    {
        output.Append(handle.ToInt64()).Append(' ').Append(r.Left).Append(' ').Append(r.Top).Append(' ')
            .Append(r.Right).Append(' ').Append(r.Bottom).Append('\n');
    }
}
