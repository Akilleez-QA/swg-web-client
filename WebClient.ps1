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
$settings = Join-Path $PSScriptRoot 'game-folders.json'
$firstRun = $portable -and -not $ours -and -not $NoBrowser -and -not $env:SWG_CLIENT -and
    -not (Test-Path -LiteralPath $settings -PathType Leaf)
if ($ChooseFolder -or $ClientPath -or $firstRun) {
    if ($ours) { throw 'Use Stop Web Client.cmd before changing the game folder.' }
    if (-not $ClientPath) {
        Add-Type -AssemblyName System.Windows.Forms
        $picker = New-Object System.Windows.Forms.FolderBrowserDialog
        $picker.Description = 'Select your SWG installation with sku0_client.toc and .tre files. Cancel to check the server without game files.'
        $picker.ShowNewFolderButton = $false
        try {
            if ($picker.ShowDialog() -eq 'OK') { $ClientPath = $picker.SelectedPath }
        } finally { $picker.Dispose() }
    }
    if ($ClientPath) {
        $folder = (Get-Item -LiteralPath $ClientPath).FullName
        if (-not (Test-Path -LiteralPath (Join-Path $folder 'sku0_client.toc') -PathType Leaf) -or
            -not (Get-ChildItem -LiteralPath $folder -File -Filter '*.tre' | Select-Object -First 1)) {
            throw 'Choose the installed SWG game folder containing sku0_client.toc and its TRE archives.'
        }
        $config = if (Test-Path -LiteralPath $settings -PathType Leaf) {
            Get-Content -LiteralPath $settings -Encoding UTF8 -Raw | ConvertFrom-Json
        } else { [pscustomobject]@{} }
        $config | Add-Member -NotePropertyName client -NotePropertyValue $folder -Force
        [IO.File]::WriteAllText($settings, ($config | ConvertTo-Json), [Text.UTF8Encoding]::new($false))
        Write-Host "Saved game folder $folder"
    }
    if ($ChooseFolder) { return }
}
if (-not $ours) {
    $started = Start-Process -FilePath $node -ArgumentList ('"' + $entry + '"') -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru
}
for ($attempt = 0; $attempt -lt 50; $attempt++) {
    Start-Sleep -Milliseconds 200
    if ($started -and $started.HasExited) { break }
    try {
        $target = Invoke-RestMethod -Uri ($url + 'api/target') -TimeoutSec 2
        if (($target.host -eq '' -and $target.port -eq '') -or
            ($target.host -and $target.port -ge 1 -and $target.port -le 65535)) {
            Write-Host "SWG Web Client  $url"
            if (-not $NoBrowser) { Start-Process -FilePath $url }
            return
        }
    } catch { continue }
}
throw "Unable to open the client. Run '$node' with server.js in the web-client folder to see startup errors."
