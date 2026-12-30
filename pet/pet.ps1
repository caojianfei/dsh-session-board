#requires -Version 5.1
# Session-board desktop whale. Launched by the DSH Host on Windows.
# Two independent always-on-top WPF windows: the whale stage and its adjacent
# board. A loopback socket carries authenticated newline JSON snapshots and
# navigation/disable intents. Nothing here performs approval in the mini-window;
# clicking a row asks DSH to open the real Session.
param(
    [int]$Port,
    [string]$Token,
    [int]$MainPid = 0
)
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName PresentationCore, PresentationFramework, WindowsBase, System.Windows.Forms, UIAutomationTypes, UIAutomationProvider

# Keep script state in a hashtable rather than loose script variables: timer,
# mouse and DPI callbacks always see the same live instance.
$script:PetState = @{
    Window = $null; Stage = $null; Whale = $null; Geometry = $null; Rows = @()
    Board = @{ Window = $null; Canvas = $null; Card = $null; Visible = $false; Warm = $false }
    Language = 'zh'; Sessions = @(); Mood = $null; Now = 0.0; LastFrame = -1; LastStill = $false; LastAnim = ''
    Dragging = $false; Moved = $false; DownAt = $null; Started = $null; BoardOpen = $false; Disabling = $false
    ActiveRequestId = $null; BusySession = $null; BusyAt = $null; Error = $null; DisableResult = $null
    Closing = $false; Ready = $false; HelloSent = $false
    LastTapMs = $null; PendingTapMs = $null; DoubleClickMs = [System.Windows.Forms.SystemInformation]::DoubleClickTime; MenuOpen = $false
    TuckedPreferred = $false; TuckedEdge = $null; SlidOut = $false; HideTuckAt = $null; LastCursorX = 0.0
    MainPid = $MainPid
}

. (Join-Path $PSScriptRoot 'animation.ps1')
. (Join-Path $PSScriptRoot 'layout.ps1')
. (Join-Path $PSScriptRoot 'interaction.ps1')
. (Join-Path $PSScriptRoot 'strings.ps1')
. (Join-Path $PSScriptRoot 'board_theme.ps1')
. (Join-Path $PSScriptRoot 'board_ui.ps1')
. (Join-Path $PSScriptRoot 'board_content.ps1')
. (Join-Path $PSScriptRoot 'native.ps1')
[WhaleWin32]::Enable()

$clock = [System.Diagnostics.Stopwatch]::StartNew()
function Get-MonoMs { return $clock.Elapsed.TotalMilliseconds }
function Get-Hwnd($win) {
    if ($null -eq $win) { return [IntPtr]::Zero }
    return ([System.Windows.Interop.WindowInteropHelper]::new($win)).Handle
}
function Get-WhaleScale($win) {
    # Always use the DPI WPF is actually laying out this visual with. Windows
    # PowerShell 5.1 can keep WPF's layout scale at the primary monitor's DPI
    # after its HWND moves to a differently scaled display, even though
    # GetDpiForWindow reports the new DPI. Mixing the two clipped the board.
    # Setting Width/Height in DIPs and pinning the HWND with this same scale
    # keeps the rendered content and its physical geometry aligned everywhere.
    $dpi = [System.Windows.Media.VisualTreeHelper]::GetDpi($win)
    if ($null -eq $dpi -or $dpi.DpiScaleX -le 0 -or [double]::IsNaN($dpi.DpiScaleX)) { return 1.0 }
    return [double]$dpi.DpiScaleX
}
function Set-NativePos($win, [double]$X, [double]$Y) {
    $h = Get-Hwnd $win
    if ($h -eq [IntPtr]::Zero) { return }
    # SWP_NOSIZE|SWP_NOZORDER|SWP_NOACTIVATE: do not steal typing focus or resize.
    [WhaleWin32]::SetWindowPos($h, [IntPtr]::Zero, [int][Math]::Round($X), [int][Math]::Round($Y), 0, 0, 0x0001 -bor 0x0004 -bor 0x0010) | Out-Null
}
function Set-NativeRect($win, [double]$X, [double]$Y, [double]$W, [double]$H) {
    # WPF's Left/Top/Width are monitor-relative DIPs. Pin the actual HWND to
    # integral physical pixels after Show so the shared work-area math is exact
    # at fractional DPI (no half-pixel spill past the screen edge).
    # SWP_NOZORDER | SWP_NOACTIVATE; move and size together in one commit.
    [WhaleWin32]::SetWindowPos((Get-Hwnd $win), [IntPtr]::Zero, [int]$X, [int]$Y, [int]$W, [int]$H, 0x0004 -bor 0x0010) | Out-Null
}
function Get-NativeRect($win) {
    $rect = New-Object WhaleWin32+RECT
    if (-not [WhaleWin32]::GetWindowRect((Get-Hwnd $win), [ref]$rect)) { return $null }
    return @{ x = $rect.Left; y = $rect.Top; w = ($rect.Right - $rect.Left); h = ($rect.Bottom - $rect.Top) }
}
function New-PetWindow([string]$Markup, [double]$Width, [double]$Height) {
    $reader = [System.Xml.XmlNodeReader]::new([xml](Get-Content -LiteralPath (Join-Path $PSScriptRoot $Markup) -Raw -Encoding UTF8))
    $win = [System.Windows.Markup.XamlReader]::Load($reader)
    $win.Width = $Width; $win.Height = $Height
    # WPF transparent windows sometimes ignore AllowsTransparency if Show() is
    # called before the handle and layered style exist. Ensure the HWND early.
    [System.Windows.Interop.WindowInteropHelper]::new($win).EnsureHandle() | Out-Null
    return $win
}

function Get-PetDataDir {
    # Optional test seam lets an isolated preview write a disposable profile,
    # never the user's saved position. Production always uses ApplicationData.
    if ($env:DSH_SESSION_BOARD_PET_DATA) { return $env:DSH_SESSION_BOARD_PET_DATA }
    return Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'dsh-session-board-pet'
}
function Update-PetPositionFile {
    $state = $script:PetState
    $native = Get-NativeRect $state.Window
    if ($null -eq $native) { return }
    try {
        $dir = Get-PetDataDir
        [IO.Directory]::CreateDirectory($dir) | Out-Null
        @{ x = $native.x; y = $native.y } | ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $dir 'pet-window.json') -Encoding UTF8
    } catch { }
}
function Get-SavedPosition {
    try {
        $file = Join-Path (Get-PetDataDir) 'pet-window.json'
        if (Test-Path -LiteralPath $file) {
            $saved = Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($null -ne $saved.x -and $null -ne $saved.y) { return @{ x = [double]$saved.x; y = [double]$saved.y } }
        }
    } catch { }
    $work = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
    return @{ x = $work.Right - 116; y = $work.Bottom - 156 }
}

function Get-CurrentArea([double]$X, [double]$Y, [double]$Side) {
    $probe = @{ x = $X; y = $Y; w = $Side; h = $Side }
    return Get-PetWorkArea $probe (Get-PetDisplays)
}

