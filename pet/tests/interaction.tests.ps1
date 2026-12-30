#requires -Version 5.1
# Run under Windows PowerShell 5.1 (not PowerShell 7): the native cursor
# regression only exists in the .NET Framework / Desktop engine.
$ErrorActionPreference = 'Stop'
$petDir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
. (Join-Path $petDir 'native.ps1')
. (Join-Path $petDir 'interaction.ps1')
[WhaleWin32]::Enable() | Out-Null

# Regress the actual Win32 call: [ref]$struct.Field left both coordinates zero
# in Windows PowerShell 5.1 while returning True. Read a whole POINT instead.
$cursor = Get-PetCursor
if ($null -eq $cursor) { throw 'Get-PetCursor returned null on an unlocked desktop' }
$whole = New-Object WhaleWin32+POINT
if (-not [WhaleWin32]::ReadCursor([ref]$whole)) { throw 'ReadCursor failed' }
# A real pointer may move a few pixels between the two native reads; the old
# broken by-ref call instead returned literal zero for both coordinates.
if ([Math]::Abs($cursor.x - [int]$whole.X) -gt 32 -or [Math]::Abs($cursor.y - [int]$whole.Y) -gt 32) {
    throw "cursor mismatch: helper=$($cursor.x),$($cursor.y) native=$($whole.X),$($whole.Y)"
}
if ($cursor.x -isnot [int] -or $cursor.y -isnot [int]) { throw 'cursor coordinates must be ordinary integers' }

# Drag math is screen-relative: window origin + (current cursor - press cursor).
$origin = @{ x = 1000; y = 600 }
$grab = @{ x = 1400; y = 900 }
$tests = @(
    @{ cursor = @{ x = 1400; y = 900 }; want = @(1000, 600); name = 'still pressed' },
    @{ cursor = @{ x = 1450; y = 930 }; want = @(1050, 630); name = 'drag down-right' },
    @{ cursor = @{ x = 1200; y = 800 }; want = @(800, 500); name = 'drag up-left' },
    @{ cursor = @{ x = -20; y = 2150 }; want = @(-420, 1850); name = 'drag across negative secondary' },
    @{ cursor = @{ x = 1400; y = 900 }; want = @(1000, 600); name = 'repeat sample never accumulates' }
)
foreach ($t in $tests) {
    $p = Get-PetDragPosition $origin $grab $t.cursor
    if ($p.x -ne $t.want[0] -or $p.y -ne $t.want[1]) { throw "drag $($t.name): got $($p.x),$($p.y)" }
}
$pressed = Get-PetDragPosition $origin $grab $grab
if ($pressed.x -eq ($origin.x + $grab.x) -or $pressed.y -eq ($origin.y + $grab.y)) { throw 'absolute cursor must never be added to window origin' }

if (Test-PetDragRecognized 0 0) { throw 'stationary press is not a drag' }
if (Test-PetDragRecognized 3 0) { throw 'sub-threshold jitter is not a drag' }
if (-not (Test-PetDragRecognized 4 0)) { throw 'horizontal drag threshold' }
if (-not (Test-PetDragRecognized -2 -2)) { throw 'drag threshold is direction independent' }

$rect = @{ x = 1000; y = 600; w = 280; h = 280 }
foreach ($pt in @(@(1000, 600), @(1279, 879), @(1140, 740))) {
    if (-not (Test-PetCursorInRect @{ x = $pt[0]; y = $pt[1] } $rect)) { throw "inside point rejected: $($pt[0]),$($pt[1])" }
}
foreach ($pt in @(@(1280, 700), @(1000, 880), @(999, 700), @(1000, 599))) {
    if (Test-PetCursorInRect @{ x = $pt[0]; y = $pt[1] } $rect) { throw "outside point accepted: $($pt[0]),$($pt[1])" }
}
if (Test-PetCursorInRect $null $rect -or (Test-PetCursorInRect $grab $null)) { throw 'missing geometry must not count as a tap' }

