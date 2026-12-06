#Requires -Version 5.1
<#
.SYNOPSIS
    Instala el agente NAC del piloto (F19) en C:\NAC\agent y registra el
    auto-start en HKCU Run.

.DESCRIPTION
    Copia nac-agent.exe y config.json desde la carpeta del script o su carpeta
    padre. No genera, lee ni modifica tokens: config.json se prepara antes, a
    mano o desde el panel de administración.

    Ejecutar desde una sesión del usuario que iniciará sesión en la PC:
        powershell -ExecutionPolicy Bypass -File .\install.ps1
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

$sourceDir = $PSScriptRoot
$parentDir = Split-Path -Parent $sourceDir
$destination = 'C:\NAC\agent'
$exeName = 'nac-agent.exe'
$configName = 'config.json'

$sourceExe = Join-Path $sourceDir $exeName
$sourceConfig = Join-Path $sourceDir $configName

if (-not (Test-Path -LiteralPath $sourceExe -PathType Leaf)) {
    $parentExe = Join-Path $parentDir $exeName
    if (Test-Path -LiteralPath $parentExe -PathType Leaf) {
        $sourceExe = $parentExe
    }
}
if (-not (Test-Path -LiteralPath $sourceConfig -PathType Leaf)) {
    $parentConfig = Join-Path $parentDir $configName
    if (Test-Path -LiteralPath $parentConfig -PathType Leaf) {
        $sourceConfig = $parentConfig
    }
}

if (-not (Test-Path -LiteralPath $sourceExe -PathType Leaf)) {
    throw "No se encontró $sourceExe. Copiá nac-agent.exe junto al script o en su carpeta padre."
}
if (-not (Test-Path -LiteralPath $sourceConfig -PathType Leaf)) {
    throw "No se encontró $sourceConfig. Copiá config.json (con el token real) junto al script o en su carpeta padre."
}

New-Item -ItemType Directory -Force -Path $destination | Out-Null

$destExe = Join-Path $destination $exeName
$destConfig = Join-Path $destination $configName

Copy-Item -LiteralPath $sourceExe -Destination $destExe -Force
Copy-Item -LiteralPath $sourceConfig -Destination $destConfig -Force

$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
if (-not (Test-Path -LiteralPath $runKey)) {
    New-Item -Path $runKey -Force | Out-Null
}

$commandLine = '"{0}" -config "{1}"' -f $destExe, $destConfig
New-ItemProperty -Path $runKey -Name 'NACAgent' -Value $commandLine -PropertyType String -Force | Out-Null

Write-Host "Agente instalado en $destination"
Write-Host "Auto-start registrado en HKCU Run como NACAgent:"
Write-Host "  $commandLine"
Write-Host ""
Write-Host "Iniciá el agente con:"
Write-Host "  Start-Process -FilePath `"$destExe`" -ArgumentList '-config', `"$destConfig`""
Write-Host "El ícono aparece en la bandeja del usuario actual."
