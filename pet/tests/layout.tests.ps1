#requires -Version 5.1
# Run under Windows PowerShell 5.1. Compares the PS layout math against the
# shared JS cases. WPF is loaded only for Screen.Bounds / WorkingArea.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
. (Join-Path $PSScriptRoot '..\layout.ps1')
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$cases = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'layout-cases.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$pass = 0
foreach ($c in $cases) {
    $area = @{ x = $c.area.x; y = $c.area.y; w = $c.area.w; h = $c.area.h }
    $stage = @{ x = $c.stage.x; y = $c.stage.y; w = $c.stage.w; h = $c.stage.h }
    $p = Get-PetPanelPlacement $stage $area $c.scale $c.width $c.height
    $o = $p.Outer
    if ($p.Dir -ne $c.dir -or $o.x -ne $c.out.x -or $o.y -ne $c.out.y -or $o.w -ne $c.out.w -or $o.h -ne $c.out.h -or [Math]::Abs($p.CardWidthDip - $c.cardWidthDip) -gt 1e-7 -or [Math]::Abs($p.CardHeightDip - $c.cardHeightDip) -gt 1e-7 -or $p.Fallback -ne $c.fallback -or [Math]::Abs($p.ArrowDip - $c.arrowDip) -gt 1e-7 -or $p.Scroll -ne $c.scroll) {
        throw "placement mismatch at case $pass : PS=$($p.Dir) $($o.x),$($o.y) $($o.w)x$($o.h) JS=$($c.dir) $($c.out.x),$($c.out.y) $($c.out.w)x$($c.out.h)"
    }
    if ($o.x -lt $area.x -or $o.y -lt $area.y -or $o.x -ge $area.x + $area.w -or $o.y -ge $area.y + $area.h) { throw "invalid origin at $pass" }
    if ($o.w -le $area.w -and $o.h -le $area.h -and (Test-PetInside $o $area) -ne $true) { throw "outside at $pass" }
    if (-not $c.fallback -and (Test-PetOverlap $o $stage)) { throw "overlap at $pass" }
    $pass++
}
$displays = Get-PetDisplays
if ($displays.Count -eq 0) { throw 'no display returned by WinForms' }
$work = $displays[0].Work
# Headless CI sessions can report a virtual work area smaller than the 110px stage.
if ($work.w -ge 110 -and $work.h -ge 110) {
    $clamp = Get-PetClampedStage -9000 -3000 1.25 $work
    if (-not (Test-PetInside $clamp $work)) { throw "clamped stage left its work area ($($work.w)x$($work.h))" }
}

# Edge-tuck visibility: default front poses keep legacy peek, side-coding pose exposes
# the cat's head (stage DIP x~8..44) on BOTH left and right borders at 1x and 2x DPI.
$area = @{ x = 0; y = 0; w = 1920; h = 1040 }
foreach ($sc in @(1.0, 2.0)) {
    $st = @{ x = 500; y = 300; w = 88 * $sc; h = 88 * $sc }
    $legacyL = Get-PetEdgeTuckX $st $area 'left' 36.0
    if ([Math]::Abs(($legacyL + $st.w - $area.x) - 36 * $sc) -gt 0.01) { throw 'legacy left tuck changed' }
    $codingL = Get-PetEdgeTuckX $st $area 'left' 36.0 8.0
    $visibleStageLeftDip = ($area.x - $codingL) / $sc
    if ($visibleStageLeftDip -gt 8.5) { throw "left tuck hides cat's head: visible starts at stage DIP $visibleStageLeftDip" }
    $visibleStageRightDip = $visibleStageLeftDip + 36.0
    if ($visibleStageRightDip -lt 38.0) { throw "left tuck shows too little of cat's face: ends at $visibleStageRightDip" }
    $codingR = Get-PetEdgeTuckX $st $area 'right' 36.0 8.0
    $visLeftPx = [Math]::Max($codingR, $area.x) - $codingR
    if ([Math]::Abs($visLeftPx) -gt 0.01) { throw 'right tuck should expose leftmost DIP of stage' }
}
Write-Output ("layout: {0} parity cases + native work-area clamp passed ({1} displays)" -f $pass, $displays.Count)