# Guard production sources against reintroducing the broken by-ref form.
$source = Get-Content -LiteralPath (Join-Path $petDir 'pet.ps1') -Raw -Encoding UTF8
if ($source -match '\[ref\]\s*\$[A-Za-z_][\w.]*\.[A-Za-z]') {
    throw 'production code marshals a struct by ref through a field again'
}
if ($source -match '\$state\.Stage\.CaptureMouse\(') {
    throw 'pointer capture must belong to the Button under the sprite, not the stage canvas'
}
# Main-window wake goes exclusively through DSH's official single-instance
# handoff (never external ShowWindow / SetForegroundWindow on DSH windows).
$nativeSource = Get-Content -LiteralPath (Join-Path $petDir 'native.ps1') -Raw -Encoding UTF8
foreach ($forbidden in @('ShowWindow(', 'SetForegroundWindow(', 'BringWindowToTop(', 'SetWindowPos(', 'FindWindow(', 'RestoreDsh', 'ActivateMainWindow')) {
    if ($nativeSource -replace '\[DllImport\("user32\.dll"\)\]\s*public static extern bool SetWindowPos[^;]+;', '' -match [regex]::Escape($forbidden)) {
        throw "native.ps1 must not manipulate DSH windows externally: found $forbidden"
    }
}
if ($nativeSource -notmatch 'RequestMainWindowWake' -or $nativeSource -notmatch 'ResolveDshExe') {
    throw 'native.ps1 must trigger DSH single-instance wake by launching the DSH executable directly'
}
if ($nativeSource -match 'dsh://') { throw 'dsh:// protocol shell activation is retired' }
# Guard debounce and foreground check signatures without launching real processes.
if ([WhaleWin32]::IsMainWindowForeground([int]$PID) -isnot [bool]) { throw 'IsMainWindowForeground must return bool' }
if ($source -notmatch '\[WhaleWin32\]::RequestMainWindowWake' -or $source -match 'ActivateMainWindow|Start-PetMainWindowFocusPoll|RestoreDsh|QueueUserWorkItem') {
    throw 'pet.ps1 must wake DSH via synchronous C# RequestMainWindowWake (never ThreadPool scriptblocks)'
}
if ($nativeSource -match 'GetCursorPos\([^)]*\)' -and $nativeSource -notmatch 'ReadCursor\(\[ref\]\$point\)') {
    throw 'native cursor wrapper must fill a whole POINT local'
}
if ($source -match 'SuppressClick\s*=' -or $nativeSource -match 'out int x, out int y') {
    throw 'obsolete field by-ref cursor / click suppression path returned'
}

# Double-click disambiguation: two quick non-drag taps toggle the board; isolated taps only pop a bubble.
if (Test-PetDoubleClick $null 500) { throw 'first tap has no previous timestamp so cannot be double click' }
if (-not (Test-PetDoubleClick 100 340 500)) { throw '240ms gap must count as double click' }
if (Test-PetDoubleClick 100 650 500) { throw '550ms gap is a separate single tap' }
if (Test-PetDoubleClick 200 150 500) { throw 'clock skew backwards must never count as double click' }
if (Test-PetSingleTapReady $null 1000 500) { throw 'no pending single tap is ready' }
if (Test-PetSingleTapReady 100 599 500) { throw 'pending tap must not fire before double-click window elapses' }
if (-not (Test-PetSingleTapReady 100 600 500)) { throw 'pending tap fires once double-click window elapses' }

# Nearest edge helper (pure geometry, no WPF window needed).
if ((Get-PetNearestEdge @{ x = 30; y = 400; w = 88; h = 88 } @{ x = 0; y = 0; w = 1920; h = 1040 }) -ne 'left') { throw 'left edge is nearer at x=30' }
if ((Get-PetNearestEdge @{ x = 1800; y = 400; w = 88; h = 88 } @{ x = 0; y = 0; w = 1920; h = 1040 }) -ne 'right') { throw 'right edge is nearer at x=1800' }

