#requires -Version 5.1
# Pure-logic regression checks. Run under Windows PowerShell 5.1:
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File pet/tests/animation.tests.ps1
. (Join-Path $PSScriptRoot '..\animation.ps1')
. (Join-Path $PSScriptRoot '..\interaction.ps1')
. (Join-Path $PSScriptRoot '..\strings.ps1')
function Assert-True([bool]$Condition, [string]$What) { if (-not $Condition) { throw "FAIL: $What" } }

$sampleRunning = @(
    [pscustomobject]@{ id = 'r1'; status = 'running'; title = 'preview'; startedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - 252000 },
    [pscustomobject]@{ id = 'r2'; status = 'running'; title = 'second'; startedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - 120000 }
)
$sampleWaiting = @([pscustomobject]@{ id = 'w1'; status = 'waiting'; title = 'preview'; detail = 'Approve Bash: pnpm test' })
$sampleIdle = [pscustomobject]@{ id = 'i1'; status = 'idle' }
$sampleFailed = [pscustomobject]@{ id = 'f1'; status = 'failed' }

Assert-True ((Get-PetLogicalMode @()) -eq 'sleeping') 'no sessions sleeps'
Assert-True ((Get-PetLogicalMode $sampleWaiting) -eq 'waiting') 'waiting wins'
Assert-True ((Get-PetLogicalMode $sampleRunning) -eq 'coding') 'running works'
Assert-True ((Get-PetLogicalMode @($sampleRunning + $sampleWaiting)) -eq 'waiting') 'waiting wins over running'
Assert-True ((Get-PetLogicalMode @($sampleIdle, $sampleFailed)) -eq 'sleeping') 'idle and failed alone sleep'
$counts = Get-PetSessionCounts (@($sampleRunning) + $sampleWaiting + @($sampleIdle, $sampleFailed))
Assert-True ($counts.Running -eq 2 -and $counts.Waiting -eq 1) 'idle/failed not counted as active'

# 1) Still mode (Windows ClientAreaAnimation off): snaps immediately, never bridges.
$mood = @{ Logical = ''; Foreground = $null; CheerUntil = 0.0; PlayStarted = 0.0; Elapsed = 0.0; Current = ''; Changed = $false }
$mood = Update-PetMood $mood $sampleRunning 100 (Get-PetCheerMs) $true
Assert-True ($mood.Current -eq 'coding' -and $mood.Elapsed -eq 0) 'coding from start (still)'
$mood = Update-PetMood $mood $sampleRunning 555 (Get-PetCheerMs) $true
Assert-True ($mood.Elapsed -eq 455) 'same mode elapsed advances monotonically'
$mood = Start-PetCheer $mood 600 (Get-PetCheerMs)
Assert-True ($mood.Current -eq 'cheer' -and $mood.CheerUntil -eq 1500) 'tap starts short 900ms cheer'
$mood = Update-PetMood $mood $sampleRunning 800 (Get-PetCheerMs) $true
Assert-True ($mood.Current -eq 'cheer' -and $mood.Elapsed -eq 200) 'cheer continues foreground'
$mood = Start-PetCheer $mood 900 (Get-PetCheerMs)
Assert-True ($mood.CheerUntil -eq 1800 -and $mood.Elapsed -eq 0) 'retap restarts duration'
$mood = Update-PetMood $mood $sampleWaiting 1000 (Get-PetCheerMs) $true
Assert-True ($mood.Current -eq 'cheer' -and $mood.Logical -eq 'waiting') 'real state recorded under cheer'
$mood = Update-PetMood $mood $sampleWaiting 1800 (Get-PetCheerMs) $true
Assert-True ($mood.Current -eq 'waiting' -and $null -eq $mood.BridgeTo) 'lands on newest waiting state after cheer'
$mood = Update-PetMood $mood $sampleWaiting 2400 (Get-PetCheerMs) $true
Assert-True ($mood.Elapsed -eq 600 -and -not $mood.Changed) 'same snapshot does not restart'
$mood = Update-PetMood $mood $sampleRunning 2700 (Get-PetCheerMs) $true
Assert-True ($mood.Current -eq 'coding' -and $mood.Elapsed -eq 0) 'still mode change snaps to coding frame zero'

