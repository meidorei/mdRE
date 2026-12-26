# Wait before launching a foreground benchmark. No key or mouse data is read.
param([Parameter(Mandatory=$true)][ValidateRange(1, 3600)][int]$Seconds)
$ErrorActionPreference = 'Stop'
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
while (($elapsed = [MdreUiIdle]::Seconds()) -lt $Seconds) {
  Start-Sleep -Seconds ([Math]::Min(5, $Seconds - [int]$elapsed))
}
