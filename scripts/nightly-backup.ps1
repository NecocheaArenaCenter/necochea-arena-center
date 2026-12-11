# Nightly SQLite backup for Necochea Arena Center.
# Runs `npm run db:backup` from the repo, then copies the newest snapshot to OneDrive.
# Registered as Task Scheduler task "NAC SQLite Backup" (daily 03:00, current user, interactive).

$ErrorActionPreference = 'Stop'

$RepoRoot = 'C:\Users\Necoc\necochea-arena-center'
$BackupDir = Join-Path $RepoRoot 'data\backups'
$LogPath = Join-Path $env:TEMP 'nac-backup.log'

function Write-Log([string]$Message) {
    $stamp = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
    "$stamp $Message" | Out-File -FilePath $LogPath -Append -Encoding utf8
}

function Resolve-OneDriveRoot {
    if ($env:OneDrive -and (Test-Path $env:OneDrive)) { return $env:OneDrive }
    $userProfile = [Environment]::GetFolderPath('UserProfile')
    $candidate = Join-Path $userProfile 'OneDrive'
    if (Test-Path $candidate) { return $candidate }
    return $null
}

try {
    Write-Log '--- nightly backup start ---'
    if (-not (Test-Path $RepoRoot)) { throw "Repo not found: $RepoRoot" }
    Set-Location $RepoRoot

    $npm = (Get-Command npm.cmd -ErrorAction SilentlyContinue).Source
    if (-not $npm) { $npm = (Get-Command npm -ErrorAction SilentlyContinue).Source }
    if (-not $npm) { throw 'npm not found on PATH' }

    Write-Log "running: $npm run db:backup"
    $output = & $npm run db:backup 2>&1
    $code = $LASTEXITCODE
    $output | ForEach-Object { Write-Log "  $_" }
    if ($code -ne 0) { throw "db:backup exited with code $code" }

    if (-not (Test-Path $BackupDir)) { throw "Backup dir not found: $BackupDir" }
    $latest = Get-ChildItem -Path $BackupDir -Filter 'nac-*.db' -File |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $latest) { throw "No backup files found in $BackupDir" }

    $oneDrive = Resolve-OneDriveRoot
    if (-not $oneDrive) { throw 'OneDrive root not found (env:OneDrive / %USERPROFILE%\OneDrive)' }
    $destDir = Join-Path $oneDrive 'NAC-Backups'
    New-Item -ItemType Directory -Path $destDir -Force | Out-Null

    $dest = Join-Path $destDir $latest.Name
    $copied = $false
    for ($attempt = 1; $attempt -le 3 -and -not $copied; $attempt++) {
        try {
            Copy-Item -LiteralPath $latest.FullName -Destination $dest -Force
            $copied = $true
        } catch {
            Write-Log "copy attempt $attempt failed: $($_.Exception.Message)"
            Start-Sleep -Seconds 3
        }
    }
    if (-not $copied) { throw "Could not copy $($latest.Name) to $destDir" }

    $size = (Get-Item -LiteralPath $dest).Length
    Write-Log "backup ok: $($latest.Name) ($size bytes) -> $dest"
    Write-Log '--- nightly backup done ---'
    exit 0
}
catch {
    Write-Log "ERROR: $($_.Exception.Message)"
    Write-Log '--- nightly backup failed ---'
    exit 1
}
