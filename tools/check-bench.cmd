<# : ---------------------------------------------------------------------------------------------
@echo off
rem  Vision Studio - bench check
rem
rem  Checks that this PC has what Vision Studio needs, and writes a report next to this script.
rem
rem    check-bench.cmd                      check the bench PC (run Vision Studio)
rem    check-bench.cmd /dev                 also the tools to build Vision Studio from source
rem    check-bench.cmd "D:\bench\tools\vision_studio"   the Vision Studio folder (default: this
rem                                         script's folder) - or the path of its .ini file
rem
rem  Exit code: 0 = everything required is there, 1 = something required is missing.
rem  Uses Windows PowerShell 5.1 (built into Windows 10/11); nothing is installed or changed.
rem ---------------------------------------------------------------------------------------------
setlocal
set "VS_CHECK_SELF=%~f0"
set "VS_CHECK_ARGS=%*"
powershell -NoProfile -ExecutionPolicy Bypass -Command "& ([ScriptBlock]::Create([IO.File]::ReadAllText($env:VS_CHECK_SELF)))"
set "RC=%ERRORLEVEL%"
echo.
if "%VS_CHECK_NOPAUSE%"=="" pause
exit /b %RC%
: end of the cmd part #>

# ------------------------------------------------------------------------------- PowerShell part
$ErrorActionPreference = 'Continue'
$Dev = $false
$Target = $null
# the arguments of check-bench.cmd ("quoted paths" stay one argument)
$argv = @([regex]::Matches([string]$env:VS_CHECK_ARGS, '"([^"]*)"|(\S+)') | ForEach-Object { if ($_.Groups[1].Success) { $_.Groups[1].Value } else { $_.Groups[2].Value } })
foreach ($a in $argv) {
    if ($a -match '^[/-]dev$') { $Dev = $true }
    elseif ($a -match '^[/-](\?|h|help)$') { Write-Host 'check-bench.cmd [/dev] [Vision Studio folder or .ini]'; exit 0 }
    elseif ($a) { $Target = $a }
}
$Self = $env:VS_CHECK_SELF
$ScriptDir = Split-Path -Parent $Self
if (-not $Target) { $Target = $ScriptDir }

$script:Results = New-Object System.Collections.ArrayList
$script:Missing = 0
$script:Warnings = 0
$Report = New-Object System.Collections.ArrayList

function Say([string]$text, [string]$color = 'Gray') { Write-Host $text -ForegroundColor $color; [void]$Report.Add($text) }
function Section([string]$title) { Say ''; Say ('== ' + $title) 'Cyan' }
# status: OK, MISSING (required), WARN (works, but check), INFO
function Result([string]$status, [string]$what, [string]$detail = '', [string]$fix = '') {
    $color = @{ OK = 'Green'; MISSING = 'Red'; WARN = 'Yellow'; INFO = 'Gray' }[$status]
    if ($status -eq 'MISSING') { $script:Missing++ }
    if ($status -eq 'WARN') { $script:Warnings++ }
    $line = ('  [{0,-7}] {1}' -f $status, $what)
    if ($detail) { $line += ' - ' + $detail }
    Say $line $color
    if ($fix -and $status -ne 'OK' -and $status -ne 'INFO') { Say ('            fix: ' + $fix) 'DarkYellow' }
    [void]$script:Results.Add([pscustomobject]@{ Status = $status; What = $what; Detail = $detail })
}
function RegValue([string]$path, [string]$name) {
    try { return (Get-ItemProperty -LiteralPath $path -Name $name -ErrorAction Stop).$name } catch { return $null }
}
function Cmd([string]$name) { return Get-Command $name -ErrorAction SilentlyContinue | Select-Object -First 1 }
function FirstLine([string]$exe, [string[]]$argv) {
    try { $out = & $exe @argv 2>&1 | Select-Object -First 1; return ([string]$out).Trim() } catch { return '' }
}
function VersionOf([string]$text) {
    $m = [regex]::Match($text, '(\d+)\.(\d+)(?:\.(\d+))?')
    if ($m.Success) { return [version]('{0}.{1}.{2}' -f $m.Groups[1].Value, $m.Groups[2].Value, $(if ($m.Groups[3].Success) { $m.Groups[3].Value } else { '0' })) }
    return $null
}
function CheckVersion([string]$what, [string]$exe, [string[]]$argv, [version]$min, [string]$fix, [bool]$required = $true) {
    if (-not (Cmd $exe)) {
        if ($required) { Result MISSING $what 'not found on PATH' $fix } else { Result WARN $what 'not found on PATH (optional)' $fix }
        return $null
    }
    $text = FirstLine $exe $argv
    $v = VersionOf $text
    if ($v -and $min -and $v -lt $min) { Result $(if ($required) { 'MISSING' } else { 'WARN' }) $what "$text (need $min or newer)" $fix }
    else { Result OK $what $text }
    return $v
}

Say ('Vision Studio bench check - ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + ' on ' + $env:COMPUTERNAME)

# ---------------------------------------------------------- find and read the settings file
$ini = $null
if (Test-Path -LiteralPath $Target -PathType Leaf) { $ini = (Resolve-Path -LiteralPath $Target).Path; $vsDir = Split-Path -Parent $ini }
else {
    $vsDir = $Target
    foreach ($n in @('VisionStudio.ini', 'vision-studio.ini')) { $p = Join-Path $vsDir $n; if (Test-Path -LiteralPath $p) { $ini = (Resolve-Path -LiteralPath $p).Path; break } }
}
$cfg = @{}
if ($ini) {
    # [section] key = value ; comments with ; or #
    $section = ''
    foreach ($raw in [IO.File]::ReadAllLines($ini)) {
        $line = $raw.Trim()
        if (-not $line -or $line.StartsWith(';') -or $line.StartsWith('#')) { continue }
        if ($line -match '^\[(.+)\]$') { $section = $Matches[1].Trim().ToLower(); continue }
        $i = $line.IndexOf('=')
        if ($i -lt 1) { continue }
        $k = $line.Substring(0, $i).Trim().ToLower()
        $v = $line.Substring($i + 1).Trim()
        $c = $v.IndexOf(' ;'); if ($c -ge 0) { $v = $v.Substring(0, $c).Trim() }
        $cfg["$section.$k"] = $v.Trim('"')
    }
}
function Setting([string]$key, [string]$default) { if ($cfg.ContainsKey($key) -and $cfg[$key]) { return $cfg[$key] } return $default }
$mode = (Setting 'app.mode' 'desktop').ToLower()

# ----------------------------------------------------------------------------------- Windows
Section 'Windows'
$os = Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue
$build = [int](RegValue 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion' 'CurrentBuildNumber')
$caption = if ($os) { $os.Caption } else { 'Windows' }
if ($build -ge 17763) { Result OK 'Windows version' "$caption (build $build)" }
else { Result MISSING 'Windows version' "$caption (build $build)" 'Windows 10 1809 (build 17763) or newer, or Windows 11' }
if ([Environment]::Is64BitOperatingSystem) { Result OK '64-bit Windows' }
else { Result MISSING '64-bit Windows' 'this is 32-bit Windows' 'Vision Studio is a 64-bit program' }

# ----------------------------------------------------------------------------- runtimes
Section 'Runtimes Vision Studio needs'
# WebView2 Runtime: the desktop window (web mode uses your browser instead)
$wvKey = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
$wv = $null
foreach ($p in @("HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$wvKey", "HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\$wvKey",
                 "HKCU:\Software\Microsoft\EdgeUpdate\Clients\$wvKey")) {
    $v = RegValue $p 'pv'
    if ($v -and $v -ne '0.0.0.0') { $wv = $v; break }
}
if ($wv) { Result OK 'Microsoft Edge WebView2 Runtime' $wv }
elseif ($mode -eq 'web') { Result WARN 'Microsoft Edge WebView2 Runtime' 'not installed (only needed for desktop mode; this INI uses web mode)' 'install "Evergreen Standalone Installer x64" from https://developer.microsoft.com/microsoft-edge/webview2/' }
else { Result MISSING 'Microsoft Edge WebView2 Runtime' 'not installed (needed for desktop mode)' 'install "Evergreen Standalone Installer x64" from https://developer.microsoft.com/microsoft-edge/webview2/' }

# Visual C++ 2015-2022 runtime (vcruntime140.dll): the program links it
$vc = $null
foreach ($p in @('HKLM:\SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\VisualStudio\14.0\VC\Runtimes\x64')) {
    if ((RegValue $p 'Installed') -eq 1) { $vc = RegValue $p 'Version'; break }
}
$vcDll = Test-Path (Join-Path $env:SystemRoot 'System32\vcruntime140.dll')
if ($vc) { Result OK 'Visual C++ 2015-2022 Redistributable (x64)' $vc }
elseif ($vcDll) { Result OK 'Visual C++ runtime (x64)' 'vcruntime140.dll present' }
else { Result MISSING 'Visual C++ 2015-2022 Redistributable (x64)' 'not installed' 'install https://aka.ms/vs/17/release/vc_redist.x64.exe' }

# default browser: Help > User manual and web mode open it
$prog = RegValue 'HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\http\UserChoice' 'ProgId'
if ($prog) { Result OK 'Default web browser' $prog } else { Result WARN 'Default web browser' 'none set' 'choose one in Settings > Apps > Default apps (Help > User manual opens the PDF there)' }


# ------------------------------------------------------------------------- Vision Studio
Section 'Vision Studio files'
Say ('  folder: ' + $vsDir)
$exe = Join-Path $vsDir 'VisionStudio.exe'
if (Test-Path -LiteralPath $exe) {
    $fv = (Get-Item -LiteralPath $exe).VersionInfo.ProductVersion
    Result OK 'VisionStudio.exe' $(if ($fv) { "version $fv" } else { '' })
} else { Result $(if ($Dev) { 'WARN' } else { 'MISSING' }) 'VisionStudio.exe' "not in $vsDir" 'unzip VisionStudio-portable next to this script, or pass its folder: check-bench.cmd "D:\...\VisionStudio"' }
if ($ini) { Result OK 'Settings file' $ini } else { Result MISSING 'Settings file (VisionStudio.ini)' "not in $vsDir" 'keep VisionStudio.ini next to VisionStudio.exe' }
$manualCount = 0

if ($ini) {
    Section 'Folders in the settings file'
    $iniDir = Split-Path -Parent $ini
    function Resolve([string]$p) {
        $p = [Environment]::ExpandEnvironmentVariables($p)
        if ([IO.Path]::IsPathRooted($p)) { return [IO.Path]::GetFullPath($p) }
        return [IO.Path]::GetFullPath((Join-Path $iniDir $p))
    }
    Result INFO 'Mode' $mode
    $folders = @(
        @{ key = 'app.project_dir';    def = 'configurations/project_configuration';  what = 'Project configurations';  files = '*.json';   write = $true;  need = $true },
        @{ key = 'app.tester_dir';     def = 'configurations/tester_configuration';   what = 'Tester configurations';   files = '*.json';   write = $true;  need = $true },
        @{ key = 'app.sequence_dir';   def = 'configurations/sequence_configuration'; what = 'Test sequences';          files = '*.json';   write = $true;  need = $false },
        @{ key = 'app.bitfile_dir';    def = 'configurations/fpga_bitfile';           what = 'FPGA bit files';          files = '*.lvbitx'; write = $false; need = $true },
        @{ key = 'app.datalogger_dir'; def = 'configurations/datalogger_configuration'; what = 'Datalogger files';        files = '*.json';   write = $false; need = $true },
        @{ key = 'app.i2c_dir';        def = 'configurations/i2c_configuration';      what = 'I2C command files';       files = '*.txt';    write = $false; need = $true },
        @{ key = 'app.manual_dir';     def = 'manual';                                      what = 'User manuals';            files = '*.pdf';    write = $false; need = $false }
    )
    foreach ($f in $folders) {
        $path = Resolve (Setting $f.key $f.def)
        $label = $f.what + ' (' + $f.key.Split('.')[1] + ')'
        if (-not (Test-Path -LiteralPath $path -PathType Container)) {
            if ($f.need) { Result MISSING $label "folder not found: $path" "create it or set $($f.key.Split('.')[1]) under [app] in $([IO.Path]::GetFileName($ini))" }
            else { Result WARN $label "folder not found: $path" 'copy the manual folder from the VisionStudio-portable zip next to the program' }
            continue
        }
        $n = @(Get-ChildItem -LiteralPath $path -Filter $f.files -File -ErrorAction SilentlyContinue).Count
        if ($f.key -eq 'app.manual_dir') { $manualCount = $n }
        $detail = "$path ($n $($f.files))"
        if ($f.write) {
            $probe = Join-Path $path ('.vision-studio-write-test-' + [guid]::NewGuid().ToString('N') + '.tmp')
            try { [IO.File]::WriteAllText($probe, 'x'); Remove-Item -LiteralPath $probe -Force; $detail += ', writable' }
            catch { Result MISSING $label "$path is not writable" 'Save writes here: give this user write access, or choose another folder'; continue }
        }
        if ($n -eq 0 -and $f.files -ne '*.json') { Result WARN $label "$path has no $($f.files) files" '' }
        else { Result OK $label $detail }
    }
    if ($manualCount -gt 0 -and $manualCount -lt 5) { Result WARN 'User manuals' "$manualCount of 5 PDFs" 'copy all PDFs from the VisionStudio-portable zip' }
    $ui = Resolve (Setting 'app.ui_config' 'ui_config.json')
    if (Test-Path -LiteralPath $ui) {
        try { $null = [IO.File]::ReadAllText($ui) | ConvertFrom-Json; Result OK 'Dropdown lists (ui_config)' $ui }
        catch { Result MISSING 'Dropdown lists (ui_config)' "$ui is not valid JSON" 'restore ui_config.json from the VisionStudio-portable zip' }
    } else { Result WARN 'Dropdown lists (ui_config)' "$ui not found (built-in defaults are used)" 'copy ui_config.json from the VisionStudio-portable zip' }

    # ---------------------------------------------------------------------- network
    Section 'Network'
    if ($mode -eq 'web') {
        $port = [int](Setting 'web.port' '8080')
        $busy = $null
        try { $busy = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction Stop | Select-Object -First 1 } catch { }
        if ($busy) {
            $proc = (Get-Process -Id $busy.OwningProcess -ErrorAction SilentlyContinue).ProcessName
            if ($proc -match 'VisionStudio') { Result OK "Web port $port" 'Vision Studio is already running on it' }
            else { Result MISSING "Web port $port" "already used by $proc" 'close that program or change [web] port' }
        } else { Result OK "Web port $port" 'free' }
    }
    # NATS: the vision backend (Start, Run mode)
    $url = Setting 'nats.url' 'nats://127.0.0.1:4222'
    $timeout = [int](Setting 'nats.timeout_ms' '5000')
    $reached = $false
    foreach ($server in ($url -split ',')) {
        $s = $server.Trim() -replace '^(nats|tls|ws|wss)://', ''
        if ($s -match '@') { $s = $s.Substring($s.LastIndexOf('@') + 1) }
        $s = $s.TrimEnd('/')
        $hostName = $s; $port = 4222
        if ($s -match '^(.*):(\d+)$') { $hostName = $Matches[1]; $port = [int]$Matches[2] }
        $client = New-Object Net.Sockets.TcpClient
        try {
            $ar = $client.BeginConnect($hostName, $port, $null, $null)
            if ($ar.AsyncWaitHandle.WaitOne([Math]::Min($timeout, 4000)) -and $client.Connected) {
                $client.EndConnect($ar)
                $stream = $client.GetStream(); $stream.ReadTimeout = 2000
                $buf = New-Object byte[] 512
                $n = 0; try { $n = $stream.Read($buf, 0, $buf.Length) } catch { }
                $hello = [Text.Encoding]::ASCII.GetString($buf, 0, $n)
                if ($hello.StartsWith('INFO')) {
                    $ver = [regex]::Match($hello, '"version":"([^"]+)"').Groups[1].Value
                    Result OK "NATS server $hostName`:$port" $(if ($ver) { "answers (NATS $ver)" } else { 'answers' })
                } else { Result WARN "NATS server $hostName`:$port" 'port is open but it did not greet like a NATS server' 'check [nats] url' }
                $reached = $true
            } else { Result WARN "NATS server $hostName`:$port" 'not reachable' 'start the vision backend / NATS server, or check [nats] url and the firewall (Start and Run mode need it)' }
        } catch { Result WARN "NATS server $hostName`:$port" $_.Exception.Message 'check [nats] url' }
        finally { $client.Close() }
        if ($reached) { break }
    }
    # [Topic Name] topic: first word of every NATS topic (xyz.channel.connect)
    $topic = Setting 'topic name.topic' 'vision'
    if ($topic -match '^[A-Za-z0-9_-]{1,64}$') { Result OK 'NATS topics' "$topic.loadTesterConfig, $topic.channel.connect, ..." }
    else { Result MISSING 'NATS topics' "[Topic Name] topic = $topic is not valid" 'use one word of letters, digits, - or _ (Vision Studio falls back to vision)' }
}

# ----------------------------------------------------------------------- development tools
if ($Dev) {
    Section 'Development tools (build Vision Studio from source)'
    CheckVersion 'Git' 'git' @('--version') ([version]'2.0') 'winget install Git.Git' | Out-Null
    CheckVersion 'Node.js (18 or newer)' 'node' @('--version') ([version]'18.0') 'winget install OpenJS.NodeJS.LTS' | Out-Null
    CheckVersion 'npm' 'npm.cmd' @('--version') ([version]'8.0') 'comes with Node.js' | Out-Null
    CheckVersion 'rustup' 'rustup' @('--version') $null 'winget install Rustlang.Rustup' | Out-Null
    CheckVersion 'Rust compiler (1.90 or newer)' 'rustc' @('--version') ([version]'1.90') 'rustup update stable' | Out-Null
    CheckVersion 'Cargo' 'cargo' @('--version') $null 'comes with rustup' | Out-Null
    if (Cmd 'rustup') {
        $tc = FirstLine 'rustup' @('default')
        if ($tc -match 'msvc') { Result OK 'Rust toolchain' $tc } else { Result MISSING 'Rust toolchain' "$tc (need the MSVC toolchain)" 'rustup default stable-msvc' }
        $clippy = FirstLine 'cargo' @('clippy', '--version')
        if ($clippy -match 'clippy') { Result OK 'clippy (regression tests)' $clippy } else { Result WARN 'clippy (regression tests)' 'not installed' 'rustup component add clippy' }
    }
    # MSVC C++ build tools + Windows SDK
    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
    $vs = $null
    if (Test-Path -LiteralPath $vswhere) {
        $vs = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property displayName 2>$null | Select-Object -First 1
    }
    if ($vs) { Result OK 'Visual Studio C++ build tools' $vs }
    else { Result MISSING 'Visual Studio C++ build tools' 'MSVC x64 compiler not found' 'winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"' }
    $kits = RegValue 'HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots' 'KitsRoot10'
    $sdk = $null
    if ($kits -and (Test-Path -LiteralPath (Join-Path $kits 'Include'))) {
        $sdk = Get-ChildItem -LiteralPath (Join-Path $kits 'Include') -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^10\.' } | Sort-Object Name | Select-Object -Last 1
    }
    if ($sdk) { Result OK 'Windows 10/11 SDK' $sdk.Name } else { Result MISSING 'Windows 10/11 SDK' 'not found' 'part of the C++ build tools workload above (Windows 11 SDK)' }

    Section 'Test tools (regression tests)'
    $py = $null
    foreach ($c in @('python', 'py')) { if (Cmd $c) { $t = FirstLine $c @('--version'); if ($t -match 'Python 3') { $py = $c; break } } }
    if ($py) {
        $pv = VersionOf (FirstLine $py @('--version'))
        if ($pv -ge [version]'3.10') { Result OK 'Python (3.10 or newer)' "Python $pv ($py)" } else { Result WARN 'Python (3.10 or newer)' "Python $pv" 'winget install Python.Python.3.12' }
        foreach ($m in @('playwright', 'jsonschema')) {
            & $py -c "import $m" 2>$null
            if ($LASTEXITCODE -eq 0) { Result OK "Python package $m" } else { Result WARN "Python package $m" 'not installed' "$py -m pip install playwright jsonschema" }
        }
        $pwDir = Join-Path $env:LOCALAPPDATA 'ms-playwright'
        if (Test-Path -LiteralPath $pwDir) { $chrom = Get-ChildItem -LiteralPath $pwDir -Directory -Filter 'chromium*' -ErrorAction SilentlyContinue | Select-Object -First 1 }
        else { $chrom = $null }
        if ($chrom) { Result OK 'Playwright Chromium' $chrom.Name } else { Result WARN 'Playwright Chromium' 'not installed' "$py -m playwright install chromium" }
        foreach ($m in @('markdown', 'pypdf', 'PIL')) {
            & $py -c "import $m" 2>$null
            if ($LASTEXITCODE -eq 0) { Result OK "Python package $m (manual build)" } else { Result INFO "Python package $m (manual build)" "not installed - only needed to rebuild the user manual PDFs: $py -m pip install markdown pypdf Pillow" }
        }
    } else { Result WARN 'Python 3' 'not found (needed for the regression tests)' 'winget install Python.Python.3.12' }
    if (Cmd 'pdftotext') { Result OK 'pdftotext (manual build)' (FirstLine 'pdftotext' @('-v')) }
    else { Result INFO 'pdftotext (manual build)' 'not installed - only needed to rebuild the user manual PDFs (Poppler for Windows)' }
}

# ------------------------------------------------------------------------------- summary
Section 'Summary'
if ($script:Missing -eq 0 -and $script:Warnings -eq 0) { Say '  Everything Vision Studio needs is in place.' 'Green' }
elseif ($script:Missing -eq 0) { Say ("  Ready, with $($script:Warnings) warning(s) - see the [WARN] lines.") 'Yellow' }
else { Say ("  $($script:Missing) required item(s) missing, $($script:Warnings) warning(s) - see the fix lines above.") 'Red' }
$reportPath = Join-Path $ScriptDir ('check-bench-report-' + $env:COMPUTERNAME + '.txt')
try { [IO.File]::WriteAllLines($reportPath, [string[]]$Report); Say ('  Report: ' + $reportPath) }
catch { Say ('  (could not write the report next to the script: ' + $_.Exception.Message + ')') 'DarkYellow' }
if ($script:Missing -gt 0) { exit 1 } else { exit 0 }
