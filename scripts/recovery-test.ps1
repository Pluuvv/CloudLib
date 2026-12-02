param(
 [Parameter(Mandatory=$true)][string]$ConfigPath,
 [switch]$DryRun,
 [string]$NodePath,
 [string]$EnvFile,
 [switch]$Json
)
$ErrorActionPreference = 'Stop'
try {
 if (!$NodePath) { $NodePath=(Get-Command node.exe -ErrorAction Stop).Source }
 if ($EnvFile -and !(Test-Path -LiteralPath $EnvFile -PathType Leaf)) { throw 'MISSING_ENV_FILE' }
 if (!(Test-Path -LiteralPath $ConfigPath -PathType Leaf)) {
  Write-Output '{"formatVersion":1,"status":"GAGAL","code":"CONFIG_NOT_FOUND"}'
  exit 1
 }
 $arguments = @()
 if ($EnvFile) { $arguments += "--env-file=$EnvFile" }
 $arguments += @((Join-Path (Split-Path $PSScriptRoot -Parent) 'reliability/recovery-test.mjs'), '--config', $ConfigPath)
 if ($DryRun) { $arguments += '--dry-run' }
 if (!$Json) {
  $arguments += '--progress'
  Write-Host '=== CloudLib - Tes Recovery ==='
 }
 $script:recoveryOutput = $null
 & $NodePath @arguments 2>$null | ForEach-Object {
  $line = $_ | ConvertFrom-Json
  if ($line.progress) { Write-Host ('[{0}/5] {1}' -f $line.stage,$line.text) }
  else { $script:recoveryOutput = $_ }
 }
 $output = $script:recoveryOutput
 $code = $LASTEXITCODE
 $result = $output | ConvertFrom-Json
 if ($result.formatVersion -ne 1 -or $result.status -notin @('LULUS','GAGAL','PREFLIGHT_OK')) { throw 'INVALID_RESULT' }
 if ($result.status -eq 'GAGAL' -and $code -eq 0) { $code=1 }
 if ($Json) { Write-Output ($result | ConvertTo-Json -Depth 30 -Compress) }
 else {
  Write-Host ('=== HASIL: {0} ===' -f $result.status)
  if ($result.code) {
   $reasons = @{
    WORKER_SNAPSHOT_MISMATCH='Snapshot host dan worker tidak cocok atau tidak ada backup valid dalam 24 jam.'
    WORKER_NOT_READY='Worker belum siap; periksa status worker.'
    TOOL_FAILED='Tool tidak berhasil dijalankan; periksa PostgreSQL, Docker, dan tool lokal.'
    INVALID_CHECKPOINT='Checkpoint tidak cocok; periksa persiapan A/backup/B.'
    MISSING_BASELINE_TRANSACTIONS='Checkpoint sudah terpakai atau transaksi A/B tidak lengkap.'
    DRILL_BUSY='Ada sesi persiapan/pengujian aktif yang mengunci backup.'
   }
   Write-Host ('Kode: {0}' -f $result.code)
   if ($reasons.ContainsKey($result.code)) { Write-Host $reasons[$result.code] }
  }
  if ($null -ne $result.timings.rtoSeconds) { Write-Host ('RTO: {0:N3} detik | RPO: {1:N3} detik' -f $result.timings.rtoSeconds,$result.timings.rpoSeconds) }
  if (!$result.injectedAt) { Write-Host 'Database belum dihapus.' }
  elseif ($result.status -eq 'LULUS') { Write-Host 'Checkpoint sudah terpakai; siapkan ulang sebelum tes berikutnya.' }
  else { Write-Host 'Gangguan sudah diinjeksi; periksa hasil dan status worker sebelum mengulang.' }
  $config = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
  $path = $config.resultFile
  if ($DryRun) { $path += '.preflight.json' }
  Write-Host ('Detail: {0}' -f $path)
 }
 exit $code
} catch {
 Write-Output '{"formatVersion":1,"status":"GAGAL","code":"HOST_ENTRY_FAILED"}'
 exit 1
}
