# Generate JS data files for the hazard overlay layers from the GeoJSON sources.
# Embeds the GeoJSON as JS variables so the map works via file:// AND when served.
$ErrorActionPreference = 'Stop'

$pairs = @(
  @{ Src = 'Data\Colorado_Alluvial_Aquifers_Buffered_1.7_km.geojson'; Out = 'js\alluvial-aquifers-data.js';    Var = 'alluvialAquifersGeoJSON' },
  @{ Src = 'Data\Colorado_Municipalities_Buffered_100_feet.geojson';  Out = 'js\municipal-boundaries-data.js'; Var = 'municipalBoundariesGeoJSON' }
)

$enc = New-Object System.Text.UTF8Encoding($false)
foreach ($p in $pairs) {
  $json = [System.IO.File]::ReadAllText($p.Src, [System.Text.Encoding]::UTF8).Trim()
  $sw = New-Object System.IO.StreamWriter($p.Out, $false, $enc)
  try {
    $sw.WriteLine('// Generated from ' + ($p.Src -replace '\\','/') + ' (do not edit by hand; regenerate with generate_hazard_data_js.ps1)')
    $sw.WriteLine('var ' + $p.Var + ' = ' + $json + ';')
  } finally { $sw.Close() }
  Write-Host ("Wrote {0}  ({1:N0} bytes)" -f $p.Out, (Get-Item $p.Out).Length)
}