function Write-PetFault([string]$Label, $ErrorRecord) {
    # Host stderr receives each unique fault once. No frame-by-frame logging.
    try {
        $err = if ($null -ne $ErrorRecord) { $ErrorRecord } else { $_ }
        $message = $err.Exception.Message
        if ($script:PetState.LastFaultKey -ne "$Label|$message") {
            $script:PetState.LastFaultKey = "$Label|$message"
            [Console]::Error.WriteLine("$Label : $message")
        }
    } catch { }
}
function Update-WhaleFrame([bool]$Force = $false) {
    try { Update-WhaleFrameCore $Force } catch { Write-PetFault 'frame' $_ }
}
function Update-WhaleFrameCore([bool]$Force = $false) {
    $state = $script:PetState
    $now = Get-MonoMs
    $tapMax = [double]$state.DoubleClickMs
    if ($tapMax -lt 200) { $tapMax = 500.0 }
    if (Test-PetSingleTapReady $state.PendingTapMs $now $tapMax) {
        $state.PendingTapMs = $null
        $state.LastTapMs = $null
        Invoke-WhaleSingleClickAction
    }
    $still = -not [System.Windows.SystemParameters]::ClientAreaAnimation
    $mood = Update-PetMood $state.Mood $state.Sessions $now 1200 $still
    $state.Now = $now
    $name = [string]$mood.Current
    $frame = if ($still) { [int]$script:PetAnimationSpecs[$name].Still } else { Get-PetAnimationFrame $name $mood.Elapsed $false }
    if ($Force -or $name -ne $state.LastAnim -or $frame -ne $state.LastFrame -or $still -ne $state.LastStill) {
        $state.LastFrame = $frame; $state.LastStill = $still; $state.LastAnim = $name
        $size = 176.0
        # The mask is only an input layer underneath the sprite (see cat.xaml).
        # It is exactly the alpha silhouette of the frame, so transparent holes
        # stay click-through and no opaque mask pixels show around the artwork.
        if ($null -ne $state.HitWhale) {
            $maskIndex = $frame % [int]$script:PetAnimationSpecs[$name].Frames
            $state.HitWhale.Background = $script:PetHitBrushes[$name][$maskIndex]
        }
        $sprite = $script:PetSprites[$name]
        $view = $state.Whale
        $view.Source = [System.Windows.Media.Imaging.CroppedBitmap]::new($sprite, [System.Windows.Int32Rect]::new([int]($frame * $size), 0, [int]$size, [int]$size))

    }
    # Accessibility always announces the logical target mood (or cheer while hopping),
    # so assistive tech never hears a blank name during a transition bridge.
    $descKey = if ($name -eq 'cheer') { 'cheer' } elseif ($mood.Logical) { [string]$mood.Logical } else { $name }
    $desc = [string]$script:Strings.States.$descKey
    if ($state.LastHint -ne $desc) {
        $state.LastHint = $desc
        [System.Windows.Automation.AutomationProperties]::SetName($state.Stage, $desc)
        [System.Windows.Automation.AutomationProperties]::SetHelpText($state.Stage, $script:Strings.WhaleHint)
    }
}

function Show-PetBoard {
    try { Show-PetBoardCore } catch { Write-PetFault 'board' $_ }
}
function Show-PetBoardCore {
    # A separate window: never move or transform the whale while opening. The
    # opaque WPF card uses natural content height, clamped by shared layout.
    $state = $script:PetState
    if ($state.Dragging -or $state.Closing -or $state.Disabling) { return }
    $when = Get-MonoMs
    $mood = Update-PetMood $state.Mood $state.Sessions $when 1200
    $rect = Get-NativeRect $state.Window
    if ($null -eq $rect) { return }
    $scale = Get-WhaleScale $state.Window
    $area = Get-CurrentArea $rect.x $rect.y $rect.w
    $b = $state.Board
    $win = $b.Window
    if ($null -eq $win) { throw 'board window was not created' }
    $h = $win.Tag
    # `Visible` records whether the board HWND has already been shown. Keep
    # that fact separate from view bindings: they share this same hashtable.
    $wasShown = $b.Visible -eq $true
    $h.Language = $state.Language
    $h.Disabling = $state.Disabling
    $h.Error = $state.Error
    $h.BusySession = $state.BusySession
    # The board always describes the actual work state; only the whale plays cheer.
    Update-PetBoardView $h ([string]$mood.Logical) $state.Sessions $state.BusySession
    # First estimate content at full width. If compact horizontal space forces
    # a narrower card, remeasure at that width because wrapped detail grows.
    $wantedW = [double]$script:PetLayout.Width
    $natural = Get-PetNaturalBoardHeight $h $wantedW
    $placement = Get-PetPanelPlacement $rect $area $scale $wantedW $natural
    if ($placement.CardWidthDip -lt $wantedW - 0.5) {
        $natural = Get-PetNaturalBoardHeight $h ([double]$placement.CardWidthDip)
        $placement = Get-PetPanelPlacement $rect $area $scale $wantedW $natural
    }
    $cw = [double]$placement.CardWidthDip; $ch = [double]$placement.CardHeightDip
    $h.Card.Width = $cw; $h.Card.Height = $ch
    $h.RoundedClip.Rect = [System.Windows.Rect]::new(0, 0, $cw, $ch)
    $h.RoundedClip.RadiusX = 14; $h.RoundedClip.RadiusY = 14
    $h.HeadLeft.Children[1].Text = $script:Strings.BrandShort
    if ($cw -lt 276) {
        $h.Counts.MaxWidth = [Math]::Max(80, $cw - 122)
        $h.Counts.FontSize = 10
        $h.Chip.Padding = [System.Windows.Thickness]::new(7, 3, 7, 3)
        $h.Body.Margin = [System.Windows.Thickness]::new(12, 10, 12, 8)
        $h.HeadLeft.MaxWidth = [Math]::Max(110, $cw - 48)
        $h.HeadLeft.Children[0].MaxWidth = [Math]::Max(110, $cw - 48)
        $h.HeadLeft.Children[1].MaxWidth = [Math]::Max(110, $cw - 48)
    } else {
        $h.Counts.MaxWidth = 170; $h.Counts.FontSize = 10.5
        $h.Chip.Padding = [System.Windows.Thickness]::new(8, 3, 8, 3)
        $h.Body.Margin = [System.Windows.Thickness]::new(14, 12, 14, 9)
        $h.HeadLeft.MaxWidth = 180
        $h.HeadLeft.Children[0].MaxWidth = 180
        $h.HeadLeft.Children[1].MaxWidth = 180
    }
    # The list ScrollViewer gets its own clipped height. Header/footer remain
    # visible; the panel shows as many rows as fit and scrolls the rest.
    $h.Body.Width = [double]::NaN; $h.Body.Height = [double]::NaN
    $h.Body.ClipToBounds = $false
    # Available grid height = full body minus fixed header and footer. WPF's
    # star row then gives that height to the list; ScrollViewer never sizes up.
    # Keep WPF's own Width/Height in DIPs for its layout engine. Native rect is
    # committed below in physical pixels after Show; fractional DPI positions
    # are never fed back into the layout math.
    # Border and arrow follow the real placement, even when card is narrowed.
    $win.Width = $placement.Outer.w / $scale
    $win.Height = $placement.Outer.h / $scale
    if (-not $wasShown) { $win.Show() }
    $b.Visible = $true
    $h.Visible = $true
    Set-NativeRect $win $placement.Outer.x $placement.Outer.y $placement.Outer.w $placement.Outer.h
    Set-Arrow $h $placement $cw $ch

    # Animate the card inside its fixed clip, rather than animating the native
    # window: alpha/tiny offset never changes the geometry or hit region.
    # Explicitly expose the complete card. All reusable pieces were built once
    # when the hidden host window was created; a fresh Show() must not depend
    # on animation fallback for visibility. Opacity/animation is strictly an
    # enhancement on top of that baseline.
    $h.Card.BeginAnimation([System.Windows.UIElement]::OpacityProperty, $null)
    $h.Card.Visibility = 'Visible'
    $h.Card.Opacity = 1.0
    $win.UpdateLayout()
    $still = -not [System.Windows.SystemParameters]::ClientAreaAnimation
    if (-not $still) {
        # Always open at full opacity. An initial focus feedback uses the
        # transform of a child, never collapsing or hiding a newly opened card.
        $duration = [System.Windows.Duration]::new([TimeSpan]::FromMilliseconds(140))
        $dx = if ($placement.Dir -eq 'left') { 4.0 } elseif ($placement.Dir -eq 'right') { -4.0 } else { 0.0 }
        $dy = if ($placement.Dir -eq 'above') { 4.0 } elseif ($placement.Dir -eq 'below') { -4.0 } else { 0.0 }
        if ($null -ne $h.Arrival) { try { $h.Arrival.BeginAnimation([System.Windows.Media.TranslateTransform]::XProperty, $null); $h.Arrival.BeginAnimation([System.Windows.Media.TranslateTransform]::YProperty, $null) } catch {} }
        $tt = [System.Windows.Media.TranslateTransform]::new($dx, $dy)
        $h.Surface.RenderTransform = $tt
        $h.Arrival = $tt
        $tt.X = $dx; $tt.Y = $dy
        $tt.BeginAnimation([System.Windows.Media.TranslateTransform]::XProperty, [System.Windows.Media.Animation.DoubleAnimation]::new($dx, 0.0, $duration))
        $tt.BeginAnimation([System.Windows.Media.TranslateTransform]::YProperty, [System.Windows.Media.Animation.DoubleAnimation]::new($dy, 0.0, $duration))
        $h.Arrival.X = 0.0; $h.Arrival.Y = 0.0
    }
    $h.Placement = $placement
    $script:PetState.BoardOpen = $true
    $state.LastPlacement = $placement
}
function Set-Arrow($h, $placement, [double]$CardWidth, [double]$CardHeight) {
    $pad = 12.0
    $arrow = [double]$placement.ArrowDip
    $dir = [string]$placement.Dir
    # Convert physical-relative pet center to the transparent board window's
    # DIP coordinates. Pad is included so the triangle base overlaps the card
    # stroke and hides the section it crosses.
    $base = 9.0
    # Polygon.Points / Polyline.Points use WPF's PointCollection, which is
    # exposed under Windows.Media (not Windows.Media.Media3D or Windows.Point).
    $pts = [System.Windows.Media.PointCollection]::new()
    $strokePts = [System.Windows.Media.PointCollection]::new()
    if ($dir -eq 'right' -or $dir -eq 'left') {
        $y = $pad + $arrow
        $cardEdgeX = if ($dir -eq 'right') { $pad } else { $pad + $CardWidth }
        $outX = if ($dir -eq 'right') { $cardEdgeX - 7.0 } else { $cardEdgeX + 7.0 }
        $pts.Add([System.Windows.Point]::new($cardEdgeX - $(if ($dir -eq 'right') { 1 } else { -1 }), $y - $base))
        $pts.Add([System.Windows.Point]::new($outX, $y))
        $pts.Add([System.Windows.Point]::new($cardEdgeX - $(if ($dir -eq 'right') { 1 } else { -1 }), $y + $base))
        $strokePts.Add($pts[0]); $strokePts.Add($pts[1]); $strokePts.Add($pts[2])
        $h.ArrowFill.Points = $pts; $h.ArrowStroke.Points = $strokePts
    } else {
        $x = $pad + $arrow
        $cardEdgeY = if ($dir -eq 'below') { $pad } else { $pad + $CardHeight }
        $outY = if ($dir -eq 'below') { $cardEdgeY - 7.0 } else { $cardEdgeY + 7.0 }
        $pts.Add([System.Windows.Point]::new($x - $base, $cardEdgeY - $(if ($dir -eq 'below') { 1 } else { -1 })))
        $pts.Add([System.Windows.Point]::new($x, $outY))
        $pts.Add([System.Windows.Point]::new($x + $base, $cardEdgeY - $(if ($dir -eq 'below') { 1 } else { -1 })))
        $strokePts.Add($pts[0]); $strokePts.Add($pts[1]); $strokePts.Add($pts[2])
        $h.ArrowFill.Points = $pts; $h.ArrowStroke.Points = $strokePts
    }
    $h.ArrowStroke.Stroke = $h.Card.BorderBrush
    $h.ArrowFill.Fill = Brush '#FF101D32'
}
function Close-PetBoard {
    $b = $script:PetState.Board
    if ($null -ne $b.Window) { $b.Window.Hide() }
    if ($null -ne $b.Window) {
        $b.Window.Tag.Card.BeginAnimation([System.Windows.UIElement]::OpacityProperty, $null)
        $b.Window.Tag.Card.Opacity = 1.0
    }
    $b.Visible = $false
    $script:PetState.BoardOpen = $false
}

