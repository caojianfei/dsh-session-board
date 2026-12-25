#requires -Version 5.1
# Pure pointer-gesture rules for the whale stage. All coordinates are physical
# screen pixels; no WPF or OS calls here, so each decision is unit-testable.

function Test-PetDragRecognized([double]$Dx, [double]$Dy, [double]$Threshold = 4.0) {
    return ([Math]::Abs($Dx) + [Math]::Abs($Dy)) -ge $Threshold
}

function Get-PetDragPosition($Origin, $Grab, $Cursor) {
    # Origin is the window's native top-left at press time. Grab and Cursor are
    # absolute screen points. The offset between them is the movement delta, so
    # the grab point stays under the pointer; never add the absolute cursor to
    # the window origin (that is the bug that sent the whale to the corner).
    return @{
        x = [double]$Origin.x + ([double]$Cursor.x - [double]$Grab.x)
        y = [double]$Origin.y + ([double]$Cursor.y - [double]$Grab.y)
    }
}

function Test-PetCursorInRect($Cursor, $Rect) {
    if ($null -eq $Cursor -or $null -eq $Rect) { return $false }
    return ($Cursor.x -ge $Rect.x) -and ($Cursor.x -lt ($Rect.x + $Rect.w)) -and
        ($Cursor.y -ge $Rect.y) -and ($Cursor.y -lt ($Rect.y + $Rect.h))
}

# Two non-drag left taps within MaxGapMs count as a double-click (opens board).
# Single-tap effects are deferred until MaxGapMs elapses so a double-click never
# fires the first tap's single-click effect beforehand.
function Test-PetDoubleClick($LastMs, [double]$NowMs, [double]$MaxGapMs = 500.0) {
    if ($null -eq $LastMs) { return $false }
    $gap = $NowMs - [double]$LastMs
    return ($gap -ge 0 -and $gap -le $MaxGapMs)
}

function Test-PetSingleTapReady($PendingSinceMs, [double]$NowMs, [double]$MaxGapMs = 500.0) {
    if ($null -eq $PendingSinceMs) { return $false }
    $gap = $NowMs - [double]$PendingSinceMs
    return ($gap -ge $MaxGapMs)
}

# Which screen edge should a stage at X tuck into (nearest left or right border)?
function Get-PetNearestEdge($Stage, $Area) {
    $distLeft = [double]$Stage.x - [double]$Area.x
    $distRight = ([double]$Area.x + [double]$Area.w) - ([double]$Stage.x + [double]$Stage.w)
    if ($distRight -lt $distLeft) { return 'right' }
    return 'left'
}
