# Rey Windows helper.
# Line-delimited JSON over stdin/stdout. One request per line, one response per line.
# Uses only components that ship with Windows (PowerShell 5.1, System.Speech, user32).
# Never executes text it receives; text is only spoken, recognised or pasted from the clipboard.

$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding $false
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8

Add-Type -AssemblyName System.Speech
Add-Type -AssemblyName System.Windows.Forms

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Text;
using System.Runtime.InteropServices;
public static class SbUser32 {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int max);
    [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
}

// Synthetic input for "Do it for me". Every event carries MARKER in dwExtraInfo.
// Typing stops immediately if the user presses Escape.
public static class ReyInput {
    public static readonly IntPtr MARKER = new IntPtr(0x52455901);
    [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
    [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
    [StructLayout(LayoutKind.Explicit)] public struct InputUnion { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
    [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion U; }
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vKey);

    const uint MOUSE = 0, KEYBOARD = 1;
    const uint MOVE = 0x1, LEFTDOWN = 0x2, LEFTUP = 0x4, RIGHTDOWN = 0x8, RIGHTUP = 0x10, WHEEL = 0x800;
    const uint KEYUP = 0x2, UNICODE = 0x4;

    static uint Send(params INPUT[] inputs) { return SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT))); }
    static INPUT Mouse(uint flags, uint data) { var i = new INPUT { type = MOUSE }; i.U.mi = new MOUSEINPUT { dwFlags = flags, mouseData = data, dwExtraInfo = MARKER }; return i; }
    static INPUT Key(ushort vk, ushort scan, uint flags) { var i = new INPUT { type = KEYBOARD }; i.U.ki = new KEYBDINPUT { wVk = vk, wScan = scan, dwFlags = flags, dwExtraInfo = MARKER }; return i; }
    public static bool EscapeHeld() { return (GetAsyncKeyState(0x1B) & 0x8000) != 0; }

    public static int[] Cursor() { POINT p; GetCursorPos(out p); return new int[] { p.X, p.Y }; }

    /// Puts the pointer at x,y and sends a real (zero-distance) mouse move, as a hand would:
    /// SetCursorPos alone doesn't reach low-level mouse hooks, so hover effects never see it.
    public static bool Move(int x, int y) {
        if (!SetCursorPos(x, y)) return false;
        return Send(Mouse(MOVE, 0)) == 1;
    }

    public static bool Click(int x, int y, string button, int count) {
        if (!SetCursorPos(x, y)) return false;
        System.Threading.Thread.Sleep(40);
        bool right = button == "right";
        for (int c = 0; c < count; c++) {
            if (Send(Mouse(right ? RIGHTDOWN : LEFTDOWN, 0), Mouse(right ? RIGHTUP : LEFTUP, 0)) != 2) return false;
            System.Threading.Thread.Sleep(60);
        }
        return true;
    }

    public static bool Drag(int x1, int y1, int x2, int y2) {
        if (!SetCursorPos(x1, y1)) return false;
        System.Threading.Thread.Sleep(40);
        if (Send(Mouse(LEFTDOWN, 0)) != 1) return false;
        const int steps = 20;
        for (int i = 1; i <= steps; i++) {
            SetCursorPos(x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps);
            System.Threading.Thread.Sleep(12);
        }
        return Send(Mouse(LEFTUP, 0)) == 1;
    }

    public static bool Scroll(int x, int y, int notches) {
        if (!SetCursorPos(x, y)) return false;
        return Send(Mouse(WHEEL, unchecked((uint)(notches * 120)))) == 1;
    }

    /// Returns number of UTF-16 units typed; stops early if Escape is held.
    public static int TypeText(string text) {
        int typed = 0;
        foreach (char ch in text) {
            if (EscapeHeld()) break;
            if (Send(Key(0, ch, UNICODE), Key(0, ch, UNICODE | KEYUP)) != 2) break;
            typed++;
            if (typed % 8 == 0) System.Threading.Thread.Sleep(8);
        }
        return typed;
    }

    public static bool Keys(int[] vks) {
        var down = new List<INPUT>(); var up = new List<INPUT>();
        foreach (int vk in vks) down.Add(Key((ushort)vk, 0, 0));
        for (int i = vks.Length - 1; i >= 0; i--) up.Add(Key((ushort)vks[i], 0, KEYUP));
        down.AddRange(up);
        return Send(down.ToArray()) == (uint)down.Count;
    }
}

