# Scope UI Automation to a single test-owned process. No global input.
param(
  [Parameter(Mandatory=$true)][int]$ProcessId,
  [Parameter(Mandatory=$true)][string]$ItemPath,
  [switch]$NativeBar
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
# A Win32 popup can have a UI Automation root but no MenuItem children.
# In that case query its own MSAA client, never the desktop or another PID.
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class MdrePopup {
    delegate bool Enumerate(IntPtr hwnd, IntPtr arg);
    [DllImport("user32.dll")] static extern bool EnumWindows(Enumerate fn, IntPtr data);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder value, int len);
    public static int[] Popups(int pid) {
        var output = new System.Collections.Generic.List<int>();
        EnumWindows((hwnd, arg) => {
            uint owner;
            GetWindowThreadProcessId(hwnd, out owner);
            if (owner == pid && IsWindowVisible(hwnd)) {
                var value = new StringBuilder(64);
                GetClassName(hwnd, value, value.Capacity);
                if (value.ToString() == "#32768") output.Add(hwnd.ToInt32());
            }
            return true;
        }, IntPtr.Zero);
        return output.ToArray();
    }
    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    // Win32's accessibility default action can synthesize system input.
    // For the native bar, read UIA/MSAA names but navigate only this HWND.
    const uint ByPosition = 0x400, Separator = 0x800, Highlight = 0x80;
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern IntPtr GetMenu(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr GetSubMenu(IntPtr menu, int index);
    [DllImport("user32.dll")] static extern uint GetMenuState(IntPtr menu, uint index, uint flags);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern int GetMenuString(IntPtr menu, uint index, StringBuilder name, int capacity, uint flags);
    [DllImport("user32.dll", SetLastError=true)]
    static extern bool PostMessageW(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam);

    static void CheckLabel(IntPtr menu, int index, string expected) {
        var label = new StringBuilder(512);
        if (menu == IntPtr.Zero || index < 0 ||
            GetMenuString(menu, (uint)index, label, label.Capacity, ByPosition) == 0 ||
            label.ToString().Split((char)9)[0].Replace("&", "") != expected)
            throw new Exception("Native menu label mismatch: " + expected);
    }

    static void Post(int pid, IntPtr hwnd, int key, bool enterMenu = false) {
        uint owner;
        if (GetWindowThreadProcessId(hwnd, out owner) == 0 || owner != pid ||
            GetForegroundWindow() != hwnd || !IsWindowVisible(hwnd))
            throw new Exception("Test menu must be in the foreground");
        // WM_SYSCOMMAND / SC_KEYMENU enters the menu loop. Other keys use WM_KEYDOWN.
        if (!PostMessageW(hwnd, enterMenu ? 0x0112u : 0x0100u, (IntPtr)key, (IntPtr)(enterMenu ? 0 : 1)))
            throw new System.ComponentModel.Win32Exception();
    }

    public static void Open(int pid, int handle, int index, string name) {
        var hwnd = new IntPtr(handle);
        var menu = GetMenu(hwnd);
        CheckLabel(menu, index, name);
        if (GetSubMenu(menu, index) == IntPtr.Zero) throw new Exception("Missing submenu: " + name);
        Post(pid, hwnd, 0xF100, true);
        System.Threading.Thread.Sleep(60);
        for (int i = 0; i < index; i++) Post(pid, hwnd, 0x27); // Right
        Post(pid, hwnd, 0x28); // Down
    }

    public static void Select(int pid, int handle, int index, int child, string name) {
        var hwnd = new IntPtr(handle);
        var menu = GetSubMenu(GetMenu(hwnd), index);
        CheckLabel(menu, child - 1, name);
        Post(pid, hwnd, 0x24); // Home
        for (int i = 0; i < child - 1; i++) {
            if ((GetMenuState(menu, (uint)i, ByPosition) & Separator) == 0) Post(pid, hwnd, 0x28);
        }
        for (int attempt = 0; attempt < 40; attempt++) {
            uint state = GetMenuState(menu, (uint)(child - 1), ByPosition);
            if ((state & 3) != 0) throw new Exception("Disabled or missing menu item: " + name);
            if ((state & Highlight) != 0) {
                CheckLabel(menu, child - 1, name);
                Post(pid, hwnd, 0x0D); // Enter
                return;
            }
            System.Threading.Thread.Sleep(25);
        }
        throw new Exception("Menu item did not receive keyboard focus: " + name);
    }

    [DllImport("oleacc.dll")]
    static extern int AccessibleObjectFromWindow(IntPtr hwnd, int id, ref Guid type,
        [MarshalAs(UnmanagedType.Interface)] out object client);

    public static object Read(int pid, int handle) {
        var hwnd = new IntPtr(handle);
        uint owner;
        if (GetWindowThreadProcessId(hwnd, out owner) == 0 || owner != pid)
            throw new Exception("Unexpected popup owner");
        var type = new Guid("618736E0-3C3D-11CF-810C-00AA00389B71");
        object client;
        Marshal.ThrowExceptionForHR(AccessibleObjectFromWindow(hwnd, -4, ref type, out client));
        return client;
    }
}
"@
$root = [System.Windows.Automation.AutomationElement]::RootElement
$pidMatch = [System.Windows.Automation.PropertyCondition]::new(
  [System.Windows.Automation.AutomationElement]::ProcessIdProperty, $ProcessId)
$menuItem = [System.Windows.Automation.PropertyCondition]::new(
  [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
  [System.Windows.Automation.ControlType]::MenuItem)
$testItems = $ItemPath.Split('|')
$nativePair = $NativeBar -and $testItems.Length -eq 2
for ($index = 0; $index -lt $testItems.Length; $index++) {
  $label = $testItems[$index]
  $found = $null
  $child = 0
  $deadline = [DateTime]::UtcNow.AddSeconds(5)
  while (-not $found -and [DateTime]::UtcNow -lt $deadline) {
    $inspected = @()
    # Nested #32768 windows can be omitted from the UI Automation tree.
    # EnumWindows returns every open level, in front-to-back order.
    foreach ($handle in [MdrePopup]::Popups($ProcessId)) {
      $popup = [MdrePopup]::Read($ProcessId, $handle)
      for ($i = 1; $i -le $popup.accChildCount; $i++) {
        if ($popup.accRole($i) -ne 12) { continue } # ROLE_SYSTEM_MENUITEM
        $name = ([string]$popup.accName($i) -split "`t")[0]
        $inspected += $name
        if ($name -eq $label) {
          $found = $popup
          $child = $i
          break
        }
      }
      if ($found) { break }
    }
    if (-not $found -and $NativeBar -and $index -eq 0) {
      $bar = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::AutomationIdProperty, 'MenuBar')
      $windows = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $pidMatch)
      foreach ($window in $windows) {
        $container = $window.FindFirst([System.Windows.Automation.TreeScope]::Children, $bar)
        if (-not $container) { continue }
        $itemIndex = -1
        foreach ($item in $container.FindAll([System.Windows.Automation.TreeScope]::Descendants, $menuItem)) {
          $itemIndex++
          $inspected += $item.Current.Name
          if ($item.Current.ProcessId -eq $ProcessId -and $item.Current.Name -eq $label) {
            $found = $item
            break
          }
        }
        if ($found) { break }
      }
    }
    if (-not $found) { Start-Sleep -Milliseconds 75 }
  }
  if (-not $found) { throw "Menu item missing $label among $($inspected -join ', ')" }
  if ($child) {
    $state = $found.accState($child)
    if ($state -band 1) { throw "Menu item disabled: $label" }
    if (($index -lt $testItems.Length - 1) -ne [bool]($state -band 0x40000000)) {
      throw "Unexpected submenu state: $label"
    }
    if ($nativePair) {
      if ($index -ne 1) { throw 'Unexpected popup before opening native menu' }
      [MdrePopup]::Select($ProcessId, $menuWindow, $itemIndex, $child, $label)
    } else {
      $found.accDoDefaultAction($child)
    }
    continue
  }
  if (-not $found.Current.IsEnabled) { throw "Menu item disabled: $label" }
  if ($index -eq $testItems.Length - 1) {
    $found.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
  } elseif ($nativePair) {
    $menuWindow = $window.Current.NativeWindowHandle
    [MdrePopup]::Open($ProcessId, $menuWindow, $itemIndex, $label)
  } else {
    $found.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Expand()
  }
}
