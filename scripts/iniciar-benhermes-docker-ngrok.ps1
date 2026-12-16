$ErrorActionPreference = 'Continue'

$ProjectDir = 'c:\Projetos\BENHERMES'
$LogsDir = Join-Path $ProjectDir 'logs'
$LogFile = Join-Path $LogsDir 'startup.log'
$DockerDesktopExe = 'C:\Users\Admin\AppData\Local\Programs\DockerDesktop\Docker Desktop.exe'
$NgrokExe = 'C:\Users\Admin\AppData\Local\Microsoft\WindowsApps\ngrok.exe'
$NgrokDomain = 'popular-eternity-creamer.ngrok-free.dev'
$ContainerName = 'benhermes-server'

if (-not (Test-Path -LiteralPath $LogsDir)) {
    New-Item -ItemType Directory -Path $LogsDir -Force | Out-Null
}

function Write-StartupLog {
    param([string]$Message)
    $ts = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
    $line = "[$ts] $Message"
    Add-Content -LiteralPath $LogFile -Value $line -Encoding UTF8
    Write-Output $line
}

Write-StartupLog 'Iniciando script BenHermes Docker + Ngrok...'

# 1. Verificar se Docker daemon esta pronto; se nao, iniciar Docker Desktop e aguardar ate 120s
$null = docker info 2>$null
if ($LASTEXITCODE -ne 0) {
    $ddProc = Get-Process -Name 'Docker Desktop' -ErrorAction SilentlyContinue
    if (-not $ddProc) {
        if (Test-Path -LiteralPath $DockerDesktopExe) {
            Write-StartupLog 'Docker Desktop nao esta rodando. Iniciando Docker Desktop...'
            Start-Process -FilePath $DockerDesktopExe
        } else {
            Write-StartupLog "ERRO: Docker Desktop nao encontrado em $DockerDesktopExe"
            exit 1
        }
    } else {
        Write-StartupLog 'Docker Desktop ja iniciado; aguardando daemon ficar pronto...'
    }

    $dockerReady = $false
    $elapsed = 0
    $maxDockerWait = 120
    while ($elapsed -lt $maxDockerWait) {
        Start-Sleep -Seconds 3
        $elapsed += 3
        $null = docker info 2>$null
        if ($LASTEXITCODE -eq 0) {
            $dockerReady = $true
            break
        }
    }

    if (-not $dockerReady) {
        Write-StartupLog "ERRO: Docker daemon nao ficou pronto em ${maxDockerWait}s."
        exit 1
    }
    Write-StartupLog "Docker daemon pronto apos ${elapsed}s."
} else {
    Write-StartupLog 'Docker daemon ja esta pronto.'
}

# 2. Subir container via docker compose up -d
Set-Location -LiteralPath $ProjectDir
Write-StartupLog "Executando docker compose up -d em $ProjectDir..."
$composeOutput = cmd /c "docker compose up -d 2>&1" | Out-String
$composeExit = $LASTEXITCODE
if ($composeOutput) {
    foreach ($outLine in ($composeOutput -split "`r?`n")) {
        if ($outLine.Trim() -ne '') {
            Write-StartupLog "compose: $($outLine.Trim())"
        }
    }
}
if ($composeExit -ne 0) {
    Write-StartupLog "ERRO: docker compose up -d falhou com codigo $composeExit."
    exit $composeExit
}

# 3. Aguardar container healthy e /api/health respondendo dentro do container (ate 90s)
Write-StartupLog "Aguardando healthcheck de $ContainerName..."
$healthy = $false
$healthElapsed = 0
$maxHealthWait = 90
while ($healthElapsed -le $maxHealthWait) {
    $status = (docker inspect --format '{{.State.Health.Status}}' $ContainerName 2>$null | Out-String).Trim()
    if ($LASTEXITCODE -eq 0 -and $status -eq 'healthy') {
        $healthBody = (docker exec $ContainerName wget -qO- http://127.0.0.1:3000/api/health 2>$null | Out-String).Trim()
        if ($LASTEXITCODE -eq 0 -and $healthBody) {
            $healthy = $true
            Write-StartupLog "Container $ContainerName saudavel ($status): $healthBody"
            break
        }
    }
    if ($healthElapsed -ge $maxHealthWait) {
        break
    }
    Start-Sleep -Seconds 2
    $healthElapsed += 2
}

if (-not $healthy) {
    Write-StartupLog "ERRO: $ContainerName nao atingiu estado healthy em ${maxHealthWait}s."
    exit 1
}

# 4. Verificar se ngrok para o dominio ja esta ativo; senao abrir em janela visivel
$escapedDomain = [regex]::Escape($NgrokDomain)
$existingNgrok = Get-CimInstance Win32_Process -Filter "Name='ngrok.exe'" -ErrorAction SilentlyContinue | Where-Object {
    $_.CommandLine -and ($_.CommandLine -match $escapedDomain)
}

if ($existingNgrok) {
    $pids = ($existingNgrok | ForEach-Object { $_.ProcessId }) -join ', '
    Write-StartupLog "Ngrok ja esta rodando para $NgrokDomain (PID: $pids). Pulando novo lancamento."
} else {
    Write-StartupLog "Iniciando ngrok em janela visivel do PowerShell para https://$NgrokDomain..."
    $ngrokCmd = "& `"$NgrokExe`" http 3000 --url https://$NgrokDomain"
    $proc = Start-Process -FilePath 'powershell.exe' -WindowStyle Normal -ArgumentList '-NoExit', '-Command', $ngrokCmd -PassThru
    Write-StartupLog "Janela do ngrok iniciada (PowerShell PID: $($proc.Id))."
}

Write-StartupLog 'Startup BenHermes Docker + Ngrok concluido com sucesso.'
exit 0
