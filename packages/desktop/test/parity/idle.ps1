# Wait before launching a foreground benchmark. No key or mouse data is read.
param(
  [Parameter(Mandatory=$true)][ValidateRange(0, 3600)][int]$Seconds,
  [ValidateRange(0, 2147483647)][int]$MinCommitMiB = 0
)
$ErrorActionPreference = 'Stop'
if (!$Seconds -and !$MinCommitMiB) { throw 'Specify an idle time or a commit margin' }
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MdreUiIdle {
  [StructLayout(LayoutKind.Sequential)]
  struct LastInput { public uint Size; public uint Time; }
  [DllImport("user32.dll")]
  static extern bool GetLastInputInfo(ref LastInput last);
  [DllImport("kernel32.dll")]
  static extern uint GetTickCount();
  public static uint Seconds() {
    LastInput last = new LastInput{Size=(uint)Marshal.SizeOf<LastInput>()};
    if(!GetLastInputInfo(ref last)) throw new InvalidOperationException();
    return unchecked(GetTickCount()-last.Time)/1000;
  }
}
'@
while ($true) {
  if ($Seconds -and ($elapsed = [MdreUiIdle]::Seconds()) -lt $Seconds) {
    Start-Sleep -Seconds ([Math]::Min(5, $Seconds - [int]$elapsed))
    continue
  }
  if (!$MinCommitMiB) { break }

  # Windows can exhaust the commit limit while several GiB of RAM remain free.
  $memory = Get-CimInstance -ClassName Win32_PerfRawData_PerfOS_Memory -Property CommitLimit,CommittedBytes
  if (!$memory.CommitLimit -or $null -eq $memory.CommittedBytes) { throw 'Missing Windows commit counters' }
  $required = $MinCommitMiB * 1MB
  if ($required -ge $memory.CommitLimit) { throw 'Requested margin exceeds the Windows commit limit' }
  if ($memory.CommitLimit - $memory.CommittedBytes -lt $required) {
    Start-Sleep -Seconds 5
    continue
  }
  # Input may have resumed while the counters were being queried.
  if (!$Seconds -or [MdreUiIdle]::Seconds() -ge $Seconds) { break }
}
