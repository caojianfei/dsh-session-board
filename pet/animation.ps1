#requires -Version 5.1
# Pure playback and mood rules for the Ragdoll desktop cat. Dot-source this file.
# No WPF types here: the same functions drive the live pet and the tests.

$script:PetAnimationSpecs = @{}

function Initialize-PetAnimations {
    # coding: 8 brisk key-tap frames (~2.6s total, ~75% of the loop) + 4 short
    # thinking frames (0.85s, paws resting) = 3.45s loop. Typing is ~3x thinking.
    $coding = @(300, 340, 300, 360, 310, 340, 300, 350, 210, 230, 220, 190)
    $waiting = @(150, 150, 150, 150, 150, 150, 150, 150, 150, 150, 150, 150)
    $sleeping = @(400, 400, 400, 400, 400, 400, 400, 400)
    $cheer = @(80, 110, 120, 120, 110, 110, 120, 130)
    # One-shot transition bridges between logical moods. Frame 0 equals the source
    # loop frame 0 and the last frame equals the target loop frame 0 (pixel-exact),
    # so entering at frame 0 and leaving into target frame 1 never pops.
    # Per-frame ms tuned to 80ms (first frame short so the switch feels immediate).
    $bridgeDurations8  = @(50, 80, 80, 80, 90, 90, 90, 80)
    $bridgeDurations9  = @(50, 80, 80, 80, 90, 90, 90, 110, 50)
    $bridgeDurations10 = @(50, 80, 80, 80, 90, 90, 90, 90, 90, 50)
    $bridgeDurations7  = @(50, 85, 85, 85, 90, 90, 65)
    $script:PetAnimationSpecs = @{
        coding   = @{ Frames = $coding.Count;   Durations = $coding;   Still = 2;  Sheet = 'coding';   Loop = $true }
        waiting  = @{ Frames = $waiting.Count;  Durations = $waiting;  Still = 0;  Sheet = 'waiting';  Loop = $true }
        sleeping = @{ Frames = $sleeping.Count; Durations = $sleeping; Still = 2;  Sheet = 'sleeping'; Loop = $true }
        cheer    = @{ Frames = $cheer.Count;    Durations = $cheer;    Still = 3;  Sheet = 'cheer';    Loop = $false }

        'coding-waiting'   = @{ Frames = $bridgeDurations8.Count;  Durations = $bridgeDurations8;  Still = 4; Sheet = 'coding-waiting';   Loop = $false; Bridge = $true; From = 'coding';   To = 'waiting';  NextFrame = 1 }
        'waiting-coding'   = @{ Frames = $bridgeDurations8.Count;  Durations = $bridgeDurations8;  Still = 4; Sheet = 'waiting-coding';   Loop = $false; Bridge = $true; From = 'waiting';   To = 'coding';   NextFrame = 1 }
        'coding-sleeping'  = @{ Frames = $bridgeDurations10.Count; Durations = $bridgeDurations10; Still = 6; Sheet = 'coding-sleeping';  Loop = $false; Bridge = $true; From = 'coding';   To = 'sleeping'; NextFrame = 1 }
        'sleeping-coding'  = @{ Frames = $bridgeDurations9.Count;  Durations = $bridgeDurations9;  Still = 4; Sheet = 'sleeping-coding';  Loop = $false; Bridge = $true; From = 'sleeping'; To = 'coding';   NextFrame = 1 }
        'waiting-sleeping' = @{ Frames = $bridgeDurations7.Count;  Durations = $bridgeDurations7;  Still = 4; Sheet = 'waiting-sleeping'; Loop = $false; Bridge = $true; From = 'waiting';   To = 'sleeping'; NextFrame = 1 }
        'sleeping-waiting' = @{ Frames = $bridgeDurations8.Count;  Durations = $bridgeDurations8;  Still = 4; Sheet = 'sleeping-waiting'; Loop = $false; Bridge = $true; From = 'sleeping'; To = 'waiting';  NextFrame = 1 }
    }
    foreach ($spec in $script:PetAnimationSpecs.Values) {
        $total = 0.0
        foreach ($ms in $spec.Durations) { $total += [double]$ms }
        $spec.Total = $total
    }
}
Initialize-PetAnimations

function Get-PetAnimationNames {
    # All sheets with frame PNGs and hit masks on disk.
    return @('coding', 'waiting', 'sleeping', 'cheer',
             'coding-waiting', 'waiting-coding', 'coding-sleeping',
             'sleeping-coding', 'waiting-sleeping', 'sleeping-waiting')
}

function Get-PetBridgeName([string]$From, [string]$To) {
    if ($From -eq $To -or [string]::IsNullOrEmpty($From) -or [string]::IsNullOrEmpty($To)) { return $null }
    if ($From -eq 'cheer' -or $To -eq 'cheer') { return $null }
    $key = "$From-$To"
    if ($script:PetAnimationSpecs.ContainsKey($key) -and $script:PetAnimationSpecs[$key].ContainsKey('Bridge')) { return $key }
    return $null
}

