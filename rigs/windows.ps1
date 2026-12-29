# Tries the package on a Windows PC: installs the tarball in an empty folder, runs the demo and takes five pictures.
#
#   powershell -ExecutionPolicy Bypass -File windows.ps1 paperhands-0.1.0.tgz [-Out DIR]
#
# With between.mjs next to it, it also sees whether the hand lies between two windows; four more pictures.
#
# It must run on the desktop of the signed-in person; a service or an ssh session has no screen.
param([Parameter(Mandatory)][string]$Tarball, [string]$Out = "$PWD\paperhands-pictures")
$ErrorActionPreference = 'Stop'
$Tarball = (Resolve-Path $Tarball).Path
if (-not $env:TEMP) { throw "TEMP is empty" }
$home_ = Join-Path $env:TEMP "paperhands-try"
# What we have started, by its number. Only these end with us, each with the programs that it has started itself.
$started = @()
if (Test-Path $home_) { Remove-Item $home_ -Recurse -Force }
New-Item -ItemType Directory -Force $home_, $Out | Out-Null
$Out = (Resolve-Path $Out).Path

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @'
using System; using System.Runtime.InteropServices; using System.Text;
public static class Try {
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern IntPtr GetTopWindow(IntPtr w);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr w, uint c);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr w);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr w, StringBuilder s, int n);
  public static string Name(IntPtr w) { var s = new StringBuilder(200); GetWindowText(w, s, 200); return s.ToString(); }
  public static string Order() {
    var all = new StringBuilder();
    for (var w = GetTopWindow(IntPtr.Zero); w != IntPtr.Zero; w = GetWindow(w, 2)) if (IsWindowVisible(w) && Name(w) != "") all.Append(Name(w)).Append(" | ");
    return all.ToString();
  }
}
'@
# Per monitor, so that the pictures have every pixel.
[void][Try]::SetProcessDpiAwarenessContext([IntPtr](-4))

function Take-Picture([string]$Name) {
  $all = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $picture = New-Object System.Drawing.Bitmap $all.Width, $all.Height
  $pen = [System.Drawing.Graphics]::FromImage($picture)
  $pen.CopyFromScreen($all.Location, [System.Drawing.Point]::Empty, $all.Size)
  $picture.Save("$Out\$Name.png")
  $pen.Dispose(); $picture.Dispose()
}

# Set by editors that are made with Electron; with it Electron is only Node.
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
$front = [Try]::GetForegroundWindow()
Push-Location $home_
try {
  '{ "private": true }' | Set-Content package.json
  $took = Measure-Command { & npm.cmd install --no-audit --no-fund $Tarball | Out-Host }
  if ($LASTEXITCODE) { throw "npm install failed" }
  "installed in {0:n1} s" -f $took.TotalSeconds
  $begun = Get-Date
  # The first start also fetches Electron.
  $demo = Start-Process npx.cmd -ArgumentList 'paperhands', 'demo', '--once' -PassThru -NoNewWindow
  $started += $demo
  while (-not (Get-Process electron -ErrorAction SilentlyContinue | Where-Object MainWindowTitle -eq 'Weekend by the sea')) {
    if ($demo.HasExited) { throw "the demo ended with $($demo.ExitCode)" }
    if (((Get-Date) - $begun).TotalMinutes -gt 10) { throw "no window after ten minutes" }
    Start-Sleep -Milliseconds 100
  }
  "in sight after {0:n1} s" -f ((Get-Date) - $begun).TotalSeconds
  foreach ($i in 1..5) {
    Start-Sleep -Milliseconds 1900
    Take-Picture "demo-$i"
    "picture ${i}: from front to back: $([Try]::Order())"
  }
  $ours = Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$home_*" }
  "memory of {0} processes: {1:n0} MB" -f @($ours).Count, (($ours | Measure-Object WorkingSet64 -Sum).Sum / 1MB)
  if (-not $demo.WaitForExit(40000)) { throw "the demo did not end" }
  "the front window is still the same: $([Try]::GetForegroundWindow() -eq $front)"
  Get-Content "$env:USERPROFILE\.paperhands\log"

  $between = Join-Path $PSScriptRoot 'between.mjs'
  if (Test-Path $between) {
    $hands = Start-Process npx.cmd -ArgumentList 'paperhands', 'app' -PassThru -NoNewWindow
    $started += $hands
    Start-Sleep -Seconds 4
    $env:OUT = $Out
    & "$home_\node_modules\electron\dist\electron.exe" $between | Out-Host
    if (-not $hands.HasExited) { taskkill /PID $hands.Id /T /F | Out-Null }
    Get-Content "$env:USERPROFILE\.paperhands\log"
  }
} finally {
  Pop-Location
  foreach ($one in $started) { if (-not $one.HasExited) { taskkill /PID $one.Id /T /F | Out-Null } }
}
"pictures: $Out"
