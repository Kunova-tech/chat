// 让 Windows 别给 Chat 降速：节能模式（以前叫省电模式）下，Windows 会把没在前台的程序放到「效率模式」（EcoQoS），
// CPU 放慢、定时器攒着一起跑。Chat 关到托盘以后整个都在后台，收消息的连接跟着变慢甚至断掉，消息通知就弹不出来。
// Electron 没有这个接口，外壳把自己所有进程（主进程、网页、网络、GPU）的进程号交给这个小程序，
// 它用 SetProcessInformation(ProcessPowerThrottling) 明确告诉 Windows：这几个进程不要降速、不要放慢定时器。
// Teams、微信这类常驻收消息的程序也这样做。
//
// 用法：power.exe 进程号 进程号 …；每个进程号输出一行「进程号 ok」或「进程号 fail」。只改降速设置，不碰进程别的东西。
// 老版本 Windows（1709 以前）没有这个设置，输出 fail，外壳当没事。只能用 C# 5 的写法（csc 4.x）。
using System;
using System.Runtime.InteropServices;

static class Program
{
    const int ProcessPowerThrottling = 4;
    const uint PROCESS_POWER_THROTTLING_CURRENT_VERSION = 1;
    const uint PROCESS_POWER_THROTTLING_EXECUTION_SPEED = 0x1;
    const uint PROCESS_POWER_THROTTLING_IGNORE_TIMER_RESOLUTION = 0x4;
    const uint PROCESS_SET_INFORMATION = 0x0200;

    [StructLayout(LayoutKind.Sequential)]
    struct PROCESS_POWER_THROTTLING_STATE
    {
        public uint Version;
        public uint ControlMask;
        public uint StateMask;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr OpenProcess(uint access, bool inherit, int pid);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr handle);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetProcessInformation(IntPtr process, int infoClass, ref PROCESS_POWER_THROTTLING_STATE info, int size);

    static int Main(string[] args)
    {
        foreach (var arg in args)
        {
            int pid;
            if (!int.TryParse(arg, out pid) || pid <= 0) continue;
            Console.WriteLine(pid + (Unthrottle(pid) ? " ok" : " fail"));
        }
        return 0;
    }

    static bool Unthrottle(int pid)
    {
        IntPtr handle = OpenProcess(PROCESS_SET_INFORMATION, false, pid);
        if (handle == IntPtr.Zero) return false;
        try
        {
            // ControlMask 里写了、StateMask 里不写 = 明确关掉这两种降速（不写在 ControlMask 里才是交给 Windows 自己决定）
            var state = new PROCESS_POWER_THROTTLING_STATE
            {
                Version = PROCESS_POWER_THROTTLING_CURRENT_VERSION,
                ControlMask = PROCESS_POWER_THROTTLING_EXECUTION_SPEED | PROCESS_POWER_THROTTLING_IGNORE_TIMER_RESOLUTION,
                StateMask = 0,
            };
            return SetProcessInformation(handle, ProcessPowerThrottling, ref state, Marshal.SizeOf(typeof(PROCESS_POWER_THROTTLING_STATE)));
        }
        catch (EntryPointNotFoundException)
        {
            return false;
        }
        finally
        {
            CloseHandle(handle);
        }
    }
}