function Invoke-PetRefresh {
    # Board content and elapsed labels can change without a new snapshot; placement
    # uses the board's natural height and the latest whale rect, not old geometry.
    $state = $script:PetState
    if ($state.Board.Visible) {
        $wasOpen = $state.BoardOpen
        Show-PetBoard
        $state.BoardOpen = $wasOpen
    }
}
function Update-ElapsedTick {
    $state = $script:PetState
    if ($state.Board.Visible -and -not $state.Dragging) {
        $h = $state.Board.Window.Tag
        Update-PetElapsedLabels $h
        # A new error/busy state can add one line to the footer; allow height
        # to grow to preserve footer legibility. Avoid re-animating every sec.
        $rect = Get-NativeRect $state.Window
        if ($null -ne $rect) {
            $area = Get-CurrentArea $rect.x $rect.y $rect.w
            $scaleNow = Get-WhaleScale $state.Window
            $natural = Get-PetNaturalBoardHeight $h ([double]$script:PetLayout.Width)
            $p = Get-PetPanelPlacement $rect $area $scaleNow ([double]$script:PetLayout.Width) $natural
            if ($p.CardWidthDip -lt ([double]$script:PetLayout.Width - 0.5)) {
                $natural = Get-PetNaturalBoardHeight $h ([double]$p.CardWidthDip)
                $p = Get-PetPanelPlacement $rect $area $scaleNow ([double]$script:PetLayout.Width) $natural
            }
            if ($null -ne $h.Placement -and ($p.Outer.h -ne $h.Placement.Outer.h -or $p.Outer.y -ne $h.Placement.Outer.y -or $p.Dir -ne $h.Placement.Dir)) {
                Show-PetBoard
            }
        }
    }
}

