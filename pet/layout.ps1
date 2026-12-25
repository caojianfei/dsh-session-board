#requires -Version 5.1
# Pure work-area, stage-clamping and visible-board placement geometry.
# Dot-source both this file and layout.js.ps1 (same directory). Physical pixels
# only for window coordinates; DIPs only for WPF card sizes and arrow insets.

$script:PetLayout = @{
    StageDip = 88; PixelDip = 2; Sprite = 176
    Width = 286; MinWidth = 250; MaxHeight = 320; MinHeight = 160
    ShadowPad = 12; Gap = 10; Arrow = 8; ArrowInset = 30
}

function Limit-Pet([double]$Value, [double]$Low, [double]$High) {
    if ($High -lt $Low) { return $Low }
    if ($Value -lt $Low) { return $Low }
    if ($Value -gt $High) { return $High }
    return $Value
}

function Get-PetDisplays {
    # WPF reports work areas in physical pixels under PMv2. Cached DPI value is
    # deliberately NOT used to convert these: System.Windows.Forms.Screen
    # rects remain physical px per monitor even with per-monitor awareness.
    $items = [System.Collections.Generic.List[object]]::new()
    foreach ($screen in [System.Windows.Forms.Screen]::AllScreens) {
        $b = $screen.Bounds; $w = $screen.WorkingArea
        $items.Add(@{
            Bounds = @{ X = [double]$b.Left; Y = [double]$b.Top; W = [double]$b.Width; H = [double]$b.Height }
            Work = @{ X = [double]$w.Left; Y = [double]$w.Top; W = [double]$w.Width; H = [double]$w.Height }
        })
    }
    return $items.ToArray()
}

function Get-PetWorkArea($Stage, $Displays) {
    $anchor = @{ x = [double]$Stage.X; y = [double]$Stage.Y; w = [double]$Stage.W; h = [double]$Stage.H }
    $chosen = $anchor
    $bestArea = -1.0; $bestDistance = [double]::PositiveInfinity
    $cx = $anchor.x + $anchor.w / 2; $cy = $anchor.y + $anchor.h / 2
    foreach ($d in @($Displays)) {
        $b = $d.Bounds
        $iw = [Math]::Max(0.0, [Math]::Min($anchor.x + $anchor.w, $b.x + $b.w) - [Math]::Max($anchor.x, $b.x))
        $ih = [Math]::Max(0.0, [Math]::Min($anchor.y + $anchor.h, $b.y + $b.h) - [Math]::Max($anchor.y, $b.y))
        $overlap = $iw * $ih
        $dx = [Math]::Max(0.0, [Math]::Max($b.x - $cx, $cx - ($b.x + $b.w)))
        $dy = [Math]::Max(0.0, [Math]::Max($b.y - $cy, $cy - ($b.y + $b.h)))
        $distance = $dx * $dx + $dy * $dy
        if ($overlap -gt $bestArea -or ($overlap -eq $bestArea -and $distance -lt $bestDistance)) {
            $bestArea = $overlap; $bestDistance = $distance; $chosen = $d.Work
        }
    }
    return $chosen
}

function Get-PetClampedStage([double]$X, [double]$Y, [double]$Scale, $Area) {
    $side = $script:PetLayout.StageDip * $Scale
    $limitedX = Limit-Pet $X $Area.x ($Area.x + $Area.w - $side)
    $limitedY = Limit-Pet $Y $Area.y ($Area.y + $Area.h - $side)
    return @{ x = Get-PetHalfUp $limitedX; y = Get-PetHalfUp $limitedY; w = Get-PetHalfUp $side; h = Get-PetHalfUp $side }
}

function Get-PetHalfUp([double]$Value) {
    # Match JS Math.round (ties go toward positive infinity); [Math]::Round
    # defaults to banker's rounding in .NET Framework 4.x on Windows PowerShell.
    return [int][Math]::Floor($Value + 0.5)
}

function Test-PetOverlap($A, $B) {
    return ($A.x -lt $B.x + $B.w) -and ($A.x + $A.w -gt $B.x) -and ($A.y -lt $B.y + $B.h) -and ($A.y + $A.h -gt $B.y)
}

function Test-PetInside($R, $Area) {
    return ($R.x -ge $Area.x) -and ($R.y -ge $Area.y) -and ($R.x + $R.w -le ($Area.x + $Area.w)) -and ($R.y + $R.h -le ($Area.y + $Area.h))
}