# 2) Animated mode: logical mood switches run a one-shot bridge and land into target frame 1.
$mood = @{ Logical = 'coding'; Foreground = $null; CheerUntil = 0.0; PlayStarted = 0.0; Elapsed = 0.0; Current = 'coding'; Changed = $false; BridgeFrom = $null; BridgeTo = $null }
$mood = Update-PetMood $mood $sampleWaiting 1000 (Get-PetCheerMs) $false
Assert-True ($mood.Current -eq 'coding-waiting' -and $mood.BridgeFrom -eq 'coding' -and $mood.BridgeTo -eq 'waiting' -and $mood.Elapsed -eq 0) 'coding -> waiting starts bridge'
$mood = Update-PetMood $mood $sampleWaiting 1200 (Get-PetCheerMs) $false
Assert-True ($mood.Current -eq 'coding-waiting' -and $mood.Elapsed -eq 200 -and -not $mood.Changed) 'bridge advances by elapsed time without restart'
$bTotal = (Get-PetAnimationDuration 'coding-waiting')
$mood = Update-PetMood $mood $sampleWaiting (1000 + $bTotal - 1) (Get-PetCheerMs) $false
Assert-True ($mood.Current -eq 'coding-waiting' -and $mood.BridgeTo -eq 'waiting') 'bridge holds until total duration elapses'
$mood = Update-PetMood $mood $sampleWaiting (1000 + $bTotal + 5) (Get-PetCheerMs) $false
Assert-True ($mood.Current -eq 'waiting' -and $null -eq $mood.BridgeTo -and $mood.Elapsed -ge 150) 'bridge lands in waiting loop past frame 0 (no duplicate frame 0)'
$mood = Update-PetMood $mood $sampleWaiting (1000 + $bTotal + 200) (Get-PetCheerMs) $false
Assert-True ($mood.Current -eq 'waiting' -and -not $mood.Changed) 'waiting loop keeps running without restart'

# All 6 directed pairs exist and have consistent specs.
foreach ($pair in @('coding-waiting', 'waiting-coding', 'coding-sleeping', 'sleeping-coding', 'waiting-sleeping', 'sleeping-waiting')) {
    Assert-True ($script:PetAnimationSpecs.ContainsKey($pair)) "bridge spec exists: $pair"
    $bspec = $script:PetAnimationSpecs[$pair]
    Assert-True ($bspec.Frames -eq $bspec.Durations.Count -and -not $bspec.Loop) "bridge frame/duration count matches and is one-shot: $pair"
    Assert-True ($bspec.NextFrame -eq 1) "bridge NextFrame=1 ($pair)"
}
Assert-True ((Get-PetBridgeName 'cheer' 'coding') -eq $null) 'no bridge from cheer'
Assert-True ((Get-PetBridgeName 'coding' 'coding') -eq $null) 'no bridge for same state'

# Mid-bridge redirection: early reversal returns to original source; never plays obsolete target bridge.
$mood = @{ Logical = 'coding'; Foreground = $null; CheerUntil = 0.0; PlayStarted = 0.0; Elapsed = 0.0; Current = 'coding'; Changed = $false; BridgeFrom = $null; BridgeTo = $null }
$mood = Update-PetMood $mood $sampleWaiting 1000 (Get-PetCheerMs) $false
$mood = Update-PetMood $mood $sampleRunning 1050 (Get-PetCheerMs) $false  # 50ms in -> reverse back to running(coding)
Assert-True ($mood.Current -eq 'coding' -and $null -eq $mood.BridgeTo -and $mood.Elapsed -eq 0) 'early reversal before moving snaps back to coding loop'
$mood = Update-PetMood $mood $sampleWaiting 1200 (Get-PetCheerMs) $false
$mood = Update-PetMood $mood $sampleIdle 1600 (Get-PetCheerMs) $false  # now logical=sleeping mid coding->waiting bridge
$redirect = [string]$mood.Current
Assert-True ($redirect -ne 'coding-waiting' -or $mood.BridgeTo -eq 'sleeping') 'stale bridge target abandoned when logical changes mid-bridge'
if ($null -ne $mood.BridgeTo) { Assert-True ($mood.BridgeTo -eq 'sleeping') 'redirect bridge targets newest sleeping state' }

