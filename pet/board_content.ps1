#requires -Version 5.1
# Board content renderer. Pure WPF view updates; no process supervision,
# geometry math, or Host protocol here.

function Get-PetNaturalBoardHeight($HostView, [double]$Width) {
    # Measure with the actual Grid: under an unconstrained height its star row
    # asks the ScrollViewer for its natural content height. A natural height of
    # Infinity is possible for wrapped text, so cap it before placing.
    $h = $HostView
    $body = $h.Body
    $savedHeight = $body.Height; $savedWidth = $body.Width
    $savedCardH = $h.Card.Height; $savedCardW = $h.Card.Width
    $body.Height = [double]::NaN; $body.Width = [double]::NaN
    $h.Card.Height = [double]::NaN; $h.Card.Width = [double]$Width
    # Measure the list panel directly so a star-row ScrollViewer reports its full content height.
    $listH = 0.0
    if ($null -ne $h.ListPanel) {
        $h.ListPanel.Measure([System.Windows.Size]::new([Math]::Max(100.0, $Width - 28.0), [double]::PositiveInfinity))
        $listH = [double]$h.ListPanel.DesiredSize.Height
    }
    $h.Card.Measure([System.Windows.Size]::new([double]$Width, [double]::PositiveInfinity))
    $natural = [double]$h.Card.DesiredSize.Height
    # If the star row measured its ScrollViewer as 0 height, add the real list content height.
    $moodBottom = $h.MoodRow.DesiredSize.Height + $h.Header.DesiredSize.Height + $h.Footer.DesiredSize.Height + 8 + 8 + $h.Footer.Margin.Top + $h.Footer.Margin.Bottom
    $candidate = [double]$h.Card.BorderThickness.Top + [double]$h.Card.BorderThickness.Bottom + [double]$body.Margin.Top + [double]$body.Margin.Bottom + $moodBottom + $listH + 4
    if ($candidate -gt $natural) { $natural = $candidate }
    if ([double]::IsInfinity($natural) -or [double]::IsNaN($natural) -or $natural -le 0) { $natural = 320 }
    $body.Height = $savedHeight; $body.Width = $savedWidth
    $h.Card.Height = $savedCardH; $h.Card.Width = $savedCardW
    return [double]$natural
}

function Set-PetBoardTheme($HostView, [string]$Mood) {
    $h = $HostView
    $c = $script:BoardColors
    if ($Mood -eq 'waiting') {
        $accent = $c.amber
        $h.Chip.Background = Brush '#26F8C16B'; $h.Card.BorderBrush = Brush '#FF755C39'
    } elseif ($Mood -eq 'coding') {
        $accent = $c.mint
        $h.Chip.Background = Brush '#206EE7B7'; $h.Card.BorderBrush = Brush '#FF2B5964'
    } else {
        $accent = $c.lilac
        $h.Chip.Background = Brush '#20C5BEFF'; $h.Card.BorderBrush = Brush '#FF424E77'
    }
    $h.ChipText.Foreground = Brush $accent
    $h.ArrowStroke.Stroke = $h.Card.BorderBrush
    $h.ArrowFill.Fill = Brush '#FF101D32'
}

function Set-PetBoardStatus($HostView) {
    # The footer is shared by request feedback and the close-pet action.
    $h = $HostView
    $t = Get-PetStrings $h.Language
    $message = ''
    if ($h.Disabling) { $message = $t.Disabling }
    elseif ($h.Error) { $message = $h.Error }
    elseif ($h.BusySession) { $message = $t.Opening }

    # One footer slot: an active request/error replaces the close action until
    # resolved; otherwise the persistent close-pet control is always available.
    $h.StatusButton.Visibility = if ($message) { 'Visible' } else { 'Collapsed' }
    $h.Disable.Visibility = if ($message) { 'Collapsed' } else { 'Visible' }
    if ($h.Disable.Visibility -eq 'Collapsed') { $h.Disable.IsEnabled = $false }
    $h.Status.Text = $message
    [System.Windows.Automation.AutomationProperties]::SetName($h.StatusButton, $message)
    $h.StatusButton.IsEnabled = -not $h.Disabling -and ($null -ne $h.BusySession -or $null -ne $h.Error)
    $h.StatusButton.ToolTip = if ($h.Error) { $t.OpenFailed } else { $null }
    $h.StatusButton.Foreground = if ($h.BusySession -or $h.Error) { Brush $script:BoardColors.amberSoft } else { Brush $script:BoardColors.muted }
    $h.Disable.Content = if ($h.Disabling) { $t.Disabling } else { $t.Disable }
    $h.Disable.ToolTip = $t.DisableHint
    $h.Disable.IsEnabled = -not $h.Disabling
    $h.Status.Visibility = if ($message) { 'Visible' } else { 'Collapsed' }
}