function Request-PetDisable {
    $state = $script:PetState
    if ($state.Disabling) { return }
    $state.Disabling = $true; $state.Error = $null; $state.DisableResult = $null
    Send-PetMessage @{ type = 'disable' }
    Set-BoardFooter
    # Safety fallback: if the Host bridge is gone, never leave a zombie pet that refuses to close.
    $fallback = [System.Windows.Threading.DispatcherTimer]::new()
    $fallback.Interval = [TimeSpan]::FromSeconds(4)
    $fallback.Add_Tick({
        param($s, $e)
        $s.Stop()
        $st = $script:PetState
        if ($st.Disabling -and -not $st.Closing) {
            $st.Closing = $true
            try { Hide-PetBubble } catch {}
            try { Close-PetBoard } catch {}
            $st.Window.Close()
        }
    })
    $fallback.Start()
}
function Set-BoardFooter {
    if ($script:PetState.Disabling -and $null -ne $script:PetState.Board.Window -and -not $script:PetState.Board.Visible) { return }
    $state = $script:PetState
    if ($state.Board.Visible) {
        $h = $state.Board.Window.Tag; $h.Disabling = $state.Disabling; $h.Error = $state.Error; $h.BusySession = $state.BusySession
        Set-PetBoardStatus $h
        Update-ElapsedTick
    }
}
function Open-PetRow([int]$Index) {
    $state = $script:PetState
    if ($state.BusySession -or $state.Disabling -or $state.Error) { return }
    if (-not $state.Board.Visible) { return }
    $rows = $state.Board.Window.Tag.Rows
    if ($Index -lt 0 -or $Index -ge $rows.Count) { return }
    $session = $rows[$Index].Session
    $state.BusySession = [string]$session.id
    $state.BusyAt = Get-Date
    $state.Error = $null
    $state.ActiveRequestId = [guid]::NewGuid().ToString('N')
    Send-PetMessage @{ type = 'open'; sessionId = [string]$session.id; requestId = $state.ActiveRequestId }
    # Pure C# synchronous launch (CreateProcess, a few ms, UseShellExecute=false)
    # asks DSH's own single-instance handler to restore and focus its main window.
    # Never run PowerShell scriptblocks on an unmanaged thread pool worker.
    [void][WhaleWin32]::RequestMainWindowWake([int]$state.MainPid, 2000)
    Set-BoardFooter
}
function Invoke-PetRetry {
    $state = $script:PetState
    if ($state.Disabling) { return }
    if ($state.Error) {
        # Retry means go back to the rows: the user may want another Session,
        # not necessarily the previous click. No error while selecting.
        $state.Error = $null; $state.BusySession = $null; $state.BusyAt = $null; $state.ActiveRequestId = $null
        $script:Strings = Get-PetStrings $state.Language
        Show-PetBoard
    } elseif ($state.BusySession) {
        $script:Strings = Get-PetStrings $state.Language
        Invoke-PetRefresh
    }
}

function Complete-PetRequest([string]$RequestId, [bool]$Ok, [string]$Failure) {
    $state = $script:PetState
    if ($state.ActiveRequestId -ne $RequestId) { return }
    $state.BusySession = $null; $state.BusyAt = $null; $state.ActiveRequestId = $null
    if ($Ok) { $state.Error = $null; Close-PetBoard }
    else { $state.Error = if ($Failure) { $Failure } else { $script:Strings.OpenFailed } }
    Set-BoardFooter
}

function Start-WhaleDrag($sender, $e) {
    $state = $script:PetState
    if ($e.ChangedButton -ne [System.Windows.Input.MouseButton]::Left -or $state.Disabling) { return }
    if ($state.Dragging) { return }
    Hide-PetBubble
    $cursor = Get-PetCursor
    if ($null -eq $cursor) { return }
    $state.Dragging = $true; $state.Moved = $false
    $state.Grab = $cursor
    $state.DragOrigin = Get-NativeRect $state.Window
    if ($null -eq $state.DragOrigin -or $null -eq $state.HitWhale) { Clear-PetDrag; return }
    # The transparent Button under the sprite owns mouse capture. Capture the
    # Button itself here; capturing the canvas is stolen by Button's normal
    # MouseDown handling and looks like an immediate LostMouseCapture.
    if (-not $state.HitWhale.CaptureMouse()) { Clear-PetDrag; return }
    # The tunnel handler makes the whole gesture; do not let Button start a
    # second physical press/Click state alongside our own capture. Assistive
    # technology Invoke still goes straight to the Button's Click handler.
    $state.SuppressButtonClick = $true
    $e.Handled = $true
}
function Move-WhaleDrag($sender, $e) {
    $state = $script:PetState
    if (-not $state.Dragging) { return }
    $cursor = Get-PetCursor
    if ($null -eq $cursor) { return }
    $next = Get-PetDragPosition $state.DragOrigin $state.Grab $cursor
    if (-not $state.Moved -and -not (Test-PetDragRecognized ($next.x - $state.DragOrigin.x) ($next.y - $state.DragOrigin.y))) { return }
    if (-not $state.Moved) {
        # Suspend the board only once a drag is recognized. Keep the logical
        # BoardOpen flag, so a finished drag does not toggle it.
        $state.Moved = $true
        if ($state.Board.Visible) { $state.Board.Window.Hide(); $state.Board.Visible = $false }
    }
    # Every move is absolute relative to the press-time origin, so rounding or
    # a missed pointer sample can never accumulate drift.
    Set-NativePos $state.Window $next.x $next.y
    $state.PendingX = $next.x; $state.PendingY = $next.y
    $e.Handled = $true
}
function Finish-WhaleDrag($sender, $e) {
    $state = $script:PetState
    if (-not $state.Dragging) { return }
    $moved = [bool]$state.Moved
    $pendingX = $state.PendingX; $pendingY = $state.PendingY
    Clear-PetDrag
    if ($state.HitWhale.IsMouseCaptured) { $state.HitWhale.ReleaseMouseCapture() }
    try {
        [void]$state.HitWhale.Dispatcher.BeginInvoke([Action]{ $script:PetState.SuppressButtonClick = $false }, [System.Windows.Threading.DispatcherPriority]::Background)
    } catch { $state.SuppressButtonClick = $false }
    if ($moved) {
        $state.PendingTapMs = $null
        $state.LastTapMs = $null
        $state.TuckedPreferred = $false; $state.SlidOut = $false
        [void](Save-PetStageAt $pendingX $pendingY)
        Update-PetPositionFile
        $e.Handled = $true
        if ($state.BoardOpen) { Show-PetBoard }
        return
    }
    $rect = Get-NativeRect $state.Window
    $cursor = Get-PetCursor
    if (Test-PetCursorInRect $cursor $rect) {
        Register-PetTap (Get-MonoMs)
    }
    $e.Handled = $true
}
function Save-PetStageAt([double]$X, [double]$Y) {
    $state = $script:PetState
    $clamped = @{ x = $X; y = $Y }
    for ($pass = 0; $pass -lt 2; $pass++) {
        $scale = Get-WhaleScale $state.Window
        $area = Get-CurrentArea $clamped.x $clamped.y ([double]$script:PetLayout.StageDip * $scale)
        $clamped = Get-PetClampedStage $clamped.x $clamped.y $scale $area
        Set-NativePos $state.Window $clamped.x $clamped.y
        $w = Get-NativeRect $state.Window
        if ($null -ne $w) { $clamped = @{ x = [double]$w.x; y = [double]$w.y } }
    }
    $state.Window.Left = [double]$clamped.x / (Get-WhaleScale $state.Window)
    $state.Window.Top = [double]$clamped.y / (Get-WhaleScale $state.Window)
    return $clamped
}
function Clear-PetDrag {
    $state = $script:PetState
    $state.Dragging = $false; $state.Moved = $false
    $state.DragOrigin = $null
    $state.PendingX = $null; $state.PendingY = $null; $state.Grab = $null
}
# Coalesce taps into a single decision: one tap fires only after DoubleClickMs
# passes with no second tap, so a double-click never triggers the single-click effect.
function Register-PetTap([double]$NowMs) {
    $state = $script:PetState
    if ($state.Disabling -or $state.Closing) { return }
    $tapMax = [double]$state.DoubleClickMs
    if ($tapMax -lt 200) { $tapMax = 500.0 }
    if (Test-PetDoubleClick $state.LastTapMs $NowMs $tapMax) {
        $state.LastTapMs = $null
        $state.PendingTapMs = $null
        Hide-PetBubble
        Invoke-BoardToggle
    } else {
        $state.LastTapMs = $NowMs
        $state.PendingTapMs = $NowMs
    }
}
function Invoke-WhaleSingleClickAction {
    $state = $script:PetState
    if ($state.Disabling -or $state.Closing) { return }
    # Single click only talks in every state (idle, busy, waiting); it never enters cheer.
    Show-PetBubble (Get-PetTapKind $state.Sessions)
}
function Invoke-WhaleTap {
    try { Invoke-WhaleTapCore } catch { Write-PetFault 'tap' $_ }
}
function Invoke-WhaleTapCore {
    # Assistive-tech Invoke shares the state bubble reaction (idle uses sleep-talk).
    Invoke-WhaleSingleClickAction
}
function Invoke-BoardToggle {
    $state = $script:PetState
    if ($state.Disabling -or $state.Closing -or $state.Dragging) { return }
    $state.PendingTapMs = $null; $state.LastTapMs = $null
    if ($state.TuckedPreferred) { Un-TuckCat }
    if ($state.BoardOpen -and $state.Board.Visible) { Close-PetBoard } else { Show-PetBoard }
}