# Cheer during bridge preempts bridge and finishes onto newest logical mood.
$mood = @{ Logical = 'coding'; Foreground = $null; CheerUntil = 0.0; PlayStarted = 0.0; Elapsed = 0.0; Current = 'coding'; Changed = $false; BridgeFrom = $null; BridgeTo = $null }
$mood = Update-PetMood $mood $sampleWaiting 2000 (Get-PetCheerMs) $false
Assert-True ($mood.Current -eq 'coding-waiting') 'bridge active before tap'
$mood = Start-PetCheer $mood 2100 (Get-PetCheerMs)
Assert-True ($mood.Current -eq 'cheer' -and $null -eq $mood.BridgeTo) 'tap cheer preempts bridge cleanly'
$mood = Update-PetMood $mood $sampleWaiting 3050 (Get-PetCheerMs) $false
Assert-True ($mood.Logical -eq 'waiting' -and ($mood.Current -eq 'waiting' -or $mood.BridgeTo -eq 'waiting')) 'after cheer ends cat moves toward waiting'

foreach ($name in Get-PetAnimationNames) {
    $s = $script:PetAnimationSpecs[$name]
    $total = 0.0; foreach ($d in $s.Durations) { $total += $d }
    Assert-True ($total -eq $s.Total) "duration sum $name"
    Assert-True ((Get-PetAnimationFrame $name 0 $false) -eq 0) "frame 0 $name"
    Assert-True ((Get-PetAnimationFrame $name 17 $true) -eq $s.Still) "still frame $name"
    $last = Get-PetAnimationFrame $name ($total - 0.01) $false
    Assert-True ($last -eq $s.Frames - 1) "last frame before wrap $name ($last)"
}
Assert-True ((Get-PetAnimationFrame 'coding' 301 $false) -eq 1) 'coding first frame duration is 300ms'
Assert-True ((Get-PetAnimationFrame 'coding' 299 $false) -eq 0) 'coding frame 0 holds until 300ms'
Assert-True ((Get-PetAnimationFrame 'coding' 99999 $true) -eq 2) 'animation-off coding still uses a clean single-paw typing posture'
Assert-True ((Get-PetAnimationFrame 'cheer' 999999 $false) -eq 7) 'one-shot cheer holds final frame'
Assert-True ((Get-PetAnimationFrame 'coding' 99999999999 $false) -in 0..11) 'coding cycles within 12 frames without overflow'
Assert-True ((Get-PetAnimationFrame 'sleeping' 0 $true) -eq 2) 'still nap frame matches spec'

# Coding time budget: typing (frames 0..7) must clearly outweigh thinking (frames 8..11).
$cspec = $script:PetAnimationSpecs.coding
$typeMs = 0.0; for ($i = 0; $i -lt 8; $i++) { $typeMs += [double]$cspec.Durations[$i] }
$thinkMs = 0.0; for ($i = 8; $i -lt $cspec.Frames; $i++) { $thinkMs += [double]$cspec.Durations[$i] }
Assert-True ($typeMs / ($typeMs + $thinkMs) -ge 0.7) "typing share >= 70% ($typeMs ms typing vs $thinkMs ms thinking)"
Assert-True ($typeMs -ge (2.5 * $thinkMs)) "typing duration is at least 2.5x thinking duration"

