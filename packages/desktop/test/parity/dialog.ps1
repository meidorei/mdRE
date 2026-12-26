# Drive only the file picker opened by the test's child process. Do not send
# global keystrokes, use the clipboard or accept a replacement prompt.
param(
  [Parameter(Mandatory=$true)][int]$ProcessId,
  [Parameter(Mandatory=$true)][string]$Fixture,
  [Parameter(Mandatory=$true)][string]$FileName,
  [switch]$Cancel
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
if ([System.IO.Path]::GetFileName($FileName) -ne $FileName) { throw 'Expected a base name' }
$folder = (Resolve-Path -LiteralPath $Fixture).ProviderPath
if (-not (Test-Path -LiteralPath (Join-Path $folder '.mdre-test'))) { throw 'Not a test fixture' }
$target = Join-Path $folder $FileName
if (Test-Path -LiteralPath $target) { throw 'Refusing to replace any existing file' }
$root = [System.Windows.Automation.AutomationElement]::RootElement
$pidMatch = [System.Windows.Automation.PropertyCondition]::new(
  [System.Windows.Automation.AutomationElement]::ProcessIdProperty, $ProcessId)
function Find-MdreDialogControl($dialog, $identifier) {
  $condition = [System.Windows.Automation.PropertyCondition]::new(
    [System.Windows.Automation.AutomationElement]::AutomationIdProperty, $identifier)
  return $dialog.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
}

# An untitled document starts in Documents. Enter the fixture in the
# address bar, never a filename in the remembered directory. F4 goes only
# to the breadcrumb control belonging to the test; it does not send global
# keyboard input. Do not invoke the dialog's default button to navigate.
function Enter-MdreFixture($address) {
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class MdreAddress {
    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll", EntryPoint="PostMessageW")]
    static extern bool PostMessage(IntPtr window, uint message, UIntPtr wParam, IntPtr lParam);

    public static void Edit(int pid, int handle) {
        IntPtr window = new IntPtr(handle);
        uint owner;
        if(GetWindowThreadProcessId(window, out owner)==0 || owner!=(uint)pid)
            throw new Exception("Unrecognized dialog owner");
        if(!PostMessage(window,0x100,(UIntPtr)0x73,(IntPtr)1) ||
           !PostMessage(window,0x101,(UIntPtr)0x73,(IntPtr)unchecked((int)0xc0000001)))
            throw new Exception("Dialog did not accept the keystroke");
    }
}
"@
  $element = [System.Windows.Automation.AutomationElement]
  $scope = [System.Windows.Automation.TreeScope]::Descendants
  $class = $element::ClassNameProperty
  $parent = [System.Windows.Automation.TreeWalker]::RawViewWalker
  $bar = $parent.GetParent($address)
  while ($bar -and $bar.Current.ProcessId -eq $ProcessId -and $bar.Current.ClassName -eq 'Breadcrumb Parent') {
    $bar = $parent.GetParent($bar)
  }
  if ($bar.Current.ClassName -ne 'msctls_progress32' -or $bar.Current.ProcessId -ne $ProcessId) {
    throw 'Unrecognized address bar'
  }
  [MdreAddress]::Edit($ProcessId, $address.Current.NativeWindowHandle)
  $end = [DateTime]::UtcNow.AddSeconds(3)
  do {
    Start-Sleep -Milliseconds 60
    $box = $bar.FindFirst($scope, [System.Windows.Automation.PropertyCondition]::new($class, 'ComboBox'))
    if ($box) {
      $edit = $box.FindFirst($scope, [System.Windows.Automation.PropertyCondition]::new($class, 'Edit'))
      if ($edit) { break }
    }
  } while ([DateTime]::UtcNow -lt $end)
  if ($edit.Current.ProcessId -ne $ProcessId -or $edit.Current.AutomationId -ne '41477') {
    throw 'Missing address edit control'
  }
  $list = $box.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
  if ($list.Current.ExpandCollapseState -eq [System.Windows.Automation.ExpandCollapseState]::Expanded) {
    $list.Collapse()
  }
  $value = $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
  $value.SetValue($folder)
  do {
    Start-Sleep -Milliseconds 60
    $go = Find-MdreDialogControl $bar 'Item 100'
    if ($go -and $go.Current.Name.Contains($folder)) { break }
  } while ([DateTime]::UtcNow -lt $end)
  if ($go.Current.ProcessId -ne $ProcessId -or !$go.Current.Name.Contains($folder) -or $value.Current.Value -ne $folder) {
    throw 'Address bar did not accept the fixture'
  }
  $go.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
}
$navigationAttempts = 0
$navigateAfter = [DateTime]::MinValue
$waitingFor = 'owned file picker'
$deadline = [DateTime]::UtcNow.AddSeconds(16)
while ([DateTime]::UtcNow -lt $deadline) {
  $appWindows = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $pidMatch)
  $dialogClass = [System.Windows.Automation.PropertyCondition]::new(
    [System.Windows.Automation.AutomationElement]::ClassNameProperty, '#32770')
  foreach ($appWindow in $appWindows) {
    $dialog = $appWindow.FindFirst([System.Windows.Automation.TreeScope]::Subtree, $dialogClass)
    if (-not $dialog -or $dialog.Current.ProcessId -ne $ProcessId) { continue }
    $waitingFor = 'file name control'
    # The address toolbar and the file name edit both expose ID 1001.
    # During initialization the non-editable toolbar can appear first.
    $fileInput = [System.Windows.Automation.PropertyCondition]::new(
      [System.Windows.Automation.AutomationElement]::AutomationIdProperty, '1001')
    $name = $null
    foreach ($control in $dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants, $fileInput)) {
      if ($control.Current.ProcessId -eq $ProcessId -and
          $control.Current.ClassName -eq 'Edit' -and $control.Current.IsEnabled) {
        $name = $control
        break
      }
    }
    if (-not $name) { continue }
    $set = $name.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
    if ($Cancel) {
      $button = Find-MdreDialogControl $dialog '2'
    } else {
      # The picker can discard a directory component when it is still
      # navigating. Never confirm a save outside the disposable fixture.
      $toolbar = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::ClassNameProperty, 'ToolbarWindow32')
      $addresses = $dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants, $toolbar)
      $waitingFor = 'address bar'
      $matched = $false
      $crumbs = $null
      foreach ($address in $addresses) {
        if ($address.Current.AutomationId -ne '1001' -or $address.Current.ProcessId -ne $ProcessId) { continue }
        $crumbs = $address
        if ($address.Current.Name.EndsWith(" $folder", [StringComparison]::OrdinalIgnoreCase)) {
          $matched = $true
          break
        }
      }
      if (-not $matched) {
        if ($crumbs) {
          $waitingFor = 'confirmed fixture path'
          # A late initial navigation can undo an earlier Go. Repeat only the
          # navigation, never Save. Re-read the active toolbar on the next pass.
          if ($navigationAttempts -lt 2 -and [DateTime]::UtcNow -ge $navigateAfter) {
            $navigationAttempts++
            Enter-MdreFixture $crumbs
            $navigateAfter = [DateTime]::UtcNow.AddSeconds(4)
          }
        }
        continue
      }
      $set.SetValue($target)
      if ($set.Current.Value -ne $target) { throw 'File picker did not accept the test path' }
      if (-not $crumbs.Current.Name.EndsWith(" $folder", [StringComparison]::OrdinalIgnoreCase) -or
          (Test-Path -LiteralPath $target)) { throw 'Refusing to overwrite or save outside the test folder' }
      $button = Find-MdreDialogControl $dialog '1'
    }
    if ($button.Current.ProcessId -ne $ProcessId) { throw 'Wrong process' }
    $button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
    exit 0
  }
  Start-Sleep -Milliseconds 70
}
throw "Timed out waiting for $waitingFor in the test process ($navigationAttempts navigation attempts)"
