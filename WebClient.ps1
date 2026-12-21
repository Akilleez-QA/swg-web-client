# Windows launcher. Only manage Node when it is running this exact entry file.
[CmdletBinding()]
param([switch]$Stop, [switch]$NoBrowser, [switch]$ChooseFolder, [string]$ClientPath)
$ErrorActionPreference = 'Stop'
$entry = Join-Path $PSScriptRoot 'server.js'
$port = if ($env:SWG_WEB_PORT) { [int]$env:SWG_WEB_PORT } else {
    $manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'package.json') -Raw | ConvertFrom-Json
    [int]$manifest.config.webPort
}
if ($port -lt 1 -or $port -gt 65535) { throw 'Invalid SWG_WEB_PORT.' }
$url = "http://127.0.0.1:$port/"
$node = Join-Path $PSScriptRoot 'runtime\node.exe'
$portable = Test-Path -LiteralPath $node -PathType Leaf
if (-not $portable) {
    $node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
}
$commandLine = '"' + $node + '" "' + $entry + '"'
$ours = @(Get-CimInstance -ClassName Win32_Process -Filter "Name = 'node.exe'" |
    Where-Object { $_.CommandLine -and $_.CommandLine.Trim() -eq $commandLine })
if ($ours) {
    $listeners = @(Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
    $ours = @($ours | Where-Object { $listeners.OwningProcess -contains $_.ProcessId })
}
if ($Stop) {
    foreach ($server in $ours) {
        $process = Get-Process -Id $server.ProcessId
        if ($process.Path -eq $node -and ($process.StartTime - $server.CreationDate).Duration().TotalMilliseconds -lt 1) {
            Stop-Process -InputObject $process
            Write-Host 'Stopped the SWG web client.'
        } else { throw 'The process identity changed. No action taken.' }
    }
    if (-not $ours) { Write-Host 'The launcher has no running web client.' }
    return
}
if ($ChooseFolder -or $ClientPath) {
    if ($ours) { throw 'Choose Change folder on the sign-in screen, or stop the web client before using this shortcut.' }
    $configure = Join-Path $PSScriptRoot 'lib\game-files.js'
    if ($ClientPath) {
        if (-not (Test-Path -LiteralPath $ClientPath -PathType Container)) { throw 'ClientPath must be an existing directory.' }
        & $node $configure (Get-Item -LiteralPath $ClientPath).FullName
    } else { & $node $configure }
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    if ($ChooseFolder) { return }
}
if (-not $ours) {
    $started = Start-Process -FilePath $node -ArgumentList ('"' + $entry + '"') -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru
}
for ($attempt = 0; $attempt -lt 50; $attempt++) {
    Start-Sleep -Milliseconds 200
    if ($started -and $started.HasExited) { break }
    try {
        $target = Invoke-RestMethod -Uri ($url + 'api/target') -TimeoutSec 2 -MaximumRedirection 0
        if (($target.host -eq '' -and $target.port -eq '') -or
            ($target.host -and $target.port -ge 1 -and $target.port -le 65535)) {
            Write-Host "SWG Web Client  $url"
            if (-not $NoBrowser) { Start-Process -FilePath $url }
            return
        }
    } catch { continue }
}
throw "Unable to open the client. Run '$node' with server.js in the web-client folder to see startup errors."
