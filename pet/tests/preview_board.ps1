param([string]$OutDir = (Join-Path $env:TEMP 'cat-preview'))
# Renders the actual WPF views offline on desk-like backdrops for design review.
# Does not create native windows, read input, touch settings or saved positions.
$ErrorActionPreference = 'Stop'
$previewClock = [Diagnostics.Stopwatch]::StartNew(); function Get-MonoMs { return $previewClock.Elapsed.TotalMilliseconds }
Add-Type -AssemblyName PresentationCore, PresentationFramework, WindowsBase, System.Windows.Forms
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$petDir = Join-Path $root 'pet'
. (Join-Path $petDir 'layout.ps1'); . (Join-Path $petDir 'animation.ps1'); . (Join-Path $petDir 'interaction.ps1'); . (Join-Path $petDir 'board_theme.ps1'); . (Join-Path $petDir 'board_ui.ps1'); . (Join-Path $petDir 'board_content.ps1'); . (Join-Path $petDir 'strings.ps1')

function Close-PetBoard {}
function Open-PetRow([int]$Index) {}
function Invoke-PetRetry {}
function Request-PetDisable {}
$full = Get-Content -LiteralPath (Join-Path $petDir 'pet.ps1') -Raw -Encoding UTF8
$s = $full.IndexOf('function Show-PetBoard {'); $e = $full.IndexOf('function Set-Arrow(', $s)
$block = $full.Substring($s, $e - $s)
function Get-NativeRect($win) { return @{ x = $script:StagePos.x; y = $script:StagePos.y; w = 88; h = 88 } }
function Get-WhaleScale($win) { return 1.0 }
function Get-CurrentArea([double]$X, [double]$Y, [double]$Side) { return @{ x = 0; y = 0; w = 1920; h = 1040 } }
function Set-NativePos($win, [double]$X, [double]$Y) {}
function Set-NativeRect($win, [double]$X, [double]$Y, [double]$W, [double]$H) {}
Invoke-Expression $block
$s2 = $full.IndexOf('function Set-Arrow('); $e2 = $full.IndexOf('function Close-PetBoard', $s2)
Invoke-Expression $full.Substring($s2, $e2 - $s2)

function Get-PetVisual([string]$xaml, [double]$w, [double]$h) {
    $win = [System.Windows.Markup.XamlReader]::Load([Xml.XmlNodeReader]::new([xml](Get-Content -LiteralPath (Join-Path $petDir $xaml) -Raw -Encoding UTF8)))
    $win.Width = $w; $win.Height = $h
    return $win
}
$boardWin = Get-PetVisual 'board.xaml' 310 344
$board = @{ Window = $boardWin; Canvas = $null; Card = $null; Visible = $false; Disabling = $false; Error = $null; BusySession = $null; Rows = @(); Language = 'zh'; Placement = $null; Outer = @(); DisableText = '' }
$boardWin.Tag = $board; New-PetBoardChrome $board
$board.ArrowFill.Fill = Brush '#FF101D32'

$catWin = Get-PetVisual 'cat.xaml' 88 88

