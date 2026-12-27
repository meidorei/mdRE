# Read or change the real outer rectangle of the disposable, single-window
# editor, or inspect the test process's menus without changing focus.
# No global input. Coordinates passed between tests are logical pixels.
param(
  [Parameter(Mandatory=$true)][int]$ProcessId,
  [int]$X, [int]$Y, [int]$Width, [int]$Height,
  [switch]$MenuBars,
  [switch]$EditorHandle,
  [switch]$SystemMenuRestore,
  [Int64]$RestoreMinimized
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class MdreFrame {
    [StructLayout(LayoutKind.Sequential)]
    public struct Rect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out Rect frame);
    [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hwnd, out Rect client);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint id);
    [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hwnd, int command);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    public static extern bool PostMessageW(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] public static extern IntPtr MonitorFromRect(ref Rect rect, uint flags);
    delegate bool Visit(IntPtr window, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visit visit, IntPtr arg);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr GetMenu(IntPtr hwnd);
    [DllImport("user32.dll")] static extern int GetMenuItemCount(IntPtr menu);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]
    static extern int GetMenuString(IntPtr menu, uint item, System.Text.StringBuilder label, int max, uint flags);
    public static string[] MenuBars(int pid) {
        var menus = new System.Collections.Generic.List<string>();
        EnumWindows((hwnd, arg) => {
            uint owner;
            GetWindowThreadProcessId(hwnd, out owner);
            if (owner != pid || !IsWindowVisible(hwnd)) return true;
            var menu = GetMenu(hwnd);
            if (menu == IntPtr.Zero) return true;
            var items = new System.Collections.Generic.List<string>();
            for (uint i=0; i<GetMenuItemCount(menu); ++i) {
                var label = new System.Text.StringBuilder(512);
                GetMenuString(menu, i, label, label.Capacity, 0x400); // MF_BYPOSITION
                items.Add(label.ToString());
            }
            menus.Add(string.Join("|", items));
            return true;
        }, IntPtr.Zero);
        return menus.ToArray();
    }
    [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr monitor, uint kind, out uint x, out uint y);
}
"@
$process = Get-Process -Id $ProcessId
# Tauri can have a second top-level window. MainWindowHandle can change
# when minimized, so revalidate the original HWND and PID before restoring.
$hwnd = if ($PSBoundParameters.ContainsKey('RestoreMinimized')) {
  [IntPtr]::new($RestoreMinimized)
} else { $process.MainWindowHandle }
$owner = 0
[void][MdreFrame]::GetWindowThreadProcessId($hwnd, [ref]$owner)
$line = (Get-CimInstance Win32_Process -Filter "ProcessId=$ProcessId").CommandLine
if ($process.ProcessName -notin 'mdre', 'electron' -or $owner -ne $ProcessId -or
    !$line.Contains('--user-data-dir') -or !$line.Contains($env:TEMP)) {
  throw 'No editor for the disposable test process'
}
if ($EditorHandle) {
  Write-Output $hwnd.ToInt64()
  return
}
if ($PSBoundParameters.ContainsKey('RestoreMinimized')) {
  if (![MdreFrame]::IsIconic($hwnd)) { throw 'Expected the test editor to be minimized' }
  if ($SystemMenuRestore) {
    if (![MdreFrame]::PostMessageW($hwnd, 0x0112, [IntPtr]::new(0xF120), [IntPtr]::Zero)) {
      throw 'Cannot restore the test editor via its system menu'
    }
  } elseif (![MdreFrame]::ShowWindowAsync($hwnd, 9)) {
    throw 'Cannot restore the test editor'
  }
  return
}
if ($MenuBars) {
  ConvertTo-Json -Compress -InputObject @([MdreFrame]::MenuBars($ProcessId))
  return
}
$previous = [MdreFrame]::SetThreadDpiAwarenessContext([IntPtr]::new(-4))
try {
  $scale = [MdreFrame]::GetDpiForWindow($hwnd) / 96.0
  if ($scale -le 0) { throw 'Missing DPI' }
  if ($PSBoundParameters.ContainsKey('Width')) {
    if ($Width -lt 550 -or $Height -lt 350) { throw 'Unexpected test dimensions' }
    if (-not [MdreFrame]::SetWindowPos($hwnd, [IntPtr]::Zero, [Math]::Round($X*$scale), [Math]::Round($Y*$scale),
       [Math]::Round($Width*$scale), [Math]::Round($Height*$scale), 0x14)) { throw 'Unable to size test window' }
  }
  $frame = [MdreFrame+Rect]::new()
  if (-not [MdreFrame]::GetWindowRect($hwnd, [ref]$frame)) { throw 'Unable to read test window' }
  $client = [MdreFrame+Rect]::new()
  if (-not [MdreFrame]::GetClientRect($hwnd, [ref]$client)) { throw 'Unable to read client rectangle' }
  $displays = foreach ($screen in [System.Windows.Forms.Screen]::AllScreens) {
    $area = $screen.WorkingArea
    $rect = [MdreFrame+Rect]::new()
    $rect.Left = $area.Left
    $rect.Right = $area.Right
    $rect.Top = $area.Top
    $rect.Bottom = $area.Bottom
    $monitor = [MdreFrame]::MonitorFromRect([ref]$rect, 2)
    $dpiX = $dpiY = 0
    if ([MdreFrame]::GetDpiForMonitor($monitor, 0, [ref]$dpiX, [ref]$dpiY)) { throw 'Unable to read display scale' }
    $ratio = $dpiX / 96.0
    @{ id=$screen.DeviceName; workArea=@{
      x=[Math]::Round($area.X/$ratio); y=[Math]::Round($area.Y/$ratio)
      width=[Math]::Round($area.Width/$ratio); height=[Math]::Round($area.Height/$ratio)
    } }
  }
  @{
    displays=@($displays)
    pixels=@{
      x=$frame.Left; y=$frame.Top
      width=$frame.Right-$frame.Left; height=$frame.Bottom-$frame.Top
    }
    client=@{ width=$client.Right/$scale; height=$client.Bottom/$scale }
    outer=@{ width=($frame.Right-$frame.Left)/$scale; height=($frame.Bottom-$frame.Top)/$scale }
    primary=[System.Windows.Forms.Screen]::PrimaryScreen.DeviceName
    maximized=[MdreFrame]::IsZoomed($hwnd)
    bounds=@{
      x=[Math]::Round($frame.Left/$scale); y=[Math]::Round($frame.Top/$scale)
      width=[Math]::Round(($frame.Right-$frame.Left)/$scale); height=[Math]::Round(($frame.Bottom-$frame.Top)/$scale)
    }
  } | ConvertTo-Json -Depth 4 -Compress
} finally {
  [void][MdreFrame]::SetThreadDpiAwarenessContext($previous)
}
