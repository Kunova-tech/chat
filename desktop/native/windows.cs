// 截图时「鼠标停在窗口上自动框住窗口」要知道屏幕上每个窗口的位置：Electron 没有这个接口，
// 用 Windows 自带的 C# 编译器（csc.exe，.NET Framework 4 里就有）编成一个小程序，外壳截图时跑一次读它的输出。
// 输出：从最上面到最下面，每行一个看得见的窗口「句柄 左 上 右 下」，屏幕真实像素。只读位置，不碰窗口，不读标题和内容。
// 只能用 C# 5 的写法（csc 4.x）。
using System;
using System.Runtime.InteropServices;
using System.Text;

static class Program
{
    [StructLayout(LayoutKind.Sequential)]
    struct RECT { public int Left, Top, Right, Bottom; }

    delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);

    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hwnd, int index);
    [DllImport("user32.dll")] static extern IntPtr SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out RECT value, int size);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out int value, int size);

    const int GWL_EXSTYLE = -20;
    const int WS_EX_TRANSPARENT = 0x20; // 点不到的透明窗口（各种悬浮层），不算
    const int DWMWA_EXTENDED_FRAME_BOUNDS = 9; // 看得见的边框（GetWindowRect 含 Windows 10/11 看不见的阴影边）
    const int DWMWA_CLOAKED = 14; // 别的桌面上的、挂起的商店应用：「看得见」但其实不在屏幕上

    static int Main()
    {
        // 按每块屏真实像素算（不然缩放 150% 的屏上拿到的是被 Windows 换算过的坐标）
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (Exception) { }
        var output = new StringBuilder();
        EnumWindows(delegate (IntPtr hwnd, IntPtr lParam)
        {
            if (!IsWindowVisible(hwnd) || IsIconic(hwnd)) return true;
            if ((GetWindowLong(hwnd, GWL_EXSTYLE) & WS_EX_TRANSPARENT) != 0) return true;
            int cloaked;
            if (DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, out cloaked, 4) == 0 && cloaked != 0) return true;
            RECT r;
            if (DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, out r, Marshal.SizeOf(typeof(RECT))) != 0 && !GetWindowRect(hwnd, out r)) return true;
            if (r.Right - r.Left < 8 || r.Bottom - r.Top < 8) return true;
            output.Append(hwnd.ToInt64()).Append(' ').Append(r.Left).Append(' ').Append(r.Top).Append(' ')
                .Append(r.Right).Append(' ').Append(r.Bottom).Append('\n');
            return true;
        }, IntPtr.Zero);
        Console.Out.Write(output.ToString());
        return 0;
    }
}
