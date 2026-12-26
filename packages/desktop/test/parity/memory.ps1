# Aggregate the test process and its WebView2/Electron children. Private
# working set avoids double-counting DLL pages in the renderer and GPU process.
param([Parameter(Mandatory=$true)][int]$ProcessId)
$ErrorActionPreference = 'Stop'
$processes = Get-CimInstance -ClassName Win32_Process -Property ProcessId,ParentProcessId
$ids = [System.Collections.Generic.HashSet[int]]::new()
[void]$ids.Add($ProcessId)
do {
  $before = $ids.Count
  foreach ($child in $processes) {
    if ($ids.Contains([int]$child.ParentProcessId)) { [void]$ids.Add([int]$child.ProcessId) }
  }
} while ($ids.Count -gt $before)
$sample = Get-CimInstance -ClassName Win32_PerfRawData_PerfProc_Process -Property IDProcess,WorkingSet,WorkingSetPrivate,PrivateBytes |
  Where-Object { $ids.Contains([int]$_.IDProcess) }
if (-not ($sample | Where-Object IDProcess -eq $ProcessId)) { throw 'Test process exited' }
[ordered]@{
  processes = @($sample).Count
  workingSet = ($sample | Measure-Object -Property WorkingSet -Sum).Sum
  privateWorkingSet = ($sample | Measure-Object -Property WorkingSetPrivate -Sum).Sum
  privateBytes = ($sample | Measure-Object -Property PrivateBytes -Sum).Sum
} | ConvertTo-Json -Compress
