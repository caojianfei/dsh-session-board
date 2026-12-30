#requires -Version 5.1
# Win32 bridge for the desktop whale. ASCII only: Windows PowerShell 5.1.
# Callers load PresentationFramework before dot-sourcing this file.
if (-not ('WhaleWin32' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
public static class WhaleWin32 {
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint msg, UIntPtr wParam, IntPtr lParam, uint flags, uint timeout, out UIntPtr result);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint processId);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
    // Read the complete POINT. Passing [ref]$point.X directly from PowerShell
    // 5.1 does not marshal the struct back: it silently yields (0, 0), which
    // made the whale jump by the cursor's absolute position on its first drag.
    [DllImport("user32.dll", EntryPoint = "GetCursorPos")] public static extern bool ReadCursor(out POINT point);
    public static void Enable() { try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch {} }

    private static long lastWakeUtcTicks = 0;
    private static readonly object wakeLock = new object();

    private static string ResolveDshExe(int preferredPid) {
        try {
            if (preferredPid > 0) {
                using (var p = Process.GetProcessById(preferredPid)) {
                    string path = p.MainModule != null ? p.MainModule.FileName : null;
                    if (!string.IsNullOrEmpty(path) && File.Exists(path)) return path;
                }
            }
        } catch { }
        try {
            foreach (var p in Process.GetProcessesByName("DeepSeek Harness")) {
                try {
                    if (p.MainModule != null && File.Exists(p.MainModule.FileName)) return p.MainModule.FileName;
                } catch { }
            }
        } catch { }
        return null;
    }

    // Trigger DSH Desktop's OWN native focusPrimaryWindow() (restore + show + focus).
    // We never call ShowWindow / SetForegroundWindow / BringWindowToTop on DSH
    // windows from this child process: external ShowWindow on a hidden Electron
    // window desyncs Chromium's compositor, and external SetForegroundWindow
    // fights Windows foreground-lock policy. Launching DSH again hands off to
    // the running instance via Electron's
    // single-instance lock; the second instance calls app.quit() immediately.
    // `minIntervalMs` coalesces rapid row clicks into a single wake-up.
    public static bool IsMainWindowForeground(int preferredPid) {
        try {
            if (preferredPid <= 0) return false;
            IntPtr fg = GetForegroundWindow();
            if (fg == IntPtr.Zero || IsIconic(fg)) return false;
            uint pid = 0;
            GetWindowThreadProcessId(fg, out pid);
            return (int)pid == preferredPid;
        } catch { return false; }
    }

    public static string RequestMainWindowWake(int preferredPid, int minIntervalMs) {
        if (IsMainWindowForeground(preferredPid)) return "already-foreground";
        lock (wakeLock) {
            long now = DateTime.UtcNow.Ticks;
            if (now - lastWakeUtcTicks < (long)Math.Max(0, minIntervalMs) * TimeSpan.TicksPerMillisecond) {
                return "debounced";
            }
            lastWakeUtcTicks = now;
        }
        if (IsMainWindowForeground(preferredPid)) return "already-foreground";
        string exe = ResolveDshExe(preferredPid);
        if (string.IsNullOrEmpty(exe)) return "no-exe";
        try {
            var psi = new ProcessStartInfo(exe);
            psi.WorkingDirectory = Path.GetDirectoryName(exe);
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            var proc = Process.Start(psi);
            return "exe-started:" + (proc != null ? proc.Id : -1);
        } catch (Exception ex) {
            return "error:" + ex.GetType().Name;
        }
    }
}
'@
}

function Get-PetCursor {
    # Returns physical screen pixels, or $null if Windows cannot read the cursor.
    # Never hold a reference into the struct or into PowerShell state here.
    $point = New-Object WhaleWin32+POINT
    if (-not [WhaleWin32]::ReadCursor([ref]$point)) { return $null }
    return @{ x = [int]$point.X; y = [int]$point.Y }
}
