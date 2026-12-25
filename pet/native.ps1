#requires -Version 5.1
# Win32 bridge for the desktop whale. ASCII only: Windows PowerShell 5.1.
# Callers load PresentationFramework before dot-sourcing this file.
if (-not ('WhaleWin32' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class WhaleWin32 {
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint msg, UIntPtr wParam, IntPtr lParam, uint flags, uint timeout, out UIntPtr result);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string title);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hwnd, int cmd);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
    // Read the complete POINT. Passing [ref]$point.X directly from PowerShell
    // 5.1 does not marshal the struct back: it silently yields (0, 0), which
    // made the whale jump by the cursor's absolute position on its first drag.
    [DllImport("user32.dll", EntryPoint = "GetCursorPos")] public static extern bool ReadCursor(out POINT point);
    public static void Enable() { try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch {} }
    public static void RestoreDsh() {
        try {
            foreach (var title in new[] { "DeepSeek Harness", "DeepSeek Harness - \u4f1a\u8bdd\u770b\u677f", "DeepSeek Harness - Session Board" }) {
                IntPtr h = FindWindow(null, title);
                if (h == IntPtr.Zero) continue;
                if (IsIconic(h)) ShowWindow(h, 9);
                ShowWindow(h, 5); SetForegroundWindow(h);
            }
        } catch {}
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