# Edge-tuck position: shifts only X (keeps Y and width) so a slice of PeekDip
# remains on the work area while the rest slides naturally off the screen edge.
# With SubjectLeftDip omitted (legacy), left edge shows the rightmost PeekDip of the
# stage. Passing SubjectLeftDip anchors the visible slice to that stage-DIP offset
# instead -- used for the side-coding pose so the CAT'S FACE (not the laptop lid on
# the right of the sprite) is what peeks out from the left screen border.
function Get-PetEdgeTuckX($Stage, $Area, [string]$Edge, [double]$PeekDip = 36.0, $SubjectLeftDip = $null) {
    $w = [double]$Stage.w
    $scale = $w / $script:PetLayout.StageDip
    $peekPx = Limit-Pet ($PeekDip * $scale) 18 ($w - 16)
    if ($Edge -eq 'left') {
        if ($null -ne $SubjectLeftDip) {
            $fPx = Limit-Pet ([double]$SubjectLeftDip * $scale) 0 ($w - $peekPx)
            return [double]$Area.x - $fPx
        }
        return [double]$Area.x - ($w - $peekPx)
    }
    # On the right border the leftmost PeekDip of the stage is already the cat's head.
    return [double]($Area.x + $Area.w) - $peekPx
}

# Compact floating-card placement in physical pixels. Prefers above the stage,
# then below, then beside it, always clamped into the work area and never
# covering the stage unless the work area itself is smaller than the capsule.
function Get-PetAdjacentPlacement($Stage, $Area, [double]$Scale, [double]$WantedW = 268.0, [double]$WantedH = 62.0, [double]$GapDip = 9.0) {
    $gap = $GapDip * $Scale
    $w = [Math]::Min($WantedW * $Scale, [double]$Area.w)
    $h = [Math]::Min($WantedH * $Scale, [double]$Area.h)
    $left = Limit-Pet ($Stage.x + $Stage.w / 2 - $w / 2) $Area.x ([Math]::Max($Area.x, $Area.x + $Area.w - $w))
    $topAbove = $Stage.y - $gap - $h
    $topBelow = $Stage.y + $Stage.h + $gap
    $candidates = @(
        @{ dir = 'above'; x = $left; y = $topAbove },
        @{ dir = 'below'; x = $left; y = $topBelow },
        @{ dir = 'right'; x = ($Stage.x + $Stage.w + $gap); y = (Limit-Pet ($Stage.y + $Stage.h / 2 - $h / 2) $Area.y ($Area.y + $Area.h - $h)) },
        @{ dir = 'left';  x = ($Stage.x - $gap - $w); y = (Limit-Pet ($Stage.y + $Stage.h / 2 - $h / 2) $Area.y ($Area.y + $Area.h - $h)) }
    )
    foreach ($c in $candidates) {
        $c.x = Limit-Pet $c.x $Area.x ([Math]::Max($Area.x, $Area.x + $Area.w - $w))
        $r = @{ x = (Get-PetHalfUp $c.x); y = (Get-PetHalfUp $c.y); w = (Get-PetHalfUp $w); h = (Get-PetHalfUp $h) }
        if ((Test-PetInside $r $Area) -and -not (Test-PetOverlap $r $Stage)) {
            return @{ Dir = $c.dir; Rect = $r }
        }
    }
    # Fallback: put above/below clamped vertically into work area, preferring non-overlap.
    $fy = Limit-Pet $topAbove $Area.y ([Math]::Max($Area.y, $Area.y + $Area.h - $h))
    $fr = @{ x = (Get-PetHalfUp $left); y = (Get-PetHalfUp $fy); w = (Get-PetHalfUp $w); h = (Get-PetHalfUp $h) }
    if (Test-PetOverlap $fr $Stage) {
        $fr.y = Get-PetHalfUp (Limit-Pet $topBelow $Area.y ([Math]::Max($Area.y, $Area.y + $Area.h - $h)))
    }
    return @{ Dir = 'above'; Rect = $fr }
}