function Get-PetAnimationDuration([string]$Name) {
    if ($script:PetAnimationSpecs.ContainsKey($Name)) { return [double]$script:PetAnimationSpecs[$Name].Total }
    return [double]$script:PetAnimationSpecs.sleeping.Total
}

function Get-PetAnimationFrame([string]$Name, [double]$ElapsedMs, [bool]$Still = $false) {
    if (-not $script:PetAnimationSpecs.ContainsKey($Name)) { $Name = 'sleeping' }
    $spec = $script:PetAnimationSpecs[$Name]
    if ($Still) { return [int]$spec.Still }
    $total = [double]$spec.Total
    if ($ElapsedMs -lt 0) { $ElapsedMs = 0 }
    if ($spec.Loop) {
        $elapsed = $ElapsedMs % $total
    } else {
        if ($ElapsedMs -ge $total) { return [int]$spec.Frames - 1 }
        $elapsed = $ElapsedMs
    }
    $cursor = 0.0
    for ($i = 0; $i -lt $spec.Frames; $i++) {
        $cursor += [double]$spec.Durations[$i]
        if ($elapsed -lt $cursor) { return [int]$i }
    }
    return [int]$spec.Frames - 1
}

function Get-PetLogicalMode($Sessions) {
    $running = $false
    foreach ($session in @($Sessions)) {
        if ($null -eq $session) { continue }
        if ($session.status -eq 'waiting') { return 'waiting' }
        if ($session.status -eq 'running') { $running = $true }
    }
    if ($running) { return 'coding' }
    return 'sleeping'
}

function Get-PetSessionCounts($Sessions) {
    $running = 0
    $waiting = 0
    foreach ($session in @($Sessions)) {
        if ($null -eq $session) { continue }
        if ($session.status -eq 'waiting') { $waiting++ }
        elseif ($session.status -eq 'running') { $running++ }
    }
    return @{ Running = $running; Waiting = $waiting }
}

function Get-PetCheerMs { return 900.0 }

# Single-click reaction by current logical work state:
# Every state pops a speech bubble and never switches to cheer:
#   sleeping (idle) -> 'idle' sleep-talk bubble; coding -> 'busy'; waiting -> 'waiting'.
function Get-PetTapKind($Sessions) {
    $logical = Get-PetLogicalMode $Sessions
    if ($logical -eq 'waiting') { return 'waiting' }
    if ($logical -eq 'coding') { return 'busy' }
    return 'idle'
}

# Randomly pick a bubble line, avoiding an immediate repeat of the previous line.
function Select-PetBubbleText($Pool, [string]$Avoid = '') {
    $items = @($Pool | Where-Object { -not [string]::IsNullOrWhiteSpace([string]$_) } | ForEach-Object { [string]$_ })
    if ($items.Count -eq 0) { return '' }
    if ($items.Count -eq 1) { return $items[0] }
    for ($i = 0; $i -lt 10; $i++) {
        $pick = $items[(Get-Random -Minimum 0 -Maximum $items.Count)]
        if ($pick -ne $Avoid) { return $pick }
    }
    return $items[(Get-Random -Minimum 0 -Maximum $items.Count)]
}

