# Drive only the file picker opened by the test's child process. Do not send
# global keystrokes, use the clipboard or accept a replacement prompt.
param(
  [Parameter(Mandatory=$true)][int]$ProcessId,
  [Parameter(Mandatory=$true)][string]$Fixture,
  [Parameter(Mandatory=$true)][string]$FileName,
  [switch]$Cancel,
  [switch]$Open
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
if ([System.IO.Path]::GetFileName($FileName) -ne $FileName) { throw 'Expected a base name' }
$folder = (Resolve-Path -LiteralPath $Fixture).ProviderPath
if (-not (Test-Path -LiteralPath (Join-Path $folder '.mdre-test'))) { throw 'Not a test fixture' }
$target = Join-Path $folder $FileName
function Test-MdreImportSource {
  if ($FileName -ne '转换.docx') { return $false }
  $item = Get-Item -LiteralPath $target -ErrorAction SilentlyContinue
  return ($item -and -not $item.PSIsContainer -and
    -not ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint))
}
if ($Open) {
  if ($Cancel -or -not (Test-MdreImportSource)) { throw 'Expected the Word test fixture' }
} elseif (Test-Path -LiteralPath $target) {
  throw 'Refusing to replace any existing file'
}
$root = [System.Windows.Automation.AutomationElement]::RootElement
$pidMatch = [System.Windows.Automation.PropertyCondition]::new(
  [System.Windows.Automation.AutomationElement]::ProcessIdProperty, $ProcessId)
function Find-MdreDialogControl($dialog, $identifier) {
  $condition = [System.Windows.Automation.PropertyCondition]::new(
    [System.Windows.Automation.AutomationElement]::AutomationIdProperty, $identifier)
  return $dialog.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
}
function Find-MdreDialogButton($dialog, $identifier) {
  # Once the shell has populated the directory, file list items also have
  # numeric identifiers such as 1 and 2. Never invoke a file in that list.
  $condition = [System.Windows.Automation.PropertyCondition]::new(
    [System.Windows.Automation.AutomationElement]::AutomationIdProperty, $identifier)
  foreach ($candidate in $dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)) {
    $control = $candidate.Current
    if ($control.ProcessId -eq $ProcessId -and $control.ClassName -eq 'Button' -and
        $control.ControlType -eq [System.Windows.Automation.ControlType]::Button) {
      return $candidate
    }
  }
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
  $edit = $null
  $list = $null
  $value = $null
  do {
    Start-Sleep -Milliseconds 60
    $box = $bar.FindFirst($scope, [System.Windows.Automation.PropertyCondition]::new($class, 'ComboBox'))
    if ($box) {
      $edit = $box.FindFirst($scope, [System.Windows.Automation.PropertyCondition]::new($class, 'Edit'))
      if ($edit -and $edit.Current.IsEnabled -and
          $box.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$list) -and
          $edit.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$value)) { break }
    }
  } while ([DateTime]::UtcNow -lt $end)
  if (!$edit -or !$list -or !$value) { return 'Address bar was not ready for the fixture path' }
  if ($edit.Current.ProcessId -ne $ProcessId -or $edit.Current.AutomationId -ne '41477') {
    throw 'Unexpected address edit control'
  }
  if ($list.Current.ExpandCollapseState -eq [System.Windows.Automation.ExpandCollapseState]::Expanded) {
    $list.Collapse()
  }
  $value.SetValue($folder)
  do {
    Start-Sleep -Milliseconds 60
    $go = Find-MdreDialogControl $bar 'Item 100'
    if ($go -and $go.Current.IsEnabled -and $go.Current.Name.Contains($folder)) { break }
  } while ([DateTime]::UtcNow -lt $end)
  if ($go.Current.ProcessId -ne $ProcessId -or !$go.Current.Name.Contains($folder) -or $value.Current.Value -ne $folder) {
    throw 'Address bar did not accept the fixture'
  }
  if (-not $go.Current.IsEnabled) { throw 'Address navigation remained disabled' }
  try {
    $go.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
  } catch {
    # Go can disappear during the initial shell navigation. Re-read the
    # breadcrumb in the outer loop before retrying. Never retry Open or Save.
    return "Test directory navigation failed: $($_.Exception.Message)"
  }
}
$navigationAttempts = 0
$navigateAfter = $null
$navigationError = ''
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
    # Save exposes 1001 (also used by the address toolbar), Open exposes
    # 1148 (also used by the combo box). Only set the enabled edit control.
    $fileNameId = if ($Open) { '1148' } else { '1001' }
    $fileInput = [System.Windows.Automation.PropertyCondition]::new(
      [System.Windows.Automation.AutomationElement]::AutomationIdProperty, $fileNameId)
    $name = $null
    foreach ($control in $dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants, $fileInput)) {
      if ($control.Current.ProcessId -eq $ProcessId -and
          $control.Current.ClassName -eq 'Edit' -and $control.Current.IsEnabled) {
        $name = $control
        break
      }
    }
    if (-not $name) { continue }
    # UI Automation can expose the Edit window before the shell has
    # attached its value provider. Wait before attempting any action.
    $set = $null
    if (-not $name.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$set)) {
      $waitingFor = 'file name value pattern'
      continue
    }
    if ($Cancel) {
      $button = Find-MdreDialogButton $dialog '2'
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
          if (!$navigateAfter) {
            $navigateAfter = [DateTime]::UtcNow.AddMilliseconds(450)
          } elseif ($navigationAttempts -lt 2 -and [DateTime]::UtcNow -ge $navigateAfter) {
            $navigationAttempts++
            $navigationError = Enter-MdreFixture $crumbs
            $navigateAfter = [DateTime]::UtcNow.AddMilliseconds($(if ($navigationError) { 450 } else { 3000 }))
          }
        }
        continue
      }
      $set.SetValue($target)
      if ($set.Current.Value -ne $target) { throw 'File picker did not accept the test path' }
      if (-not $crumbs.Current.Name.EndsWith(" $folder", [StringComparison]::OrdinalIgnoreCase)) {
        throw 'File picker left the test folder'
      }
      $button = Find-MdreDialogButton $dialog '1'
    }
    if (-not $button) {
      $waitingFor = 'owned file dialog button'
      continue
    }
    if ($button.Current.ProcessId -ne $ProcessId) { throw 'Wrong process' }
    if (-not $button.Current.IsEnabled) {
      $waitingFor = 'enabled file dialog action'
      continue
    }
    if ($Open) {
      if (-not (Test-MdreImportSource) -or $button.Current.Name -notmatch '^(打开|開啟|Open)') {
        throw 'Expected the test file and an Open button'
      }
    } elseif (-not $Cancel -and (Test-Path -LiteralPath $target)) {
      throw 'Refusing to overwrite any existing file'
    }
    $action = $null
    if (-not $button.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$action)) {
      $waitingFor = 'file dialog action pattern'
      continue
    }
    try {
      $action.Invoke()
    } catch {
      throw "File picker action failed for $FileName ($Open, $Cancel): $($_.Exception.Message)"
    }
    exit 0
  }
  Start-Sleep -Milliseconds 70
}
throw "Timed out waiting for $waitingFor in the test process ($navigationAttempts navigation attempts) $navigationError"
