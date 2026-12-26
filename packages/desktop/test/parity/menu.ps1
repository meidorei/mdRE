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
        foreach ($item in $container.FindAll([System.Windows.Automation.TreeScope]::Descendants, $menuItem)) {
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
    $found.accDoDefaultAction($child)
    continue
  }
  if (-not $found.Current.IsEnabled) { throw "Menu item disabled: $label" }
  if ($index -eq $testItems.Length - 1) {
    $found.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
  } else {
    $found.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Expand()
  }
}