// Push-to-talk key watcher: reports when a single key is HELD on its own and released.
// Using the key as part of a shortcut (e.g. Right Ctrl + C) never triggers talking.
public static class ReyKeys {
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vKey);
    static bool Down(int vk) { return (GetAsyncKeyState(vk) & 0x8000) != 0; }
    static bool OtherKeyDown(int vk) {
        for (int k = 0x01; k <= 0xFE; k++) { // includes mouse buttons: Ctrl+click is not talking
            if (k == 0x07 || k == vk || k == 0x10 || k == 0x11 || k == 0x12) continue; // generic Shift/Ctrl/Alt mirror the specific keys
            if ((vk == 0xA3 || vk == 0xA2) && (k == 0xA2 || k == 0xA3)) continue;
            if ((vk == 0xA1 || vk == 0xA0) && (k == 0xA0 || k == 0xA1)) continue;
            if (Down(k)) return true;
        }
        return false;
    }
    static void Emit(string ev) { Console.Out.WriteLine("{\"event\":\"" + ev + "\"}"); Console.Out.Flush(); }

    /// Blocks forever. Emits "arm" the instant the key goes down alone (so the mic can open before
    /// the first word), "down" once it has been held alone for holdMs, then "up" on release.
    /// "disarm" = released or joined by another key before "down" (a tap or a shortcut);
    /// "cancel" = another key joined while talking (the user is typing a shortcut).
    public static void Watch(int vk, int holdMs) {
        bool pressed = false, talking = false, spoiled = false;
        // Real elapsed time: Sleep(15) really sleeps 15-31 ms, so counting loops held ~250 ms.
        var held = new System.Diagnostics.Stopwatch();
        while (true) {
            bool d = Down(vk);
            if (d) {
                if (!pressed) { pressed = true; talking = false; spoiled = OtherKeyDown(vk); held.Restart(); if (!spoiled) Emit("arm"); }
                if (!spoiled && OtherKeyDown(vk)) { spoiled = true; if (talking) { Emit("cancel"); talking = false; } else Emit("disarm"); }
                if (!talking && !spoiled && held.ElapsedMilliseconds >= holdMs) { talking = true; Emit("down"); }
            } else if (pressed) {
                pressed = false;
                if (talking) Emit("up"); else if (!spoiled) Emit("disarm");
                talking = false;
            }
            System.Threading.Thread.Sleep(15);
        }
    }
}
'@

# Per-monitor DPI awareness so coordinates are real screen pixels on scaled displays.
[void][SbUser32]::SetProcessDpiAwarenessContext([IntPtr](-4))

$script:synth = $null

function Write-Response($obj) {
    [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress -Depth 5))
    [Console]::Out.Flush()
}

function Get-Foreground {
    $h = [SbUser32]::GetForegroundWindow()
    [uint32]$procId = 0
    [void][SbUser32]::GetWindowThreadProcessId($h, [ref]$procId)
    $sb = New-Object System.Text.StringBuilder 512
    [void][SbUser32]::GetWindowText($h, $sb, 512)
    $name = ''
    try { $name = (Get-Process -Id $procId).ProcessName } catch { }
    return @{ hwnd = $h.ToInt64().ToString(); pid = $procId; title = $sb.ToString(); process = $name }
}

function Wait-ModifiersReleased([int]$timeoutMs) {
    # VK_SHIFT, VK_CONTROL, VK_MENU (Alt), VK_LWIN, VK_RWIN
    $keys = 0x10, 0x11, 0x12, 0x5B, 0x5C
    $sw = [Diagnostics.Stopwatch]::StartNew()
    while ($sw.ElapsedMilliseconds -lt $timeoutMs) {
        $held = $false
        foreach ($k in $keys) { if (([SbUser32]::GetAsyncKeyState($k) -band 0x8000) -ne 0) { $held = $true } }
        if (-not $held) { return $true }
        Start-Sleep -Milliseconds 30
    }
    return $false
}

