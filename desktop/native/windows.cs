// 截图时「鼠标停在窗口上自动框住窗口」要知道屏幕上每个窗口的位置：Electron 没有这个接口，
// 用 Windows 自带的 C# 编译器（csc.exe，.NET Framework 4 里就有）编成一个小程序，外壳截图时跑它读输出。
// 输出：从最上面到最下面，每行一个看得见的窗口「句柄 左 上 右 下」，屏幕真实像素。只读位置，不碰窗口，不读标题和内容。
//
// 只认整个窗口（和微信一样），不认窗口里面的按钮、面板。
//
// 带参数 wheel 时一直开着，从输入一行行读「x y 滚多少 要跳过的句柄…」（屏幕真实像素），给那个点下面的窗口发一下滚轮（长截图自动往下滚）。
// 用 PostMessage 发 WM_MOUSEWHEEL，不动真的鼠标，不影响用户正在做的事；有的程序不认这种滚轮，外壳看画面没动就提示用户自己滚。
// 只能用 C# 5 的写法（csc 4.x）。
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

static class Program
{
    [StructLayout(LayoutKind.Sequential)]
    struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    struct POINT { public int X, Y; }

    delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);

    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr lParam);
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

    class Win
    {
        public IntPtr Handle;
        public RECT Rect;
    }

    static int Main(string[] args)
    {
        // 按每块屏真实像素算（不然缩放 150% 的屏上拿到的是被 Windows 换算过的坐标）
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (Exception) { }
        if (args.Length > 0 && args[0] == "wheel") return WheelLoop();
        var output = new StringBuilder();
        foreach (var w in TopWindows()) Append(output, w.Handle, w.Rect);
        Console.Out.Write(output.ToString());
        return 0;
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

    static void Append(StringBuilder output, IntPtr handle, RECT r)
    {
        output.Append(handle.ToInt64()).Append(' ').Append(r.Left).Append(' ').Append(r.Top).Append(' ')
            .Append(r.Right).Append(' ').Append(r.Bottom).Append('\n');
    }
}