function Get-PetPanelPlacement($Stage, $Area, [double]$Scale, [double]$WantedWidth, [double]$WantedHeight) {
    # Mirrors pet/tools/layout.mjs placeBoard(). Rounding of min sizes is up
    # so fractional DPI never yields a sub-pixel overflow at the far edge.
    $d = $script:PetLayout
    $wantedW = Limit-Pet $WantedWidth $d.MinWidth $d.Width
    $wantedH = Limit-Pet $WantedHeight $d.MinHeight $d.MaxHeight
    $pad = $d.ShadowPad; $gap = $d.Gap
    $free = @{
        right = $Area.x + $Area.w - ($Stage.x + $Stage.w)
        left  = $Stage.x - $Area.x
        below = $Area.y + $Area.h - ($Stage.y + $Stage.H)
        above = $Stage.y - $Area.y
    }
    $selected = $null
    foreach ($dir in @('right', 'left', 'below', 'above')) {
        $side = $dir -eq 'right' -or $dir -eq 'left'
        $maxOuterW = if ($side) { $free[$dir] - $gap * $Scale } else { [double]$Area.w }
        $maxOuterH = if ($side) { [double]$Area.h } else { $free[$dir] - $gap * $Scale }
        $maxW = $maxOuterW / $Scale - 2 * $pad
        $maxH = $maxOuterH / $Scale - 2 * $pad
        if ($maxW -lt $d.MinWidth - 1e-7 -or $maxH -lt $d.MinHeight - 1e-7) { continue }
        $w = [Math]::Min($wantedW, $maxW)
        $h = [Math]::Min($wantedH, $maxH)
        $outerW = [Math]::Ceiling(($w + 2 * $pad) * $Scale - 1e-7)
        $outerH = [Math]::Ceiling(($h + 2 * $pad) * $Scale - 1e-7)
        $left = 0.0; $top = 0.0
        if ($dir -eq 'right') { $left = $Stage.x + $Stage.w + $gap * $Scale; $top = Limit-Pet ($Stage.y + $Stage.h / 2 - $outerH / 2) $Area.y ($Area.y + $Area.h - $outerH) }
        elseif ($dir -eq 'left') { $left = $Stage.x - $gap * $Scale - $outerW; $top = Limit-Pet ($Stage.y + $Stage.h / 2 - $outerH / 2) $Area.y ($Area.y + $Area.h - $outerH) }
        elseif ($dir -eq 'below') { $top = $Stage.y + $Stage.h + $gap * $Scale; $left = Limit-Pet ($Stage.x + $Stage.w / 2 - $outerW / 2) $Area.x ($Area.x + $Area.w - $outerW) }
        else { $top = $Stage.y - $gap * $Scale - $outerH; $left = Limit-Pet ($Stage.x + $Stage.w / 2 - $outerW / 2) $Area.x ($Area.x + $Area.w - $outerW) }
        $outer = @{ x = Get-PetHalfUp $left; y = Get-PetHalfUp $top; w = $outerW; h = $outerH }
        if ((Test-PetInside $outer $Area) -and -not (Test-PetOverlap $outer $Stage)) {
            $selected = @{ Dir = $dir; Outer = $outer; Width = $w; Height = $h }
            break
        }
    }
    $fallback = $false
    if ($null -eq $selected) {
        $fallback = $true
        $dir = 'right'
        foreach ($candidate in @('left', 'below', 'above')) { if ($free[$candidate] -gt $free[$dir]) { $dir = $candidate } }
        # Keep the full content hierarchy for readability, but guarantee the
        # outer window never draws past the work area even on tiny monitors.
        # Preserve the wanted card size rather than squeezing typography to an
        # unreadable sliver. OS clipping bounds the window on ultra-small areas.
        $outerW = [Math]::Ceiling(($wantedW + 2 * $pad) * $Scale - 1e-7)
        $outerH = [Math]::Ceiling(($wantedH + 2 * $pad) * $Scale - 1e-7)
        # If an outer card cannot fit at all, draw at the work-area origin.
        # Otherwise align it inside the area near the chosen side of the whale.
        $left = $Stage.x + $Stage.w / 2 - $outerW / 2
        $top = $Stage.y + $Stage.h / 2 - $outerH / 2
        if ($outerW -le $Area.w) {
            $sideLeft = if ($dir -eq 'left') { $Stage.x - $gap * $Scale - $outerW } elseif ($dir -eq 'right') { $Stage.x + $Stage.w + $gap * $Scale } else { $Stage.x + $Stage.w / 2 - $outerW / 2 }
            $left = Limit-Pet $sideLeft $Area.x ($Area.x + $Area.w - $outerW)
        }
        if ($outerH -le $Area.h) {
            $sideTop = if ($dir -eq 'above') { $Stage.y - $gap * $Scale - $outerH } elseif ($dir -eq 'below') { $Stage.y + $Stage.h + $gap * $Scale } else { $Stage.y + $Stage.h / 2 - $outerH / 2 }
            $top = Limit-Pet $sideTop $Area.y ($Area.y + $Area.h - $outerH)
        }
        # Even when one axis is larger than the display, clamp the other axis
        # independently: a wide view never loses its entire height to that clip.
        $outer = @{ x = $(if ($outerW -le $Area.w) { Get-PetHalfUp $left } else { $Area.x }); y = $(if ($outerH -le $Area.h) { Get-PetHalfUp $top } else { $Area.y }); w = $outerW; h = $outerH }
        $selected = @{ Dir = $dir; Outer = $outer; Width = $wantedW; Height = $wantedH }
    }
    $dir = $selected.Dir
    $outer = $selected.Outer
    $cw = $selected.Width; $ch = $selected.Height
    $x = $outer.x + $pad * $Scale; $y = $outer.y + $pad * $Scale
    $vertical = $dir -eq 'right' -or $dir -eq 'left'
    $arrowDip = if ($vertical) { ($Stage.y + $Stage.h / 2 - $y) / $Scale } else { ($Stage.x + $Stage.w / 2 - $x) / $Scale }
    $arrowDip = Limit-Pet $arrowDip $d.ArrowInset (($(if ($vertical) { $ch } else { $cw })) - $d.ArrowInset)
    return @{
        Dir = $dir; Fallback = $fallback; Outer = $outer
        CardX = $x; CardY = $y; CardWidthDip = $cw; CardHeightDip = $ch
        ArrowDip = [Math]::Round($arrowDip * 10) / 10; Vertical = $vertical
        Scroll = (-not $fallback) -and ($WantedHeight -gt $ch + 1e-6)
        Scale = $Scale; PadDip = $pad
    }
}
