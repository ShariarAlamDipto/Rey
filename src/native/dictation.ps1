# Rey push-to-talk dictation using Windows online speech recognition (the engine behind
# Win+H voice typing). Windows captures the microphone itself; Rey only starts/stops it.
# Requires Settings > Privacy & security > Speech > "Online speech recognition" = On.
# Protocol: JSON lines. In: {"cmd":"start"|"stop"|"cancel"|"status"}.
# Out: {"event":"ready"}, {"event":"phrase","text"}, {"event":"final","text"}, {"event":"error","reason","message"}.

$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding $false
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
# Console.In.ReadLineAsync() is synchronous in .NET Framework (it blocks until a line arrives),
# which froze this loop and delayed results until the next command. Read on a real thread.
Add-Type -TypeDefinition @'
using System;
using System.Threading.Tasks;
public static class ReyStdin {
    public static Task<string> Next() { return Task.Run(() => Console.In.ReadLine()); }
}
'@
[void][Windows.Media.SpeechRecognition.SpeechRecognizer, Windows.Media.SpeechRecognition, ContentType = WindowsRuntime]
$ext = [System.WindowsRuntimeSystemExtensions].GetMethods()
$asTaskOp = ($ext | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
$asTaskAction = ($ext | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' })[0]
$resultType = [Windows.Media.SpeechRecognition.SpeechRecognitionResult]

function Emit($obj) {
    [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress))
    [Console]::Out.Flush()
}

function Reason($ex) {
    $m = ''
    $e = $ex
    while ($e) { if ($e.Message) { $m = $e.Message }; $e = $e.InnerException }
    if ($m -match 'privacy') { return @('privacy', 'Online speech recognition is turned off in Windows privacy settings.') }
    if ($m -match 'microphone|audio|capture|0x80045509') { return @('microphone', $m) }
    return @('engine', $m)
}

$recognizer = New-Object Windows.Media.SpeechRecognition.SpeechRecognizer
$compile = $asTaskOp.MakeGenericMethod([Windows.Media.SpeechRecognition.SpeechRecognitionCompilationResult]).Invoke($null, @($recognizer.CompileConstraintsAsync()))
$compile.Wait(15000) | Out-Null
$recognizer.Timeouts.InitialSilenceTimeout = [TimeSpan]::FromSeconds(30)
$recognizer.Timeouts.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(700)
$recognizer.Timeouts.BabbleTimeout = [TimeSpan]::FromSeconds(0)

$listening = $false
$stopping = $false
$recTask = $null
$phrases = New-Object System.Collections.Generic.List[string]

function Start-Phrase {
    $script:recTask = $asTaskOp.MakeGenericMethod($resultType).Invoke($null, @($recognizer.RecognizeAsync()))
}

function Finish {
    $text = ($phrases -join ' ').Trim()
    $phrases.Clear()
    $script:listening = $false
    $script:stopping = $false
    $script:recTask = $null
    Emit @{ event = 'final'; text = $text }
}

function Test-PrivacyAccepted {
    try { return ((Get-ItemProperty 'HKCU:\Software\Microsoft\Speech_OneCore\Settings\OnlineSpeechPrivacy' -ErrorAction Stop).HasAccepted -eq 1) }
    catch { return $false }
}

Emit @{ event = 'ready'; status = [string]$compile.Result.Status; privacy = (Test-PrivacyAccepted) }
$readTask = [ReyStdin]::Next()

while ($true) {
    # A phrase finished (the user paused, or we stopped it).
    if ($recTask -and $recTask.IsCompleted) {
        if ($recTask.IsFaulted) {
            $r = Reason $recTask.Exception
            $phrases.Clear(); $listening = $false; $stopping = $false; $recTask = $null
            Emit @{ event = 'error'; reason = $r[0]; message = $r[1] }
        } else {
            $res = if ($recTask.IsCanceled) { $null } else { $recTask.Result }
            if ($res -and $res.Text) { $phrases.Add($res.Text); Emit @{ event = 'phrase'; text = $res.Text } }
            if ($listening -and -not $stopping) {
                try { Start-Phrase } catch { Finish }
            } else { Finish }
        }
    }

    if ($readTask.Wait(25)) {
        $line = $readTask.Result
        if ($null -eq $line) { break }
        $readTask = [ReyStdin]::Next()
        try { $cmd = ($line | ConvertFrom-Json).cmd } catch { continue }
        switch ($cmd) {
            'status' { Emit @{ event = 'status'; ready = ($compile.Result.Status -eq 'Success'); privacy = (Test-PrivacyAccepted) } }
            'start' {
                if ($listening) { continue }
                $phrases.Clear(); $listening = $true; $stopping = $false
                try { Start-Phrase } catch { $r = Reason $_.Exception; $listening = $false; Emit @{ event = 'error'; reason = $r[0]; message = $r[1] } }
            }
            'stop' {
                if (-not $listening) { Emit @{ event = 'final'; text = '' }; continue }
                $stopping = $true
                # Ends the current phrase; RecognizeAsync then completes with what was heard.
                try { [void]$asTaskAction.Invoke($null, @($recognizer.StopRecognitionAsync())) } catch { }
            }
            'cancel' {
                $phrases.Clear(); $listening = $false; $stopping = $true
                try { [void]$asTaskAction.Invoke($null, @($recognizer.StopRecognitionAsync())) } catch { }
            }
        }
    }
}