# ------------------------------------------------------- speech bubble
function Show-PetBubble([string]$Kind) {
    try { Show-PetBubbleCore $Kind } catch { Write-PetFault 'bubble-show' $_ }
}
function Show-PetBubbleCore([string]$Kind) {
    $state = $script:PetState
    $b = $state.Bubble
    if ($null -eq $b -or $null -eq $b.Window -or $state.Closing -or $state.Disabling -or $state.Dragging) { return }
    $pool = if ($Kind -eq 'waiting') { $script:Strings.BubbleWaiting } elseif ($Kind -eq 'idle') { $script:Strings.BubbleIdle } else { $script:Strings.BubbleBusy }
    $text = Select-PetBubbleText $pool ([string]$b.LastText)
    if ([string]::IsNullOrWhiteSpace($text)) { return }

    $card = $b.Card
    $textBlock = $b.TextBlock
    if ($Kind -eq 'waiting') {
        $card.Background = Brush '#FCFFF8EB'; $card.BorderBrush = Brush '#F5B45309'
        $textBlock.Foreground = Brush '#FF92400E'
    } elseif ($Kind -eq 'idle') {
        $card.Background = Brush '#FCFAF5FF'; $card.BorderBrush = Brush '#F58B5CF6'
        $textBlock.Foreground = Brush '#FF5B21B6'
    } else {
        $card.Background = Brush '#FCF0FDF4'; $card.BorderBrush = Brush '#F510B981'
        $textBlock.Foreground = Brush '#FF065F46'
    }
    $textBlock.Text = $text

    # Fit card tightly around text (up to ~210 DIP content width).
    $textBlock.MaxWidth = 192.0
    $card.Width = [double]::NaN; $card.Height = [double]::NaN
    $card.Measure([System.Windows.Size]::new(222.0, 90.0))
    $cw = [Math]::Max(96.0, [Math]::Min(220.0, [double]$card.DesiredSize.Width))
    $ch = [Math]::Max(36.0, [double]$card.DesiredSize.Height)
    $card.Width = $cw; $card.Height = $ch

    $rect = Get-NativeRect $state.Window
    if ($null -eq $rect) { return }
    $scale = Get-WhaleScale $state.Window
    $stageProbe = @{ x = $rect.x; y = $rect.y; w = $rect.w; h = $rect.h }
    $area = Get-CurrentArea $rect.x $rect.y $rect.w
    if ($state.SlidOut -eq $false -and $null -ne $state.TuckedEdge) {
        $visX = Limit-Pet $rect.x $area.x ($area.x + $area.w - 10)
        $stageProbe = @{ x = $visX; y = $rect.y; w = [Math]::Min(36.0, $rect.w); h = $rect.h }
    }
    $placement = Get-PetAdjacentPlacement $stageProbe $area $scale $cw $ch 6.0
    $win = $b.Window
    $win.Width = [double]$placement.Rect.w / $scale
    $win.Height = [double]$placement.Rect.h / $scale
    if (-not $b.Visible) { $win.Show(); $b.Visible = $true }
    Set-NativeRect $win $placement.Rect.x $placement.Rect.y $placement.Rect.w $placement.Rect.h
    $b.LastText = $text
    $b.UntilMs = (Get-MonoMs) + 2400.0
}
function Hide-PetBubble {
    $b = $script:PetState.Bubble
    if ($null -eq $b) { return }
    if ($null -ne $b.Window -and $b.Visible) { $b.Window.Hide() }
    $b.Visible = $false
    $b.UntilMs = 0.0
}
function Update-PetBubble {
    $b = $script:PetState.Bubble
    if ($null -eq $b -or -not $b.Visible) { return }
    if ((Get-MonoMs) -ge [double]$b.UntilMs -or $script:PetState.Closing -or $script:PetState.Disabling) { Hide-PetBubble }
}


# ------------------------------------------------------- edge-tuck hover slide
function Update-PetTuckState {
    # Checked on a fast timer so a tucked cat slides out promptly on hover.
    $state = $script:PetState
    if (-not $state.Ready -or $state.Closing -or $state.Disabling) { return }
    if (-not $state.TuckedPreferred) { return }
    $cursor = Get-PetCursor
    $rect = Get-NativeRect $state.Window
    if ($null -eq $cursor -or $null -eq $rect) { return }
    $nowMs = Get-MonoMs

    # Edge-tuck behavior: slide out when hovered, tuck back 1.1s after cursor leaves.
    $area = Get-CurrentArea $rect.x $rect.y $rect.w
    $fullX = if ($state.TuckedEdge -eq 'left') { [double]$area.x } else { [double]($area.x + $area.w - $rect.w) }
    $inWindow = Test-PetCursorInRect $cursor $rect
    if ($inWindow -and -not $state.SlidOut) {
        $state.SlidOut = $true
        $state.HideTuckAt = $null
        Set-NativePos $state.Window $fullX $rect.y
        if ($state.BoardOpen) { Show-PetBoard }
    } elseif ($state.SlidOut) {
        $curRect = Get-NativeRect $state.Window
        if (-not (Test-PetCursorInRect $cursor $curRect) -and -not $state.Dragging) {
            if ($null -eq $state.HideTuckAt) { $state.HideTuckAt = $nowMs }
            elseif (($nowMs - $state.HideTuckAt) -gt 1100.0 -and -not $state.MenuOpen) { Un-TuckCat $true }
        } else {
            $state.HideTuckAt = $null
        }
    }
}

function Set-TuckCat {
    # Place the cat against its nearest screen edge leaving ~36 DIP peeking out.
    $state = $script:PetState
    if ($state.Disabling -or $state.Closing) { return }
    $rect = Get-NativeRect $state.Window
    if ($null -eq $rect) { return }
    Hide-PetBubble
    if ($state.BoardOpen) { Close-PetBoard }
    $area = Get-CurrentArea $rect.x $rect.y $rect.w
    $scale = Get-WhaleScale $state.Window
    $edge = Get-PetNearestEdge $rect $area
    $state.TuckedEdge = $edge
    $state.TuckedPreferred = $true
    $state.SlidOut = $false
    # Side-coding pose has the cat's head on the left of the stage; anchor the left-edge
    # peek slice to stage DIP x=8..44 so the cat's face (not the laptop) stays visible.
    $subjectLeft = if ([string]$state.Mood.Logical -eq 'coding') { 8.0 } else { $null }
    $tuckedX = Get-PetEdgeTuckX $rect $area $edge 36.0 $subjectLeft
    Set-NativePos $state.Window $tuckedX $rect.y
    # Keep native WPF Left in sync so later layout passes never snap it back onscreen.
    $state.Window.Left = $tuckedX / $scale
    $state.Window.Top = $rect.y / $scale
}

