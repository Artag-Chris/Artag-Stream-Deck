function Export-ArtagLibrary {
  try {
    $outDir = Join-Path $env:APPDATA 'ArtagStreamDeck'
    if (-not (Test-Path $outDir)) {
      New-Item -ItemType Directory -Path $outDir -Force | Out-Null
    }
    $outPath = Join-Path $outDir 'playnite-library.json'
    $tmpPath = "$outPath.tmp"

    $items = @()
    foreach ($g in $PlayniteApi.Database.Games) {
      if ($g.Hidden) { continue }
      $sourceName = if ($g.Source -and $g.Source.Name) { [string]$g.Source.Name } else { 'Local' }
      $platformName = if ($g.Platforms -and $g.Platforms.Count -gt 0 -and $g.Platforms[0].Name) {
        [string]$g.Platforms[0].Name
      } else {
        'PC'
      }
      $items += [pscustomobject]@{
        id              = [string]$g.Id
        name            = [string]$g.Name
        source          = $sourceName
        platform        = $platformName
        installed       = [bool]$g.IsInstalled
        installDir      = if ($g.InstallDirectory) { [string]$g.InstallDirectory } else { '' }
        playtimeMinutes = [int][math]::Floor(([double]$g.Playtime) / 60)
        coverPath       = if ($g.CoverImage) { [string]$g.CoverImage } else { '' }
      }
    }

    $json = $items | ConvertTo-Json -Depth 4
    [System.IO.File]::WriteAllText($tmpPath, $json, [System.Text.Encoding]::UTF8)
    Move-Item -Path $tmpPath -Destination $outPath -Force
  } catch {
    # best effort
  }
}

function OnApplicationStarted {
  Export-ArtagLibrary
}

function OnLibraryUpdated {
  Export-ArtagLibrary
}

function OnGameInstalled {
  param($eventArgs)
  Export-ArtagLibrary
}

function OnGameUninstalled {
  param($eventArgs)
  Export-ArtagLibrary
}
