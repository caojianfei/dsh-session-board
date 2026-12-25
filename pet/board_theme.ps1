#requires -Version 5.1
# Named board/whale theme. No process or geometry logic. Enabled only for this preview.
$script:BoardColors = @{
    ink = '#F0F6FF'; soft = '#D5E2F3'; muted = '#8FA7C5'; faint = '#647E9E'
    card = '#F5101C31'; edge = '#FF29425E'; inner = '#FF172B45'
    mint = '#FF6EE7B7'; teal = '#FF57C7B7'; amber = '#FFF8C16B'; amberSoft = '#FFFCE5C5'
    lilac = '#FFC5BEFF'; shallow = '#FF8AB9F8'; rose = '#FFFFB4C2'; dark = '#FF101B2D'
    amberRow = '#20F8C16B'; mintRow = '#106EE7B7'
}
function Brush([string]$Color) { return [System.Windows.Media.BrushConverter]::new().ConvertFromString($Color) }
