#requires -Version 5.1
function New-PetLabel([string]$Text, [double]$Size, [string]$Color, [bool]$Bold = $false, [double]$MaxWidth = 260) {
    $block = [System.Windows.Controls.TextBlock]::new()
    $block.Text = $Text
    $block.FontSize = $Size
    $block.Foreground = Brush $Color
    $block.TextTrimming = 'CharacterEllipsis'
    $block.TextWrapping = 'NoWrap'
    $block.MaxWidth = $MaxWidth
    $block.HorizontalAlignment = 'Left'
    if ($Bold) { $block.FontWeight = [System.Windows.FontWeights]::SemiBold }
    return $block
}

function New-PetRoundedGeometry([double]$X, [double]$Y, [double]$W, [double]$H, [double]$R) {
    $rect = [System.Windows.Rect]::new($X, $Y, $W, $H)
    $radius = [Math]::Min($R, [Math]::Min($W, $H) / 2)
    $g = [System.Windows.Media.RectangleGeometry]::new($rect, $radius, $radius)
    $g.Freeze()
    return $g
}

function New-PetBoardChrome($HostView) {
    # Compact quick-glance card (286 x up to 320 DIP). Build shapes once and only
    # update properties on refresh. Keep named handles stable for board_content.ps1.
    $h = $HostView
    $h.BoardCanvas = $h.Window.FindName('BoardCanvas')
    $h.BoardCanvas.Width = 310; $h.BoardCanvas.Height = 344
    $pad = 12.0

    # Real DropShadowEffect follows the card's live height and corner radius on any background.
    $h.Outer = @()

    $card = [System.Windows.Controls.Border]::new()
    $card.BorderThickness = [System.Windows.Thickness]::new(1)
    $card.BorderBrush = Brush '#FF375477'
    $card.Width = 286; $card.Height = 300
    $card.ClipToBounds = $true
    $card.SetValue([System.Windows.Controls.Canvas]::LeftProperty, $pad)
    $card.SetValue([System.Windows.Controls.Canvas]::TopProperty, $pad)
    $h.RoundedClip = [System.Windows.Media.RectangleGeometry]::new([System.Windows.Rect]::new(0, 0, 286, 300), 14, 14)
    $card.Clip = $h.RoundedClip
    $card.Background = Brush $script:BoardColors.card
    $shadow = [System.Windows.Media.Effects.DropShadowEffect]::new()
    $shadow.BlurRadius = 18; $shadow.ShadowDepth = 4; $shadow.Opacity = 0.34
    $shadow.Color = [System.Windows.Media.Color]::FromRgb(2, 9, 22)
    $card.Effect = $shadow
    $card.IsHitTestVisible = $true
    [System.Windows.Automation.AutomationProperties]::SetName($card, '')
    [System.Windows.Automation.AutomationProperties]::SetAutomationId($card, 'SessionCatBoard')
    $h.Card = $card
    $h.BoardCanvas.Children.Add($card) | Out-Null

    $gradient = [System.Windows.Media.LinearGradientBrush]::new()
    $gradient.StartPoint = [System.Windows.Point]::new(0, 0); $gradient.EndPoint = [System.Windows.Point]::new(0.85, 1)
    $gradient.GradientStops.Add([System.Windows.Media.GradientStop]::new([System.Windows.Media.Color]::FromArgb(255, 19, 33, 57), 0.0))
    $gradient.GradientStops.Add([System.Windows.Media.GradientStop]::new([System.Windows.Media.Color]::FromArgb(255, 13, 24, 43), 1.0))
    $card.Background = $gradient

    $surface = [System.Windows.Controls.Grid]::new()
    $card.Child = $surface
    $edge = [System.Windows.Controls.Border]::new()
    $edge.CornerRadius = [System.Windows.CornerRadius]::new(14); $edge.BorderThickness = [System.Windows.Thickness]::new(1); $edge.BorderBrush = Brush '#FF375477'; $edge.IsHitTestVisible = $false
    $edge.HorizontalAlignment = 'Stretch'; $edge.VerticalAlignment = 'Stretch'; $edge.Margin = [System.Windows.Thickness]::new(0.5)
    $h.EdgeShape = $edge
    $surface.Children.Add($edge) | Out-Null

    $body = [System.Windows.Controls.Grid]::new()
    $body.Margin = [System.Windows.Thickness]::new(14, 12, 14, 9)
    foreach ($rh in @(
        ([System.Windows.GridLength]::new(1, [System.Windows.GridUnitType]::Auto)),
        ([System.Windows.GridLength]::new(8)),
        ([System.Windows.GridLength]::new(1, [System.Windows.GridUnitType]::Auto)),
        ([System.Windows.GridLength]::new(8)),
        ([System.Windows.GridLength]::new(1, [System.Windows.GridUnitType]::Star)),
        ([System.Windows.GridLength]::new(1, [System.Windows.GridUnitType]::Auto))
    )) { $rd = [System.Windows.Controls.RowDefinition]::new(); $rd.Height = $rh; $body.RowDefinitions.Add($rd) | Out-Null }
    $surface.Children.Add($body) | Out-Null

    # Row 0: compact title + short cat note on left, 26px close button on right.
    $header = [System.Windows.Controls.Grid]::new()
    $header.ColumnDefinitions.Add([System.Windows.Controls.ColumnDefinition]::new()); $header.ColumnDefinitions[0].Width = [System.Windows.GridLength]::new(1, [System.Windows.GridUnitType]::Star)
    $header.ColumnDefinitions.Add([System.Windows.Controls.ColumnDefinition]::new()); $header.ColumnDefinitions[1].Width = [System.Windows.GridLength]::new(1, [System.Windows.GridUnitType]::Auto)
    $header.SetValue([System.Windows.Controls.Grid]::RowProperty, 0)
    $body.Children.Add($header) | Out-Null

    $headLeft = [System.Windows.Controls.StackPanel]::new()
    $heading = New-PetLabel '' 15 $script:BoardColors.ink $true 160
    [System.Windows.Automation.AutomationProperties]::SetHeadingLevel($heading, [System.Windows.Automation.AutomationHeadingLevel]::Level1)
    $headLeft.Children.Add($heading) | Out-Null
    $sub = New-PetLabel '' 9.5 '#7596B9' $false 170
    $sub.Margin = [System.Windows.Thickness]::new(1, 1, 0, 0)
    $headLeft.Children.Add($sub) | Out-Null
    $header.Children.Add($headLeft) | Out-Null

    $h.CloseButton = [System.Windows.Controls.Button]::new()
    $h.CloseButton.Width = 26; $h.CloseButton.Height = 26; $h.CloseButton.FontSize = 17
    $h.CloseButton.Style = $h.Window.Resources['IconButton']
    $h.CloseButton.Content = [System.Windows.Shapes.Path]::new()
    $path = $h.CloseButton.Content
    $path.Data = [System.Windows.Media.Geometry]::Parse('M 0,0 L 8,8 M 8,0 L 0,8')
    $path.Stroke = Brush '#B4C8E1'; $path.StrokeThickness = 1.4
    $path.StrokeStartLineCap = [System.Windows.Media.PenLineCap]::Round; $path.StrokeEndLineCap = [System.Windows.Media.PenLineCap]::Round
    $path.Margin = [System.Windows.Thickness]::new(4)
    $h.CloseButton.VerticalAlignment = 'Top'; $h.CloseButton.HorizontalAlignment = 'Right'
    $h.CloseButton.Margin = [System.Windows.Thickness]::new(4, 0, -4, 0)
    $h.CloseButton.Add_Click({ Close-PetBoard })
    $header.Children.Add($h.CloseButton) | Out-Null

    # Row 2: mood chip + counts in one tight row.
    $moodRow = [System.Windows.Controls.Grid]::new()
    $moodRow.ColumnDefinitions.Add([System.Windows.Controls.ColumnDefinition]::new()); $moodRow.ColumnDefinitions[0].Width = [System.Windows.GridLength]::new(1, [System.Windows.GridUnitType]::Auto)
    $moodRow.ColumnDefinitions.Add([System.Windows.Controls.ColumnDefinition]::new()); $moodRow.ColumnDefinitions[1].Width = [System.Windows.GridLength]::new(1, [System.Windows.GridUnitType]::Star)
    $moodRow.SetValue([System.Windows.Controls.Grid]::RowProperty, 2)
    $body.Width = [double]::NaN; $body.Height = [double]::NaN
    $h.Body = $body; $h.Header = $header; $h.MoodRow = $moodRow; $h.HeadLeft = $headLeft; $h.Surface = $surface
    $body.Children.Add($moodRow) | Out-Null

    $h.Chip = [System.Windows.Controls.Border]::new(); $h.Chip.CornerRadius = [System.Windows.CornerRadius]::new(9); $h.Chip.Padding = [System.Windows.Thickness]::new(8, 3, 8, 3); $h.Chip.HorizontalAlignment = 'Left'
    $h.ChipText = New-PetLabel '' 10.5 $script:BoardColors.lilac $true 90
    $h.Chip.Child = $h.ChipText
    [System.Windows.Automation.AutomationProperties]::SetLiveSetting($h.Chip, [System.Windows.Automation.AutomationLiveSetting]::Polite)
    $moodRow.Children.Add($h.Chip) | Out-Null
    $h.Counts = New-PetLabel '' 10.5 $script:BoardColors.muted $false 170
    $h.Counts.HorizontalAlignment = 'Right'; $h.Counts.VerticalAlignment = 'Center'; $h.Counts.Margin = [System.Windows.Thickness]::new(6, 0, 0, 0)
    $h.Counts.SetValue([System.Windows.Controls.Grid]::ColumnProperty, 1)
    $moodRow.Children.Add($h.Counts) | Out-Null

    # Row 4: scrollable session list (default-collapsed group headers are compact).
    $h.ListScroll = [System.Windows.Controls.ScrollViewer]::new()
    $h.ListScroll.VerticalScrollBarVisibility = 'Auto'; $h.ListScroll.HorizontalScrollBarVisibility = 'Disabled'
    $h.ListScroll.Padding = [System.Windows.Thickness]::new(0); $h.ListScroll.Margin = [System.Windows.Thickness]::new(0)
    $h.ListScroll.Focusable = $false; $h.ListScroll.CanContentScroll = $false
    [System.Windows.Controls.Panel]::SetZIndex($h.ListScroll, 2)
    $h.ListScroll.SetValue([System.Windows.Controls.Grid]::RowProperty, 4)
    $body.Children.Add($h.ListScroll) | Out-Null
    $h.ScrollPanel = [System.Windows.Controls.StackPanel]::new()
    $h.ListScroll.Content = $h.ScrollPanel
    $h.ListPanel = [System.Windows.Controls.StackPanel]::new()
    $h.ScrollPanel.Children.Add($h.ListPanel) | Out-Null

    $divider = [System.Windows.Shapes.Rectangle]::new(); $divider.Height = 1; $divider.Fill = Brush '#1F9AB6DD'; $divider.Margin = [System.Windows.Thickness]::new(0, 7, 0, 4)
    $h.Footer = [System.Windows.Controls.Grid]::new(); $h.Footer.SetValue([System.Windows.Controls.Grid]::RowProperty, 5)
    $footStack = [System.Windows.Controls.StackPanel]::new()
    $footStack.Children.Add($divider) | Out-Null
    $footGrid = [System.Windows.Controls.Grid]::new()
    $footGrid.ColumnDefinitions.Add([System.Windows.Controls.ColumnDefinition]::new()); $footGrid.ColumnDefinitions[0].Width = [System.Windows.GridLength]::new(1, [System.Windows.GridUnitType]::Star)
    $footGrid.ColumnDefinitions.Add([System.Windows.Controls.ColumnDefinition]::new()); $footGrid.ColumnDefinitions[1].Width = [System.Windows.GridLength]::new(1, [System.Windows.GridUnitType]::Auto)
    $h.Status = New-PetLabel '' 10.5 $script:BoardColors.amber $false 170
    $h.Status.VerticalAlignment = 'Center'; $h.Status.TextWrapping = 'Wrap'; $h.Status.TextTrimming = 'CharacterEllipsis'; $h.Status.MaxHeight = 30
    [System.Windows.Automation.AutomationProperties]::SetLiveSetting($h.Status, [System.Windows.Automation.AutomationLiveSetting]::Assertive)
    $h.StatusButton = [System.Windows.Controls.Button]::new()
    $h.StatusButton.Style = $h.Window.Resources['FooterButton']; $h.StatusButton.Padding = [System.Windows.Thickness]::new(2, 2, 2, 2); $h.StatusButton.HorizontalAlignment = 'Left'
    $h.StatusButton.Content = $h.Status
    $h.StatusButton.Add_Click({ Invoke-PetRetry })
    $h.StatusButton.Visibility = 'Collapsed'
    [System.Windows.Controls.Grid]::SetColumn($h.StatusButton, 0)
    $footGrid.Children.Add($h.StatusButton) | Out-Null
    $h.Disable = [System.Windows.Controls.Button]::new(); $h.Disable.Style = $h.Window.Resources['FooterButton']; $h.Disable.Content = ''; $h.Disable.FontSize = 10.5
    $h.Disable.Padding = [System.Windows.Thickness]::new(4, 2, 0, 2)
    $h.Disable.HorizontalAlignment = 'Right'
    $h.Disable.Add_Click({ Request-PetDisable })
    [System.Windows.Controls.Grid]::SetColumn($h.Disable, 1)
    $footGrid.Children.Add($h.Disable) | Out-Null
    $h.FooterGrid = $footGrid
    $footStack.Children.Add($footGrid) | Out-Null
    $h.Footer.Children.Add($footStack) | Out-Null
    $body.Children.Add($h.Footer) | Out-Null
    $h.FooterSpacer = $divider

    $h.ArrowFill = [System.Windows.Shapes.Polygon]::new()
    $h.ArrowFill.Fill = Brush '#FF101D32'; $h.ArrowFill.StrokeThickness = 0
    $h.BoardCanvas.Children.Add($h.ArrowFill) | Out-Null
    $h.ArrowStroke = [System.Windows.Shapes.Polyline]::new()
    $h.ArrowStroke.StrokeThickness = 1; $h.ArrowStroke.StrokeLineJoin = 'Round'; $h.ArrowStroke.Fill = $null
    $h.BoardCanvas.Children.Add($h.ArrowStroke) | Out-Null

    $h.Transform = [System.Windows.Media.TranslateTransform]::new(0, 0)
    $h.BoardCanvas.RenderTransform = $h.Transform
    $h.Window.Add_PreviewKeyDown({ param($sender, $eventArgs) if ($eventArgs.Key -eq 'Escape' -and $script:PetState.BoardOpen -and $script:PetState.Board.Visible) { Close-PetBoard; $eventArgs.Handled = $true } })
}