$script:Strings = Get-PetStrings 'zh'
$mood = @{ Logical = 'coding'; Foreground = $null; CheerUntil = 0.0; PlayStarted = 0.0; Elapsed = 0.0; Current = 'coding'; Changed = $false }
$script:PetState = @{ Mood = $mood; Sessions = @(); Language = 'zh'; Dragging = $false; Closing = $false; BoardOpen = $false; Board = $board; Window = $catWin; BusySession = $null; Error = $null; Disabling = $false; LastFrame = -1; LastStill = $false; Now = 0.0; LastHint = $null }
$script:StagePos = @{ x = 52; y = 124 }
$nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
function Make-Session([string]$id,[string]$title,[string]$project,[string]$status,[string]$detail,[long]$elapsed) {
    return [pscustomobject]@{ id=$id; title=$title; project=$project; status=$status; detail=$detail; startedAt=$nowMs - $elapsed }
}
$script:PetSprites = @{}
foreach ($nm in (Get-PetAnimationNames)) {
    $script:PetSprites[$nm] = [System.Windows.Media.Imaging.BitmapFrame]::Create([Uri]::new((Join-Path $petDir ("frames\" + $nm + ".png")), [UriKind]::Absolute), [System.Windows.Media.Imaging.BitmapCreateOptions]::None, [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad)
}
$script:PetHitBrushes = @{}
$script:PetState.HitWhale = $null; $script:PetState.Stage = $catWin.FindName('Stage'); $script:PetState.Whale = $catWin.FindName('Whale')
$s3 = $full.IndexOf('function Update-WhaleFrame('); $e3 = $full.IndexOf('function Show-PetBoard {', $s3)
Invoke-Expression $full.Substring($s3, $e3 - $s3)

if (-not (Test-Path $OutDir)) { [IO.Directory]::CreateDirectory($OutDir) | Out-Null }
$runningA = Make-Session 'a' 'Refactor auth callback' 'session-board' 'running' '' 252000
$runningB = Make-Session 'c' 'Polish cat sprite frames' 'cat / sprites' 'running' '' 48000
$waitA = Make-Session 'b' 'Release changelog check' 'studio / release' 'waiting' 'Approve Bash: pnpm test' 36000
$waitB = Make-Session 'g' 'Confirm multi-monitor layout' 'product / roadmap' 'waiting' 'Choose: edge tuck or floating board' 95000

function Draw-CatToBitmap([string]$Mode, [int]$FrameIndex) {
    $spec = $script:PetAnimationSpecs[$Mode]
    $spec.Frames = 99  # allow arbitrary still selection via Still below
    $savedStill = $spec.Still
    $spec.Still = $FrameIndex
    $catWin.Width = 88; $catWin.Height = 88
    $script:PetState.Stage.Width = 88; $script:PetState.Stage.Height = 88
    $script:PetState.Whale.Width = 88; $script:PetState.Whale.Height = 88
    # Simpler direct crop draw avoids touching mood state machine:
    $spec.Still = $savedStill
    $tile = [System.Windows.Media.Imaging.CroppedBitmap]::new($script:PetSprites[$Mode], [System.Windows.Int32Rect]::new($FrameIndex * 176, 0, 176, 176))
    $dv = [System.Windows.Media.DrawingVisual]::new(); $dc = $dv.RenderOpen()
    $dc.DrawImage($tile, [System.Windows.Rect]::new(0, 0, 88, 88)); $dc.Close()
    $bmp = [System.Windows.Media.Imaging.RenderTargetBitmap]::new(88, 88, 96, 96, [System.Windows.Media.PixelFormats]::Pbgra32)
    $bmp.Render($dv); return $bmp
}

function Save-Sheet([string]$Name, [string]$Mood, [int]$CatFrame, $Sessions, [bool]$ShowBoard, [string]$Bg = 'dark') {
    $script:StagePos = @{ x = 150; y = 330 }
    $script:PetState.Sessions = @($Sessions)
    $script:PetState.BoardOpen = $ShowBoard
    $board.Visible = $false
    $boardWin.Hide() 2>$null
    if ($ShowBoard) {
        Show-PetBoard
        $board.Card.BeginAnimation([System.Windows.UIElement]::OpacityProperty, $null); $board.Card.Opacity = 1.0
        $board.Surface.RenderTransform = [System.Windows.Media.Transform]::Identity
        $boardWin.UpdateLayout()
    }
    $catBmp = Draw-CatToBitmap $Mood $CatFrame
    $minX = 0; $minY = 240; $w = 760; $h = 250
    if ($ShowBoard) {
        $outer = $board.Placement.Outer
        $minX = [Math]::Min(30, $outer.x - 30); $minY = [Math]::Min(240, $outer.y - 40)
        $w = [int]([Math]::Max(760, $outer.x + $outer.w + 60) - $minX)
        $h = [int]([Math]::Max(250, $outer.y + $outer.h + 60) - $minY)
    }

    $dv = [System.Windows.Media.DrawingVisual]::new(); $dc = $dv.RenderOpen()
    if ($Bg -eq 'dark') {
        $brush = [System.Windows.Media.LinearGradientBrush]::new([System.Windows.Media.Color]::FromArgb(255, 28, 38, 56), [System.Windows.Media.Color]::FromArgb(255, 15, 22, 36), 70)
    } else {
        $brush = [System.Windows.Media.LinearGradientBrush]::new([System.Windows.Media.Color]::FromArgb(255, 242, 244, 249), [System.Windows.Media.Color]::FromArgb(255, 216, 224, 236), 90)
    }
    $dc.DrawRectangle($brush, $null, [System.Windows.Rect]::new(0, 0, $w, $h))
    # faux desktop window bars for context
    for ($i = 0; $i -lt 5; $i++) {
        $c = if ($Bg -eq 'dark') { [System.Windows.Media.Color]::FromArgb(50, 148, 163, 184) } else { [System.Windows.Media.Color]::FromArgb(90, 148, 163, 184) }
        $dc.DrawRoundedRectangle([System.Windows.Media.SolidColorBrush]::new($c), $null, [System.Windows.Rect]::new(24, 22 + $i * 26, 280 - $i * 30, 10), 5, 5)
    }
    if ($ShowBoard -and $null -ne $board.Placement) {
        $outer = $board.Placement.Outer
        $bbmp = [System.Windows.Media.Imaging.RenderTargetBitmap]::new([int]$outer.w, [int]$outer.h, 96, 96, [System.Windows.Media.PixelFormats]::Pbgra32)
        $fullBmp = [System.Windows.Media.Imaging.RenderTargetBitmap]::new([int][Math]::Ceiling($boardWin.Width), [int][Math]::Ceiling($boardWin.Height), 96, 96, [System.Windows.Media.PixelFormats]::Pbgra32)
        $fullBmp.Render($boardWin.Content)
        # BoardCanvas uses fixed 310x344 canvas space while outer rect is placement-sized; draw cropped top-left region.
        $cropped = [System.Windows.Media.Imaging.CroppedBitmap]::new($fullBmp, [System.Windows.Int32Rect]::new(0, 0, [Math]::Min([int]$outer.w, $fullBmp.PixelWidth), [Math]::Min([int]$outer.h, $fullBmp.PixelHeight)))
        $bbmp = $cropped
        $dc.DrawImage($bbmp, [System.Windows.Rect]::new($outer.x - $minX, $outer.y - $minY, [int]$outer.w, [int]$outer.h))
    }
    $dc.DrawImage($catBmp, [System.Windows.Rect]::new($script:StagePos.x - $minX, $script:StagePos.y - $minY, 88, 88))
    $dc.Close()
    $rtb = [System.Windows.Media.Imaging.RenderTargetBitmap]::new($w, $h, 96, 96, [System.Windows.Media.PixelFormats]::Pbgra32); $rtb.Render($dv)
    $enc = [System.Windows.Media.Imaging.PngBitmapEncoder]::new(); $enc.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($rtb))
    $fs = [IO.File]::Create((Join-Path $OutDir ($Name + '.png'))); $enc.Save($fs); $fs.Close()
    $info = if ($ShowBoard -and $null -ne $board.Placement) { "$([Math]::Round($board.Card.Width))x$([Math]::Round($board.Card.Height)) dir=$($board.Placement.Dir) rows=$($board.Rows.Count)" } else { 'board-hidden' }
    Write-Output "$Name : $info"
}

Save-Sheet '01-cat-coding-light' 'coding' 2 @($runningA,$runningB) $false 'light'
Save-Sheet '02-cat-waiting-dark' 'waiting' 0 @($runningA,$waitA) $false 'dark'
Save-Sheet '03-board-running' 'coding' 2 @($runningA,$runningB) $true 'dark'
Save-Sheet '04-board-waiting' 'waiting' 0 @($runningA,$runningB,$waitA,$waitB) $true 'dark'
Save-Sheet '05-sleeping-board' 'sleeping' 3 @() $true 'light'
Save-Sheet '06-cheer' 'cheer' 3 @($runningA) $false 'light'