function Invoke-Paste($req) {
    if (-not (Wait-ModifiersReleased 3000)) { return @{ ok = $false; reason = 'modifier-keys-held' } }
    $fg = Get-Foreground
    if ($req.hwnd -and $fg.hwnd -ne [string]$req.hwnd) { return @{ ok = $false; reason = 'focus-changed'; foreground = $fg } }
    [System.Windows.Forms.SendKeys]::SendWait('^v')
    return @{ ok = $true }
}

function Invoke-Speak($req) {
    if ($null -eq $script:synth) {
        $script:synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
        $script:synth.SetOutputToDefaultAudioDevice()
    }
    if ($req.voice) { try { $script:synth.SelectVoice([string]$req.voice) } catch { } }
    $rate = 0
    if ($null -ne $req.rate) { $rate = [Math]::Max(-10, [Math]::Min(10, [int]$req.rate)) }
    $script:synth.Rate = $rate
    $script:synth.Speak([string]$req.text)
    return @{ ok = $true }
}

function Invoke-Recognize($req) {
    $path = [string]$req.path
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { return @{ ok = $false; reason = 'missing-audio' } }
    $engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine
    try {
        $engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
        $engine.SetInputToWaveFile($path)
        $parts = New-Object System.Collections.Generic.List[string]
        while ($true) {
            try { $res = $engine.Recognize() } catch [System.InvalidOperationException] { break }
            if ($null -eq $res) { break }
            if ($res.Text) { $parts.Add($res.Text) }
        }
        return @{ ok = $true; text = ($parts -join ' ') }
    } finally {
        $engine.Dispose()
    }
}

function Get-Voices {
    $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
    try { return @{ ok = $true; voices = @($s.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { $_.VoiceInfo.Name }) } }
    finally { $s.Dispose() }
}

Write-Response @{ event = 'ready' }

while ($true) {
    $line = [Console]::In.ReadLine()
    if ($null -eq $line) { break }
    if ($line.Length -eq 0) { continue }
    $id = $null
    try {
        $req = $line | ConvertFrom-Json
        $id = $req.id
        switch ([string]$req.cmd) {
            'ping'       { $out = @{ ok = $true } }
            'foreground' { $out = @{ ok = $true; window = (Get-Foreground) } }
            'paste'      { $out = Invoke-Paste $req }
            'speak'      { $out = Invoke-Speak $req }
            'recognize'  { $out = Invoke-Recognize $req }
            'voices'     { $out = Get-Voices }
            'cursor'     { $c = [ReyInput]::Cursor(); $out = @{ ok = $true; x = $c[0]; y = $c[1]; escape = [ReyInput]::EscapeHeld() } }
            'click'      { $out = @{ ok = [ReyInput]::Click([int]$req.x, [int]$req.y, [string]$req.button, [Math]::Max(1, [Math]::Min(2, [int]$req.count))) } }
            'watchKeys'  { Write-Response @{ id = $req.id; ok = $true }; [ReyKeys]::Watch([int]$req.vk, [Math]::Max(80, [Math]::Min(1000, [int]$req.holdMs))) }
            'move'       { $out = @{ ok = [ReyInput]::Move([int]$req.x, [int]$req.y) } }
            'drag'       { $out = @{ ok = [ReyInput]::Drag([int]$req.x, [int]$req.y, [int]$req.x2, [int]$req.y2) } }
            'scroll'     { $out = @{ ok = [ReyInput]::Scroll([int]$req.x, [int]$req.y, [Math]::Max(-15, [Math]::Min(15, [int]$req.notches))) } }
            'type'       { $t = [string]$req.text; $n = [ReyInput]::TypeText($t); $out = @{ ok = ($n -eq $t.Length); typed = $n; interrupted = ($n -lt $t.Length) } }
            'keys'       { $out = @{ ok = [ReyInput]::Keys([int[]]@($req.vks)) } }
            default      { $out = @{ ok = $false; reason = 'unknown-command' } }
        }
    } catch {
        $out = @{ ok = $false; reason = 'helper-error'; message = $_.Exception.Message }
    }
    $out.id = $id
    Write-Response $out
}
