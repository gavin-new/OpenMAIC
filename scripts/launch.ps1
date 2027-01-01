# OpenMAIC 后台启动脚本：数据库 + 生产服务都以后台隐藏方式启动，
# 启动器窗口可以随时关闭，服务不受影响。
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File scripts\launch.ps1

$ErrorActionPreference = 'Continue'

$Proj    = 'E:\OpenMAIC'
$PgData  = 'E:\OpenMAIC\pgdata'
$PgBin   = 'E:\pg16\pgsql\bin'
$Url     = 'http://localhost:3000'
$LogFile = 'E:\OpenMAIC\.launcher.log'

function Log([string]$msg) {
    $line = '[{0}] {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
    Write-Host $msg
    Add-Content -LiteralPath $LogFile -Value $line -Encoding UTF8
}

Log 'OpenMAIC launcher: start'

# 1) PostgreSQL
$pgUp = $false
try {
    & "$PgBin\pg_isready.exe" -h 127.0.0.1 -p 5432 *> $null
    $pgUp = ($LASTEXITCODE -eq 0)
} catch { $pgUp = $false }

if (-not $pgUp) {
    Log '[1/3] starting PostgreSQL ...'
    # 用 Start-Process 而非 & 调用：pg_ctl 拉起的 postgres 会继承 & 的重定向句柄且永不关闭，
    # 导致 PowerShell 误以为命令未结束而永久等待（冷启动卡 [1/3] 的根因）。-Wait 只等 pg_ctl 自身退出。
    $pgArgs = @('-D', $PgData, '-l', "$PgData\pg.log", '-o', '-p 5432', '-w', 'start')
    Start-Process -FilePath "$PgBin\pg_ctl.exe" -ArgumentList $pgArgs -WindowStyle Hidden -Wait | Out-Null
    for ($i = 0; $i -lt 30; $i++) {
        & "$PgBin\pg_isready.exe" -h 127.0.0.1 -p 5432 *> $null
        if ($LASTEXITCODE -eq 0) { $pgUp = $true; break }
        Start-Sleep -Milliseconds 700
    }
} else {
    Log '[1/3] PostgreSQL already running'
}
if (-not $pgUp) { Log '  [ERROR] database not ready, see pgdata\pg.log' }
else { Log '  database ready' }

# 2) Web app (hidden window, output to .dev.log)
$appUp = $false
try {
    $resp = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 3 -ErrorAction Stop
    $appUp = $true
} catch { $appUp = $false }

if (-not $appUp) {
    $mode = if (Test-Path "$Proj\.next\BUILD_ID") { 'start-prod.cmd' } else { 'start-dev.cmd' }
    Log "[2/3] starting web app (hidden) via $mode"
    Start-Process -FilePath $env:ComSpec `
        -ArgumentList '/c', "`"$Proj\$mode`"" `
        -WorkingDirectory $Proj `
        -WindowStyle Hidden | Out-Null
} else {
    Log '[2/3] web app already running'
}

# 3) Wait for HTTP, then open the browser
Log "[3/3] waiting for $Url ..."
$ok = $false
for ($i = 0; $i -lt 120; $i++) {
    try {
        $resp = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 3 -ErrorAction Stop
        if ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 500) { $ok = $true; break }
    } catch { }
    Start-Sleep -Milliseconds 1000
}

if ($ok) {
    Log "  up: $Url"
    Start-Process $Url | Out-Null
    Log 'OpenMAIC launcher: done (service keeps running in background)'
} else {
    Log '  still starting after 120s - opening browser anyway, see .dev.log'
    Start-Process $Url | Out-Null
}