function Un-TuckCat([bool]$ToTuckedSpot = $false) {
    $state = $script:PetState
    $rect = Get-NativeRect $state.Window
    if ($null -eq $rect) { return }
    $scale = Get-WhaleScale $state.Window
    $area = Get-CurrentArea $rect.x $rect.y $rect.w
    $fullX = if ($state.TuckedEdge -eq 'left') { [double]$area.x } else { [double]($area.x + $area.w - $rect.w) }
    $state.SlidOut = $false; $state.HideTuckAt = $null
    if (-not $ToTuckedSpot) {
        $state.TuckedPreferred = $false
        $state.TuckedEdge = $null
    }
    $state.Window.Left = $fullX / $scale
    Set-NativePos $state.Window $fullX $rect.y
    if (-not $ToTuckedSpot) { Update-PetPositionFile }
}

# ------------------------------------------------------- right-click menu
function Get-PetMenuItemTemplate {
    if ($null -ne $script:PetMenuItemTemplate) { return $script:PetMenuItemTemplate }
    # Note: xmlns:x is required by TargetType="MenuItem" style parsing; apply this
    # template only to MenuItem instances (never ContextMenu.ItemContainerStyle,
    # which WPF also applies to Separator and throws InvalidOperationException).
    $styleXml = @"
<Style xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml" TargetType="MenuItem">
  <Setter Property="Template">
    <Setter.Value>
      <ControlTemplate TargetType="MenuItem">
        <Border x:Name="Bd" Background="{TemplateBinding Background}" CornerRadius="7" Padding="{TemplateBinding Padding}">
          <ContentPresenter ContentSource="Header" VerticalAlignment="Center"/>
        </Border>
        <ControlTemplate.Triggers>
          <Trigger Property="IsHighlighted" Value="True">
            <Setter TargetName="Bd" Property="Background" Value="#24FFFFFF"/>
          </Trigger>
        </ControlTemplate.Triggers>
      </ControlTemplate>
    </Setter.Value>
  </Setter>
</Style>
"@
    $script:PetMenuItemTemplate = ([System.Windows.Markup.XamlReader]::Load([Xml.XmlNodeReader]::new([xml]$styleXml))).Setters[0].Value
    return $script:PetMenuItemTemplate
}

function New-PetMenuItem([string]$Header, [scriptblock]$OnClick) {
    $mi = [System.Windows.Controls.MenuItem]::new()
    $mi.Template = Get-PetMenuItemTemplate
    $mi.Header = $Header
    $mi.Padding = [System.Windows.Thickness]::new(14, 8, 20, 8)
    $mi.FontSize = 12
    $mi.Foreground = Brush '#FFE2E8F0'
    $mi.Background = [System.Windows.Media.Brushes]::Transparent
    $mi.Add_Click($OnClick)
    return $mi
}

function Show-PetContextMenu {
    try {
        $state = $script:PetState
        if ($state.Disabling -or $state.Closing) { return }
        $state.MenuOpen = $true
        $t = $script:Strings
        # Do not attach via Window.ContextMenu (auto service + manual handler would
        # open twice). Build and open one Popup manually on PreviewMouseRightButtonUp.
        $cm = [System.Windows.Controls.ContextMenu]::new()
        $cm.FontFamily = [System.Windows.Media.FontFamily]::new('Microsoft YaHei UI')
        $cm.PlacementTarget = $state.Window
        $cm.Placement = [System.Windows.Controls.Primitives.PlacementMode]::MousePoint
        $cm.Background = Brush '#F50F1828'
        $cm.BorderBrush = Brush '#FF334866'
        $cm.BorderThickness = [System.Windows.Thickness]::new(1)
        $cm.Padding = [System.Windows.Thickness]::new(4)
        $cm.Add_Closed({ $script:PetState.MenuOpen = $false; $script:PetState.ActiveMenu = $null })

        $boardLabel = if ($state.BoardOpen -and $state.Board.Visible) { [string]$t.MenuCloseBoard } else { [string]$t.MenuOpenBoard }
        $miBoard = New-PetMenuItem $boardLabel { Invoke-BoardToggle }
        $cm.Items.Add($miBoard) | Out-Null

        $sep1 = [System.Windows.Controls.Separator]::new()
        $sep1.Background = Brush '#334766'; $sep1.Margin = [System.Windows.Thickness]::new(8, 2, 8, 2)
        $cm.Items.Add($sep1) | Out-Null

        if ($state.TuckedPreferred) {
            $miTuck = New-PetMenuItem ([string]$t.MenuEdgeRestore) { Un-TuckCat $false }
        } else {
            $miTuck = New-PetMenuItem ([string]$t.MenuEdgeTuck) { Set-TuckCat }
        }
        $cm.Items.Add($miTuck) | Out-Null

        $sep2 = [System.Windows.Controls.Separator]::new()
        $sep2.Background = Brush '#334766'; $sep2.Margin = [System.Windows.Thickness]::new(8, 2, 8, 2)
        $cm.Items.Add($sep2) | Out-Null

        $miHide = New-PetMenuItem ([string]$t.MenuHide) { Request-PetDisable }
        $miHide.Foreground = Brush '#FFFCA5A5'
        $cm.Items.Add($miHide) | Out-Null

        # PlacementTarget must be a visual inside this window (HitWhale covers the sprite).
        # Override ContextMenu chrome too: WPF's default ContextMenu template reserves
        # an opaque white ~26px icon gutter on the left. Render only the dark rounded card.
        $menuChromeXml = @"
<ControlTemplate xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" TargetType="ContextMenu">
  <Border Background="{TemplateBinding Background}" BorderBrush="{TemplateBinding BorderBrush}" BorderThickness="{TemplateBinding BorderThickness}" CornerRadius="10" Padding="{TemplateBinding Padding}">
    <ItemsPresenter/>
  </Border>
</ControlTemplate>
"@
        $cm.Template = [System.Windows.Markup.XamlReader]::Load([Xml.XmlNodeReader]::new([xml]$menuChromeXml))
        $cm.PlacementTarget = $state.HitWhale
        $cm.IsOpen = $true
    } catch {
        $script:PetState.MenuOpen = $false
        if ($null -ne $state.ActiveMenu) {
            try { $state.ActiveMenu.IsOpen = $false } catch {}
            $state.ActiveMenu = $null
        }
        Write-PetFault 'context-menu' $_
    }
}


