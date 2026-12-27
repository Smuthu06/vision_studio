# Speaks texts into WAV files with the voices installed in Windows (offline). Used by voice.py.
#   powershell -NoProfile -ExecutionPolicy Bypass -File speak_windows.ps1 <jobs.json>
# jobs.json: [{ "lang": "de", "text": "...", "file": "C:\\...\\x.wav" }, ...]   (UTF-8)
# Prints one JSON line per language: { "lang": "de", "voice": "Microsoft Katja" } ("voice": "" = none installed).
param([Parameter(Mandatory = $true)][string]$Jobs)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
$list = [IO.File]::ReadAllText($Jobs, [Text.Encoding]::UTF8) | ConvertFrom-Json

# exact language first (es-MX), then any voice of the same language (es-ES)
function Pick($voices, [string]$lang) {
  $v = $voices | Where-Object { $_.Lang -eq $lang } | Select-Object -First 1
  if (-not $v) { $two = $lang.Split('-')[0]; $us = $voices | Where-Object { $_.Lang -eq "$two-US" }; $v = @($us) + @($voices | Where-Object { $_.Lang.Split('-')[0] -eq $two }) | Where-Object { $_ } | Select-Object -First 1 }
  return $v
}

# Windows 10/11 voices (Settings > Time & language > Speech); older "desktop" voices as a second source
$modern = $null; $all = @()
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  [void][Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media, ContentType = WindowsRuntime]
  [void][Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
  function Await($op, [Type]$type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); [void]$t.Wait(-1); return $t.Result }
  $modern = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
  $all += [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | ForEach-Object { [pscustomobject]@{ Kind = 'modern'; Lang = $_.Language; Name = $_.DisplayName; Voice = $_ } }
} catch { $modern = $null; $all = @(); [Console]::Error.WriteLine("Windows 10/11 voices not usable: $($_.Exception.Message)") }
$desktop = $null
try {
  Add-Type -AssemblyName System.Speech
  $desktop = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $all += $desktop.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { [pscustomobject]@{ Kind = 'desktop'; Lang = $_.VoiceInfo.Culture.Name; Name = $_.VoiceInfo.Name; Voice = $_ } }
} catch { [Console]::Error.WriteLine("Desktop voices not usable: $($_.Exception.Message)") }

foreach ($g in ($list | Group-Object lang)) {
  $v = Pick $all $g.Name
  if ($v) {
    foreach ($j in $g.Group) {
      if ($v.Kind -eq 'modern') {
        $modern.Voice = $v.Voice
        $s = Await ($modern.SynthesizeTextToStreamAsync($j.text)) ([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])
        $r = New-Object Windows.Storage.Streams.DataReader ($s.GetInputStreamAt(0))
        [void](Await ($r.LoadAsync([uint32]$s.Size)) ([uint32]))
        $bytes = New-Object byte[] ([int]$s.Size)
        $r.ReadBytes($bytes)
        [IO.File]::WriteAllBytes($j.file, $bytes)
        $r.Dispose(); $s.Dispose()
      } else {
        $desktop.SelectVoice($v.Name)
        $desktop.SetOutputToWaveFile($j.file)
        $desktop.Speak($j.text)
        $desktop.SetOutputToNull()
      }
    }
  }
  [Console]::Out.WriteLine((@{ lang = $g.Name; voice = $(if ($v) { $v.Name } else { '' }) } | ConvertTo-Json -Compress))
}