function Update-PetBoardView($HostView, [string]$Mood, $Sessions, [string]$BusySession = $null) {
    $h = $HostView
    $t = Get-PetStrings $HostView.Language
    $c = $script:BoardColors
    $waiting = @($Sessions | Where-Object { $_.status -eq 'waiting' })
    $running = @($Sessions | Where-Object { $_.status -eq 'running' })
    $label = switch ($Mood) { 'waiting' { $t.WaitMood } 'coding' { $t.RunMood } default { $t.SleepMood } }
    $h.ChipText.Text = $label
    $h.Counts.Text = Format-PetString $t.Counts @{ running = $running.Count; waiting = $waiting.Count }
    $h.CloseButton.ToolTip = $t.CloseBoard
    $h.CloseButton.SetValue([System.Windows.Automation.AutomationProperties]::NameProperty, $t.CloseBoard)
    $h.Header.Children[0].Children[0].Text = $t.BoardName
    $h.Header.Children[0].Children[1].Text = $t.BrandShort
    $headLeft = $h.Header.Children[0]
    if ($headLeft -is [System.Windows.Controls.StackPanel]) {
        $headLeft.MaxWidth = [Math]::Max(120, $h.Card.Width - 54)
        $headLeft.Children[0].MaxWidth = [Math]::Max(120, $h.Card.Width - 54)
        $headLeft.Children[1].MaxWidth = [Math]::Max(120, $h.Card.Width - 54)
    }
    Set-PetBoardTheme $h $Mood
    Set-PetBoardStatus $h
    $h.ListPanel.Children.Clear()
    $h.Rows = @()

    if ($Sessions.Count -eq 0) {
        $empty = [System.Windows.Controls.StackPanel]::new()
        $empty.Margin = [System.Windows.Thickness]::new(0, 6, 0, 8)
        $empty.HorizontalAlignment = 'Center'
        $bed = [System.Windows.Controls.StackPanel]::new(); $bed.Orientation = 'Horizontal'; $bed.HorizontalAlignment = 'Center'; $bed.Margin = [System.Windows.Thickness]::new(0, 0, 0, 5)
        foreach ($v in @(@('z', 10, '#7C77C7'), @('Z', 15, '#A59FEA'), @('z', 10, '#607FA9'))) {
            $l = New-PetLabel $v[0] $v[1] $v[2] $true 22; $l.Margin = [System.Windows.Thickness]::new(6, 0, 6, $(if ($v[0] -eq 'Z') { 1 } else { 0 })); $l.VerticalAlignment = 'Center'; $l.HorizontalAlignment = 'Center'
            $bed.Children.Add($l) | Out-Null
        }
        $empty.Children.Add($bed) | Out-Null
        $title = New-PetLabel $t.EmptyTitle 12 $c.soft $true 250; $title.TextAlignment = 'Center'; $title.HorizontalAlignment = 'Center'
        $empty.Children.Add($title) | Out-Null
        $note = New-PetLabel $t.EmptyNote 10.5 $c.muted $false 244; $note.TextWrapping = 'Wrap'; $note.TextAlignment = 'Center'; $note.HorizontalAlignment = 'Center'; $note.Margin = [System.Windows.Thickness]::new(0, 4, 0, 0); $note.LineHeight = 15; $note.TextTrimming = 'CharacterEllipsis'; $note.MaxHeight = 32
        $empty.Children.Add($note) | Out-Null
        $h.ListPanel.Children.Add($empty) | Out-Null
        return
    }

    $rowIndex = 0
    foreach ($group in @(@{ Name = $t.Waiting; Status = 'waiting'; Color = $c.amber; Rows = $waiting }, @{ Name = $t.Running; Status = 'running'; Color = $c.mint; Rows = $running })) {
        if ($group.Rows.Count -eq 0) { continue }
        $heading = [System.Windows.Controls.Grid]::new(); $heading.Margin = [System.Windows.Thickness]::new(1, 2, 1, 4)
        $marker = [System.Windows.Shapes.Rectangle]::new(); $marker.Width = 3; $marker.Height = 10; $marker.RadiusX = 1.5; $marker.RadiusY = 1.5; $marker.Fill = Brush $group.Color; $marker.HorizontalAlignment = 'Left'; $marker.VerticalAlignment = 'Center'
        $heading.Children.Add($marker) | Out-Null
        $titleRow = [System.Windows.Controls.StackPanel]::new(); $titleRow.Orientation = 'Horizontal'; $titleRow.Margin = [System.Windows.Thickness]::new(8, 0, 0, 0)
        $titleRow.Children.Add((New-PetLabel $group.Name 10 $group.Color $true 120)) | Out-Null
        $num = New-PetLabel ("{0}" -f $group.Rows.Count) 10 '#829CBC' $true 28; $num.Margin = [System.Windows.Thickness]::new(5, 0, 0, 0)
        $titleRow.Children.Add($num) | Out-Null
        $heading.Children.Add($titleRow) | Out-Null
        $h.ListPanel.Children.Add($heading) | Out-Null

        foreach ($session in $group.Rows) {
            $title = if ($session.title) { [string]$session.title } else { [string]$session.id }
            $row = [System.Windows.Controls.Button]::new()
            $row.Style = $h.Window.Resources['RowButton']
            $row.Margin = [System.Windows.Thickness]::new(0, 0, 0, 4)
            $row.MinHeight = 42
            $row.ToolTip = if ($session.detail) { [string]$session.detail } else { $title }
            if ($group.Status -eq 'waiting') { $row.Background = Brush '#1BF8C16B'; $row.BorderBrush = Brush '#3DF8C16B' }
            elseif ($session.id -eq $BusySession) { $row.Background = Brush '#306EE7B7'; $row.BorderBrush = Brush '#A06EE7B7' }
            else { $row.Background = Brush '#12FFFFFF'; $row.BorderBrush = Brush '#20FFFFFF' }
            $content = [System.Windows.Controls.Grid]::new()
            $content.ColumnDefinitions.Add([System.Windows.Controls.ColumnDefinition]::new()); $content.ColumnDefinitions[0].Width = [System.Windows.GridLength]::new(3)
            $content.ColumnDefinitions.Add([System.Windows.Controls.ColumnDefinition]::new()); $content.ColumnDefinitions[1].Width = [System.Windows.GridLength]::new(1, [System.Windows.GridUnitType]::Star)
            $content.ColumnDefinitions.Add([System.Windows.Controls.ColumnDefinition]::new()); $content.ColumnDefinitions[2].Width = [System.Windows.GridLength]::new(1, [System.Windows.GridUnitType]::Auto)
            $rail = [System.Windows.Shapes.Rectangle]::new(); $rail.Width = 3; $rail.RadiusX = 1.5; $rail.RadiusY = 1.5; $rail.VerticalAlignment = 'Stretch'; $rail.Fill = Brush $group.Color; if ($group.Status -ne 'waiting') { $rail.Opacity = 0.8 }
            $content.Children.Add($rail) | Out-Null
            $textStack = [System.Windows.Controls.StackPanel]::new(); $textStack.Margin = [System.Windows.Thickness]::new(8, 0, 5, 0); $textStack.VerticalAlignment = 'Center'
            $innerMax = [Math]::Max(120.0, $h.Card.Width - 64)
            $titleBlock = New-PetLabel $title 11.5 $c.ink $true $innerMax
            $textStack.Children.Add($titleBlock) | Out-Null
            $elapsedBlock = $null
            $sub = $null
            if ($group.Status -eq 'waiting') {
                $detailText = if ($session.detail) { [string]$session.detail } elseif ($session.project) { [string]$session.project } else { $t.WaitMood }
                $sub = New-PetLabel $detailText 10.5 $c.amberSoft $false $innerMax
                $sub.Margin = [System.Windows.Thickness]::new(0, 2, 0, 0); $sub.LineHeight = 14
                $textStack.Children.Add($sub) | Out-Null
            } else {
                $sub = New-PetLabel $(if ($session.project) { [string]$session.project } else { '' }) 10 $c.muted $false $innerMax
                $sub.Margin = [System.Windows.Thickness]::new(0, 2, 0, 0); $sub.LineHeight = 13
                if ($session.project) { $textStack.Children.Add($sub) | Out-Null }
                $elapsedBlock = New-PetLabel ((Get-PetElapsed $session.startedAt)) 10.5 $c.muted $true 64
                $elapsedBlock.VerticalAlignment = 'Center'; $elapsedBlock.Margin = [System.Windows.Thickness]::new(3, 0, 0, 0)
            }
            $textStack.SetValue([System.Windows.Controls.Grid]::ColumnProperty, 1)
            $content.Children.Add($textStack) | Out-Null
            $glyph = $elapsedBlock
            if ($null -eq $glyph) {
                $glyph = New-PetLabel ([string][char]0x203A) 16 $group.Color $false 14; $glyph.VerticalAlignment = 'Center'; $glyph.Margin = [System.Windows.Thickness]::new(2, 0, 0, 0)
            }
            $glyph.HorizontalAlignment = 'Right'
            $glyph.SetValue([System.Windows.Controls.Grid]::ColumnProperty, 2)
            $content.Children.Add($glyph) | Out-Null
            $row.Content = $content
            [System.Windows.Automation.AutomationProperties]::SetName($row, (Format-PetString $t.OpenName @{ title = $title }))
            $row.Tag = @{ Id = [string]$session.id; Index = $rowIndex }
            $row.Add_Click({ param($sender, $eventArgs) Open-PetRow ([int]$sender.Tag.Index) })
            $h.ListPanel.Children.Add($row) | Out-Null
            $h.Rows += ,@{ Button = $row; Session = $session; Elapsed = $elapsedBlock; Subtitle = $sub }
            $rowIndex++
        }
    }
}

function Update-PetElapsedLabels($HostView) {
    $h = $HostView
    if ($null -eq $h.Rows -or -not $h.Visible) { return }
    $t = Get-PetStrings $h.Language
    foreach ($row in $h.Rows) {
        if ($null -eq $row.Elapsed) { continue }
        $text = "$($t.Elapsed) $(Get-PetElapsed $row.Session.startedAt)"
        $compact = (Get-PetElapsed $row.Session.startedAt)
        if ($row.Elapsed.Text -ne $compact) { $row.Elapsed.Text = $compact }
    }
}