function Receive-PetSnapshot($message) {
    $state = $script:PetState
    $sessions = @($message.sessions | Where-Object { $null -ne $_ -and $_.id -and ($_.status -eq 'waiting' -or $_.status -eq 'running') })
    $state.Sessions = $sessions
    $msgLang = if ($message.language) { ([string]$message.language).ToLowerInvariant() } else { 'en' }
    $state.Language = if ($msgLang.StartsWith('zh')) { 'zh' } elseif ($msgLang.Contains('-')) { $msgLang.Split('-')[0] } else { $msgLang }
    $script:Strings = Get-PetStrings $state.Language
    Update-WhaleFrame
    if ($state.Board.Visible) {
        # Do not recreate every row for identical snapshots. If sessions changed,
        # keep the board's open state and current keyboard focus when possible.
        $keepId = $null
        if ($state.Board.Window.IsKeyboardFocusWithin) {
            $focus = [System.Windows.Input.Keyboard]::FocusedElement
            if ($focus -is [System.Windows.Controls.Button] -and $null -ne $focus.Tag -and $focus.Tag.Id) { $keepId = [string]$focus.Tag.Id }
        }
        $h = $state.Board.Window.Tag
        $oldSig = Get-PetBoardSignature $h.Sessions
        $newSig = Get-PetBoardSignature $state.Sessions
        if ($oldSig -ne $newSig) {
            Show-PetBoard
            if ($keepId) {
                $match = $state.Board.Window.Tag.Rows | Where-Object { $_.Button.Tag.Id -eq $keepId } | Select-Object -First 1
                if ($null -ne $match) { $match.Button.Focus() | Out-Null }
            }
        } else {
            # Same rows, possibly language or mood changed: update chip/counts.
            Show-PetBoard
        }
    }
}
function Get-PetBoardSignature($sessions) {
    return (@($sessions | ForEach-Object { "$($_.id)|$($_.status)|$($_.title)|$($_.project)|$($_.detail)" }) -join "
")
}

function Receive-PetMessage($message) {
    $state = $script:PetState
    switch ([string]$message.type) {
        'state' { Receive-PetSnapshot $message }
        'openResult' { Complete-PetRequest ([string]$message.requestId) ($message.ok -eq $true) ([string]$message.error) }
        'disableResult' {
            if ($message.ok -eq $true) { $state.Closing = $true; Hide-PetBubble; Close-PetBoard; $state.Window.Close(); return }
            $state.Disabling = $false
            if ($message.ok -ne $true) { $state.Error = if ($message.error) { [string]$message.error } else { $script:Strings.DisableFailed }; Set-BoardFooter }
        }
        'shutdown' { $state.Closing = $true; Hide-PetBubble; Close-PetBoard; $state.Window.Close() }
    }
}

# --------------------------------------------------------------- resources
$script:Strings = Get-PetStrings 'en'
$sprites = @{}
$frameDir = Join-Path $PSScriptRoot 'frames'
foreach ($name in Get-PetAnimationNames) {
    $sprites[$name] = [System.Windows.Media.Imaging.BitmapFrame]::Create([Uri]::new((Join-Path $frameDir ($name + '.png')), [UriKind]::Absolute), [System.Windows.Media.Imaging.BitmapCreateOptions]::None, [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad)
}
$script:PetSprites = $sprites
$hitBrushes = @{}
$maskDir = Join-Path $PSScriptRoot 'hit-masks'
foreach ($name in Get-PetAnimationNames) {
    $hitBrushes[$name] = @()
    for ($i = 0; $i -lt [int]$script:PetAnimationSpecs[$name].Frames; $i++) {
        $mask = [System.Windows.Media.Imaging.BitmapFrame]::Create([Uri]::new((Join-Path $maskDir ($name + '-' + $i + '.png')), [UriKind]::Absolute), [System.Windows.Media.Imaging.BitmapCreateOptions]::None, [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad)
        $brush = [System.Windows.Media.ImageBrush]::new($mask)
        $brush.Stretch = [System.Windows.Media.Stretch]::Fill
        $brush.Freeze()
        $hitBrushes[$name] += $brush
    }
}
$script:PetHitBrushes = $hitBrushes

$window = New-PetWindow 'cat.xaml' ([double]$script:PetLayout.StageDip) ([double]$script:PetLayout.StageDip)
$window.Tag = $script:PetState
$script:PetState.Window = $window
$script:PetState.Stage = $window.FindName('Stage')
$script:PetState.Whale = $window.FindName('Whale')
$script:PetState.HitWhale = $window.FindName('HitWhale')
# Tunnel at the window. Press captures the Button under the sprite. Release
# either moves the whale without a Click, or registers one tap (deferred).
$window.Add_PreviewMouseLeftButtonDown({ param($sender, $e) try { Start-WhaleDrag $sender $e } catch { Write-PetFault 'pointer-down' $_ } })
$window.Add_PreviewMouseMove({ param($sender, $e) if ($script:PetState.Dragging) { try { Move-WhaleDrag $sender $e } catch { Write-PetFault 'pointer-move' } } })
$window.Add_PreviewMouseLeftButtonUp({ param($sender, $e) if ($script:PetState.Dragging) { try { Finish-WhaleDrag $sender $e } catch { Write-PetFault 'pointer-up' $_ } } })
# Physical pointer taps go exclusively through Preview* + Finish-WhaleDrag so
# double-click coalescing stays in one place. Button.Click only handles UIA Invoke.
$script:PetState.HitWhale.Add_Click({
    if ($script:PetState.SuppressButtonClick -or $script:PetState.Dragging) { return }
    Invoke-WhaleSingleClickAction
})
$window.Add_PreviewMouseRightButtonUp({ param($sender, $e) try { $script:PetState.PendingTapMs = $null; $script:PetState.LastTapMs = $null; Hide-PetBubble; Show-PetContextMenu; $e.Handled = $true } catch { $script:PetState.MenuOpen = $false; Write-PetFault 'right-click' $_ } })
$window.Add_LostMouseCapture({
    param($sender, $e)
    $state = $script:PetState
    if (-not $state.Dragging) { return }
    $moved = [bool]$state.Moved
    $pendingX = $state.PendingX; $pendingY = $state.PendingY
    Clear-PetDrag
    try {
        if ($moved) { [void](Save-PetStageAt $pendingX $pendingY); Update-PetPositionFile }
        if ($state.BoardOpen) { Show-PetBoard }
    } catch { Write-PetFault 'capture-lost' $_ }
})
# Display / work-area changes can move the usable boundaries without generating
# a whale window move (e.g. taskbar auto-hide or resolution change). Debounce a
# single reconcile and clamp the full stage; do not steal keyboard focus.
$displayTimer = [System.Windows.Threading.DispatcherTimer]::new()
$displayTimer.Interval = [TimeSpan]::FromMilliseconds(160)
$displayTimer.Add_Tick({
    $displayTimer.Stop()
    $state = $script:PetState
    if (-not $state.Ready -or $state.Dragging -or $state.Closing) { return }
    $rect = Get-NativeRect $state.Window
    if ($null -eq $rect) { return }
    $scale = Get-WhaleScale $state.Window
    $area = Get-CurrentArea $rect.x $rect.y ([double]$script:PetLayout.StageDip * $scale)
    $fixed = Get-PetClampedStage $rect.x $rect.y $scale $area
    if ($fixed.x -ne $rect.x -or $fixed.y -ne $rect.y) {
        Set-NativePos $state.Window $fixed.x $fixed.y
        Set-NativeRect $state.Window $fixed.x $fixed.y $fixed.w $fixed.h
        Update-PetPositionFile
    }
    if ($state.BoardOpen -and $state.Board.Visible) { Show-PetBoard }
})
$displayTimer.Start()
$window.Add_LocationChanged({
    # External moves (Win+arrow, taskbar / resolution changes) are picked up
    # after they stop. Ours during drag are handled explicitly on release.
    if ($script:PetState.Ready -and -not $script:PetState.Dragging) { $displayTimer.Stop(); $displayTimer.Start() }
})
$window.Add_DpiChanged({ if ($script:PetState.Ready -and -not $script:PetState.Dragging) { $displayTimer.Stop(); $displayTimer.Start() } })
# LocationChanged and DpiChanged settle on the DispatcherTimer; also poll the
# known display topology at low frequency rather than registering the static
# WinFX SystemEvents sink (which can block the PowerShell UI thread here).
$script:DisplaySignature = ''
$script:DisplayWatch = [System.Windows.Threading.DispatcherTimer]::new()
$script:DisplayWatch.Interval = [TimeSpan]::FromSeconds(2)
$script:DisplayWatch.Add_Tick({
    try {
        $state = $script:PetState
        if (-not $state.Ready -or $state.Dragging -or $state.Closing) { return }
        $signature = (@([System.Windows.Forms.Screen]::AllScreens | ForEach-Object { "$($_.DeviceName):$($_.Bounds):$($_.WorkingArea)" }) -join '|')
        if ($signature -ne $script:DisplaySignature) {
            $script:DisplaySignature = $signature
            $displayTimer.Stop(); $displayTimer.Start()
            Update-WhaleFrame $false
        }
    } catch { }
})
$script:DisplayWatch.Start()

# Board is created hidden. It is owned as a child of the whale's topmost
# z-order but remains an independent HWND with its own keyboard focus, so the
# whale never blinks away or becomes a popup.
$boardWin = New-PetWindow 'board.xaml' 310 344
$boardWin.Owner = $window
$boardWin.ShowActivated = $true
$board = @{ Window = $boardWin; Canvas = $null; Card = $null; Visible = $false; Disabling = $false; Error = $null; BusySession = $null; Rows = @(); Language = 'zh'; Placement = $null }
$boardWin.Tag = $board
$script:PetState.Board = $board
New-PetBoardChrome $board
$board.ArrowStroke.Stroke = Brush '#FF365578'
$board.ArrowFill.Fill = Brush '#FF101D32'
# Clicking another app does not destroy the board. Clicking the whale toggles
# it explicitly, Esc or its close control hides it, and right-click is a quick
# hide for keyboard/mouse convenience. The board remains independently reusable.
$boardWin.Add_MouseRightButtonUp({ if ($script:PetState.BoardOpen) { Close-PetBoard } })

# Click feedback bubble: owned by the cat window, non-activating and click-through.
$bubbleWin = New-PetWindow 'bubble.xaml' 220 56
$bubbleWin.Owner = $window
$script:PetState.Bubble = @{
    Window = $bubbleWin; Visible = $false; LastText = ''; UntilMs = 0.0
    Card = $bubbleWin.FindName('BubbleCard'); TextBlock = $bubbleWin.FindName('BubbleText')
}

$tuckTimer = [System.Windows.Threading.DispatcherTimer]::new()
$tuckTimer.Interval = [TimeSpan]::FromMilliseconds(60)
$tuckTimer.Add_Tick({ try { Update-PetTuckState; Update-PetBubble } catch { Write-PetFault 'tuck-tick' $_ } })
$tuckTimer.Start()

$script:PetState.Mood = @{ Logical = 'sleeping'; Foreground = $null; CheerUntil = 0.0; PlayStarted = 0.0; Elapsed = 0.0; Current = 'sleeping'; Changed = $true; BridgeFrom = $null; BridgeTo = $null }
$saved = Get-SavedPosition
$stageSide = [double]$script:PetLayout.StageDip
$area = Get-CurrentArea $saved.x $saved.y $stageSide
$window.Show()
$nativeScale = Get-WhaleScale $window
$area = Get-CurrentArea $saved.x $saved.y ($stageSide * $nativeScale)
$clamped = Get-PetClampedStage $saved.x $saved.y $nativeScale $area
$window.Left = $clamped.x / $nativeScale; $window.Top = $clamped.y / $nativeScale
$window.Width = $stageSide; $window.Height = $stageSide
Set-NativePos $window $clamped.x $clamped.y
Set-NativeRect $window $clamped.x $clamped.y ([Math]::Round($stageSide * $nativeScale)) ([Math]::Round($stageSide * $nativeScale))
$script:PetState.Ready = $true
Update-WhaleFrame $true
Update-PetPositionFile

# 8 ms stretch: the paint step is free unless the desired frame index changes.
# Timer jitter never shifts musicality: deadlines are absolute elapsed time.
$renderTimer = [System.Windows.Threading.DispatcherTimer]::new([System.Windows.Threading.DispatcherPriority]::Render, [System.Windows.Threading.Dispatcher]::CurrentDispatcher)
$renderTimer.Interval = [TimeSpan]::FromMilliseconds(8)
$renderTimer.Add_Tick({ Update-WhaleFrame $false })
$renderTimer.Start()
$second = [System.Windows.Threading.DispatcherTimer]::new()
$second.Interval = [TimeSpan]::FromSeconds(1)
$second.Add_Tick({
    $state = $script:PetState
    if ($state.BusyAt -and ((Get-Date) - $state.BusyAt).TotalMilliseconds -gt 8000) {
        $state.BusySession = $null; $state.BusyAt = $null; $state.ActiveRequestId = $null; $state.Error = $script:Strings.OpenFailed
        Set-BoardFooter
    }
    Update-ElapsedTick
})
$second.Start()

# Socket bridge: same loopback-only, random-token design as the original pet.
# Connection flags are read on the dispatcher; no PS scriptblock runs on .NET threads.
if (-not ('WhaleBridge' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Collections.Concurrent;
using System.IO;
using System.Net.Sockets;
using System.Text;
public static class WhaleBridge {
    public static BlockingCollection<string> Lines = new BlockingCollection<string>(1024);
    public static TcpClient Client;
    public static StreamWriter Writer;
    public static volatile bool Connected;
    public static volatile bool Failed;
    public static volatile bool Closed;
    public static void Start(int port, string token) {
        var t = new System.Threading.Thread(() => {
            try {
                Client = new TcpClient(); Client.Connect("127.0.0.1", port);
                var stream = Client.GetStream();
                var bytes = Encoding.UTF8.GetBytes(token + "\n");
                stream.Write(bytes, 0, bytes.Length); stream.Flush();
                Writer = new StreamWriter(stream, new UTF8Encoding(false)) { AutoFlush = true };
                Connected = true;
                var reader = new StreamReader(stream, new UTF8Encoding(false));
                string line; while ((line = reader.ReadLine()) != null) { if (line.Length > 0) Lines.Add(line); }
            } catch { Failed = true; }
            Closed = true; Lines.CompleteAdding();
        }) { IsBackground = true }; t.Start();
    }
    public static void Send(string json) { try { var w = Writer; if (w != null) w.Write(json + "\n"); } catch { Failed = true; } }
}
'@
}
[WhaleBridge]::Start($Port, $Token)
function Send-PetMessage([hashtable]$Message) {
    $json = $Message | ConvertTo-Json -Depth 8 -Compress
    [WhaleBridge]::Send($json)
}
$drain = [System.Windows.Threading.DispatcherTimer]::new()
$drain.Interval = [TimeSpan]::FromMilliseconds(100)
$drain.Add_Tick({
    try {
        $state = $script:PetState
        if ([WhaleBridge]::Failed -and -not [WhaleBridge]::Connected) { $state.Closing = $true; $window.Close(); return }
        if (-not $state.HelloSent -and [WhaleBridge]::Connected) {
            $state.HelloSent = $true
            Send-PetMessage @{ type = 'ready' }
        }
        $line = $null
        while ([WhaleBridge]::Lines.TryTake([ref]$line)) {
            if ($line.Length -eq 0) { continue }
            try { Receive-PetMessage ($line | ConvertFrom-Json) }
            catch { Write-PetFault 'message' $_ }
        }
        if ([WhaleBridge]::Closed) { $state.Closing = $true; Close-PetBoard; $window.Close() }
    } catch { Write-PetFault 'drain' $_ }
})
$drain.Start()
$window.Add_Closing({
    $state = $script:PetState
    $renderTimer.Stop(); $second.Stop(); $drain.Stop(); $displayTimer.Stop(); $script:DisplayWatch.Stop(); if ($null -ne $tuckTimer) { $tuckTimer.Stop() }; if ($null -ne $bubbleWin) { $bubbleWin.Hide() }
    $state.Closing = $true
    Update-PetPositionFile
    try { if ($null -ne $boardWin -and $boardWin.IsVisible) { $boardWin.Hide() } } catch {}
})
# Shutdown is driven by the whale window. Do not let closing owned windows
# interfere with Window.Closing or prevent the owned HWNDs from being destroyed.
$window.Add_Closed({ $window.Dispatcher.InvokeShutdown() })
$timer = $renderTimer
try {
    [System.Windows.Threading.Dispatcher]::Run()
} catch { Write-PetFault 'pump' $_ }
if ($null -ne $script:PetState.Mood) {
    try { Update-PetPositionFile } catch {}
}