if ([regex]::Matches($source, '(?m)^function Invoke-WhaleTapCore \{').Count -ne 1) { throw 'Invoke-WhaleTapCore must have exactly one definition' }
if ([regex]::Matches($source, '(?m)^function Invoke-WhaleTap \{').Count -ne 1) { throw 'Invoke-WhaleTap must have exactly one definition' }
foreach ($m in [regex]::Matches($source, '(?ms)^function Invoke-WhaleTapCore \{.*?(?=\r?\n\})')) {
    if ($m.Value -match 'Show-PetBoard|Close-PetBoard|Start-PetCheer') {
        throw 'single-click action must never open/close the session board or start cheer'
    }
}
if ($source -notmatch 'function Show-PetContextMenu') { throw 'right-click context menu missing' }
if ($source -match 'ItemContainerStyle\s*=') { throw 'ContextMenu.ItemContainerStyle also targets Separator and throws; style MenuItem.Template per item instead' }
foreach ($m in [regex]::Matches($source, '(?ms)<Style\s+xmlns="http://schemas\.microsoft\.com/winfx/2006/xaml/presentation"[^>]*>')) {
    if ($m.Value -match 'TargetType="MenuItem"' -and $m.Value -notmatch 'xmlns:x=') { throw 'MenuItem XAML Style missing xmlns:x declaration' }
}
if ($source -notmatch 'Get-PetEdgeTuckX' -and $source -notmatch 'Set-TuckCat') { throw 'edge tuck support missing' }
# Hovering the cat must never pop up a reminder/peek card; only tuck slide-out uses hover.
if ($source -match 'Show-PetPeek|Get-PetPeekSummary|Peek\.Window|Peek\.HoverSince|peek\.xaml') {
    throw 'hover peek popup must stay removed from the desktop pet'
}
if ($source -notmatch 'function Update-PetTuckState') { throw 'edge-tuck hover slide-out must remain available' }
# Single-tap effect must be deferred until double-click window elapses; bubble action never cheers or toggles board.
if ($source -match 'Invoke-WhaleTap\s*\r?\n\s*\}\s*else') { throw 'obsolete immediate single-tap branch returned' }
foreach ($m in [regex]::Matches($source, '(?ms)^function Invoke-WhaleSingleClickAction \{.*?(?=\r?\n\})')) {
    if ($m.Value -notmatch 'Show-PetBubble' -or $m.Value -notmatch 'Get-PetTapKind') { throw 'single click must show a state-specific bubble' }
    if ($m.Value -match 'Show-PetBoard|Close-PetBoard|Start-PetCheer') { throw 'single-click action must never open/close the board or start cheer' }
}
foreach ($m in [regex]::Matches($source, '(?ms)^function Show-PetBubbleCore \{.*?(?=\r?\n\})')) {
    if ($m.Value -notmatch 'BubbleIdle') { throw 'idle bubble must use the BubbleIdle copy pool' }
}
if ($source -notmatch 'Register-PetTap') { throw 'tap coalescing helper missing' }
foreach ($m in [regex]::Matches($source, '(?ms)^function Finish-WhaleDrag \{.*?(?=\r?\n\})')) {
    $tapClearIdx = $m.Value.IndexOf('$state.LastTapMs = $null')
    $movedIfIdx = $m.Value.IndexOf('if ($moved)')
    if ($tapClearIdx -ge 0 -and ($movedIfIdx -lt 0 -or $tapClearIdx -lt $movedIfIdx)) {
        throw 'LastTapMs must not be cleared on non-drag release before Register-PetTap can pair a double-click'
    }
}

Write-Output "interaction: native cursor ($($cursor.x),$($cursor.y)), drag, double-click coalescing, bubble routing, and source guards passed"