# Tap reaction by work state + bubble text randomization. Every state pops a bubble, never cheer.
Assert-True ((Get-PetTapKind @()) -eq 'idle') 'idle single click pops sleep-talk bubble'
Assert-True ((Get-PetTapKind @($sampleIdle)) -eq 'idle') 'idle session status still uses sleep-talk bubble'
Assert-True ((Get-PetTapKind $sampleRunning) -eq 'busy') 'running single click pops busy bubble'
Assert-True ((Get-PetTapKind $sampleWaiting) -eq 'waiting') 'waiting single click pops waiting bubble'
Assert-True ((Get-PetTapKind (@($sampleRunning) + $sampleWaiting)) -eq 'waiting') 'mixed sessions prioritize waiting bubble'
$jsonRoot = Get-Content -LiteralPath (Join-Path $PSScriptRoot '..\strings.json') -Raw -Encoding UTF8 | ConvertFrom-Json
foreach ($lang in @('zh', 'en')) {
    $loc = $jsonRoot.$lang
    foreach ($poolName in @('BubbleIdle', 'BubbleBusy', 'BubbleWaiting')) {
        $pool = @($loc.$poolName)
        Assert-True ($pool.Count -ge 5) "$lang $poolName has several lines"
        $prev = ''
        $distinct = @{}
        for ($n = 0; $n -lt 60; $n++) {
            $picked = Select-PetBubbleText $pool $prev
            Assert-True ($pool -contains $picked) "picked line belongs to $lang $poolName"
            if ($prev -ne '') { Assert-True ($picked -ne $prev) "consecutive bubble lines never repeat immediately ($lang $poolName)" }
            $distinct[$picked] = $true
            $prev = $picked
        }
        Assert-True ($distinct.Count -eq $pool.Count) "randomization reaches all lines in $lang $poolName"
    }
}
# Deterministic fuzz: rapid mood reversals + cheer interrupts never produce an
# unknown animation name, stale bridge target, or stuck non-loop state.
$sets = @{
    r = @([pscustomobject]@{ status = 'running' })
    w = @([pscustomobject]@{ status = 'waiting' })
    i = @([pscustomobject]@{ status = 'idle' })
}
$fm = @{ Logical = 'coding'; Foreground = $null; CheerUntil = 0.0; PlayStarted = 0.0; Elapsed = 0.0; Current = 'coding'; Changed = $false; BridgeFrom = $null; BridgeTo = $null }
$rand = [Random]::new(42)
$seen = @{}
$fm = @{ Logical = 'coding'; Foreground = $null; CheerUntil = 0.0; PlayStarted = 0.0; Elapsed = 0.0; Current = 'coding'; Changed = $false; BridgeFrom = $null; BridgeTo = $null }
$curSessions = $sets.r
for ($t = 0.0; $t -lt 30000.0; $t += 13.0) {
    if ($rand.Next(0, 28) -eq 0) { $curSessions = $sets[@('r', 'w', 'i')[$rand.Next(0, 3)]] }
    if ($rand.Next(0, 90) -eq 0) { $fm = Start-PetCheer $fm $t (Get-PetCheerMs) }
    $fm = Update-PetMood $fm $curSessions $t 900 $false
    Assert-True ($script:PetAnimationSpecs.ContainsKey([string]$fm.Current)) "fuzz Current is a valid spec at t=$t ($($fm.Current))"
    if ($null -ne $fm.BridgeTo) {
        Assert-True ($script:PetAnimationSpecs[[string]$fm.Current].ContainsKey('Bridge')) "fuzz Current is bridge when BridgeTo set at t=$t"
        $bPair = [string]$fm.Current
        Assert-True ($script:PetAnimationSpecs[$bPair].To -eq $fm.BridgeTo) "fuzz bridge pair To matches BridgeTo at t=$t"
    }
    $seen[[string]$fm.Current] = $true
}
Assert-True ($seen.Count -ge 8) "fuzz exercised loops and bridges ($($seen.Count) distinct animations)"

Write-Output 'animation: all checks passed'
