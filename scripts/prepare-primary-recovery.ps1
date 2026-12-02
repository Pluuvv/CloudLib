param(
 [string]$ConfigPath = (Join-Path $PSScriptRoot '../reliability/.runtime/primary/recovery-test.json'),
 [string]$EnvFile = (Join-Path $PSScriptRoot '../reliability/.runtime/.env')
)
$ErrorActionPreference = 'Stop'
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
 $ConfigPath = (Resolve-Path $ConfigPath).Path
 $EnvFile = (Resolve-Path $EnvFile).Path
 $c = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
 if ($c.environment -ne 'primary' -or $c.target -ne 'capstone') { throw 'INVALID_PRIMARY_CONFIG' }
 $b = Get-Content -LiteralPath $c.backupConfig -Raw | ConvertFrom-Json
 if (Test-Path -LiteralPath $c.checkpointFile) {
  $cp = Get-Content -LiteralPath $c.checkpointFile -Raw | ConvertFrom-Json
  $last = Get-Content -LiteralPath $c.resultFile -Raw | ConvertFrom-Json
  if ($last.status -ne 'LULUS' -or $last.selectedBackupId -ne $cp.backupId) { throw 'Inspect the previous checkpoint/result before preparing another run.' }
  Move-Item -LiteralPath $c.checkpointFile -Destination ($c.checkpointFile+'.'+$last.testRunId+'.used')
 }
 Write-Host 'Membuat backup baseline sebelum transaksi uji...'
 $baseline = & node "--env-file=$EnvFile" reliability/backup.mjs create --config $c.backupConfig | ConvertFrom-Json
 if ($LASTEXITCODE -ne 0 -or $baseline.status -ne 'ok') { throw ('BASELINE_FAILED: '+$baseline.code) }
 $baseline | ConvertTo-Json -Depth 30 | Set-Content -LiteralPath (Join-Path (Split-Path $c.checkpointFile) 'baseline.json')
 & node "--env-file=$EnvFile" reliability/recovery-checkpoint.mjs prepare-a --config $ConfigPath
 if ($LASTEXITCODE -ne 0) { throw 'PREPARE_A_FAILED; inspect committed transactions/lock before retry.' }
 $pin = Get-Content -LiteralPath (Join-Path $b.backupDir '.cloudlib-drill.lock/pin.json') -Raw | ConvertFrom-Json
 $env:CLOUDLIB_DRILL_TOKEN = $pin.token
 & node "--env-file=$EnvFile" reliability/backup.mjs create --config $c.backupConfig
 if ($LASTEXITCODE -ne 0) { throw 'BACKUP_FAILED; checkpoint/lock retained for inspection.' }
 & node "--env-file=$EnvFile" reliability/recovery-checkpoint.mjs seal-b --config $ConfigPath
 if ($LASTEXITCODE -ne 0) { throw 'SEAL_B_FAILED; checkpoint/lock retained for inspection.' }
 & (Join-Path $PSScriptRoot 'recovery-test.ps1') -ConfigPath $ConfigPath -EnvFile $EnvFile -DryRun
} finally {
 Remove-Item Env:CLOUDLIB_DRILL_TOKEN -ErrorAction SilentlyContinue
 Pop-Location
}
