#requires -Version 5.1
# UTF-8 copy lives in strings.json (Windows PowerShell 5.1 needs non-ASCII text
# read as UTF-8 explicitly; keeping scripts ASCII also makes them encoding-safe).
$script:PetTextRoot = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'strings.json') -Raw -Encoding UTF8 | ConvertFrom-Json

function Get-PetStrings([string]$Language) {
    if ($Language -eq 'en') { return $script:PetTextRoot.en }
    return $script:PetTextRoot.zh
}

function Format-PetString([string]$Template, [hashtable]$Values) {
    $result = $Template
    foreach ($key in $Values.Keys) { $result = $result.Replace('{' + $key + '}', [string]$Values[$key]) }
    return $result
}
