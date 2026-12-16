$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
$pidFile = Join-Path (Get-Location) '.local/preview.pid'
if (Test-Path -LiteralPath $pidFile) {
  $previewProcessId = [int](Get-Content -LiteralPath $pidFile)
  $previewProcess = Get-CimInstance Win32_Process -Filter "ProcessId = $previewProcessId" -ErrorAction SilentlyContinue
  $entryPath = [regex]::Escape((Join-Path (Get-Location) 'server/index.mjs'))
  if ($previewProcess -and $previewProcess.Name -eq 'node.exe' -and $previewProcess.CommandLine -match $entryPath) {
    Stop-Process -Id $previewProcessId
    Write-Output 'PurplePay preview stopped.'
  } elseif ($previewProcess) { throw 'PID belongs to a different process; no process was stopped.' }
}