function Get-PetElapsed([long]$StartedAt) {
    if ($StartedAt -le 0) { return '' }
    $s = [Math]::Max(0, [int](([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $StartedAt) / 1000))
    if ($s -lt 60) { return "${s}s" }
    $m = [Math]::Floor($s / 60)
    if ($m -lt 60) { return "${m}m" }
    return "$([Math]::Floor($m / 60))h $($m % 60)m"
}

# Pure mood state machine with transition bridges:
#   Mood keys: Logical, Foreground, CheerUntil, PlayStarted, Elapsed, Current,
#              Changed, BridgeFrom, BridgeTo, LastChangeMs, [Still].
# Rules:
#   - A mood switch to $logical starts (or redirects to) the matching bridge
#     "<base>-<logical>". The bridge plays once; at completion Current becomes
#     $logical and its loop starts at frame NextFrame (1), right after the
#     bridge's final frame (which is loop frame 0).
#   - Rapid reversals redirect cleanly from the bridge's target pose without
#     queuing stale bridges; a tiny 90ms debounce on brand-new reversals is
#     unnecessary because bridge frame 0 of the return bridge is the current
#     loop's frame 0, so reversal snaps straight to source frame 0 cleanly.
#   - Cheer (foreground) preempts any bridge/loop and, when cheer finishes,
#     bridges from the current settled mood to the latest Logical.

function Update-PetMood($Mood, $Sessions, [double]$NowMs, [double]$CheerMs = 900, [bool]$Still = $false) {
    $logical = Get-PetLogicalMode $Sessions
    $Mood.Logical = $logical
    if (-not $Mood.ContainsKey('BridgeFrom')) { $Mood.BridgeFrom = $null }
    if (-not $Mood.ContainsKey('BridgeTo')) { $Mood.BridgeTo = $null }
    $Mood.Changed = $false
    $enableBridge = (-not $Still)

    # 1) Foreground cheer (or just-finished cheer).
    if ($Mood.Foreground -eq 'cheer') {
        if ($NowMs -lt $Mood.CheerUntil) {
            $Mood.Current = 'cheer'
            $Mood.Elapsed = [Math]::Max(0.0, $NowMs - $Mood.PlayStarted)
            return $Mood
        }
        # Cheer ended: clear foreground, land on the pre-cheer base pose first.
        $afterBase = if ($Mood.BridgeFrom -in @('coding', 'waiting', 'sleeping')) { $Mood.BridgeFrom } elseif ($logical -in @('coding', 'waiting', 'sleeping')) { $logical } else { 'sleeping' }
        $Mood.Foreground = $null
        $Mood.CheerUntil = 0.0
        $Mood.BridgeFrom = $null
        $Mood.BridgeTo = $null
        if ($afterBase -ne $Mood.Current) { $Mood.Changed = $true }
        $Mood.Current = $afterBase
        $Mood.PlayStarted = $NowMs
        $Mood.Elapsed = 0.0
        # Fall through so a mood change that happened during cheer starts its bridge now.
    }

    # 2) Currently playing a transition bridge.
    if ($null -ne $Mood.BridgeTo -and $script:PetAnimationSpecs.ContainsKey([string]$Mood.Current) -and $script:PetAnimationSpecs[[string]$Mood.Current].ContainsKey('Bridge')) {
        $bName = [string]$Mood.Current
        $bTotal = [double]$script:PetAnimationSpecs[$bName].Total
        $bElapsed = [Math]::Max(0.0, $NowMs - $Mood.PlayStarted)
        if ($logical -eq $Mood.BridgeTo) {
            if ($bElapsed -lt $bTotal) {
                $Mood.Elapsed = $bElapsed
                return $Mood
            }
            # Bridge finished: its final frame IS target loop frame 0, so start
            # the target loop at frame 1's deadline (no repeated frame 0).
            $landed = [string]$Mood.BridgeTo
            $Mood.BridgeFrom = $null
            $Mood.BridgeTo = $null
            $Mood.Current = $landed
            $Mood.PlayStarted = $NowMs - [double]$script:PetAnimationSpecs[$landed].Durations[0]
            $Mood.Elapsed = [double]$script:PetAnimationSpecs[$landed].Durations[0]
            $Mood.Changed = $true
            return $Mood
        }

        # Target changed mid-bridge: redirect without queuing stale bridges.
        # Early (<160ms) reversals restart from the bridge's source pose (cat has
        # barely moved); later reversals start from the bridge's destination pose.
        $origin = if ($bElapsed -lt 160.0) { [string]$Mood.BridgeFrom } else { [string]$Mood.BridgeTo }
        $nb = if ($enableBridge) { Get-PetBridgeName $origin $logical } else { $null }
        if ($null -ne $nb) {
            $Mood.BridgeFrom = $origin
            $Mood.BridgeTo = $logical
            $Mood.Current = $nb
        } else {
            $Mood.BridgeFrom = $null
            $Mood.BridgeTo = $null
            $Mood.Current = $logical
            $Mood.PlayStarted = $NowMs
        }
        if ($null -ne $nb) { $Mood.PlayStarted = $NowMs }
        $Mood.Elapsed = 0.0
        $Mood.Changed = $true
        return $Mood
    }

    # 3) Settled loop (or fresh initialization with empty Current).
    $Mood.BridgeFrom = $null
    $Mood.BridgeTo = $null
    $cur = [string]$Mood.Current
    if ($cur -ne $logical) {
        $bridge = if ($enableBridge -and $cur -in @('coding', 'waiting', 'sleeping')) { Get-PetBridgeName $cur $logical } else { $null }
        if ($null -ne $bridge) {
            $Mood.BridgeFrom = $cur
            $Mood.BridgeTo = $logical
            $Mood.Current = $bridge
        } else {
            $Mood.Current = $logical
        }
        $Mood.PlayStarted = $NowMs
        $Mood.Elapsed = 0.0
        $Mood.Changed = $true
        return $Mood
    }

    # Same settled loop: keep PlayStarted untouched so loop phase never resets on snapshots.
    $Mood.Elapsed = [Math]::Max(0.0, $NowMs - $Mood.PlayStarted)
    return $Mood
}

function Start-PetCheer($Mood, [double]$NowMs, [double]$CheerMs = 900) {
    # Remember a clean base mood so post-cheer transition starts sensibly.
    $base = if ($null -ne $Mood.BridgeTo) { $Mood.BridgeTo } elseif ($Mood.Current -in @('coding', 'waiting', 'sleeping')) { $Mood.Current } else { $Mood.Logical }
    $Mood.BridgeFrom = $base
    $Mood.BridgeTo = $null
    $Mood.Foreground = 'cheer'
    $Mood.CheerUntil = $NowMs + $CheerMs
    $Mood.PlayStarted = $NowMs
    $Mood.Current = 'cheer'
    $Mood.Elapsed = 0.0
    $Mood.Changed = $true
    return $Mood
}
