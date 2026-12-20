[CmdletBinding()]
param(
  [switch]$All
)

$ErrorActionPreference = "Stop"
$ApiBase = "http://127.0.0.1:50021"
$SpeakerId = 2
$BitrateKbps = 96

function Find-ICloudRoot {
  $profile = [Environment]::GetFolderPath("UserProfile")
  $candidates = @(
    (Join-Path $profile "iCloudDrive"),
    (Join-Path $profile "iCloud Drive"),
    (Join-Path $profile "OneDrive\iCloudDrive")
  )
  foreach ($candidate in $candidates) {
    if (Test-Path -LiteralPath $candidate) {
      return (Resolve-Path -LiteralPath $candidate).Path
    }
  }
  throw "iCloud Drive を自動検出できませんでした。"
}

function Normalize-Text([string]$Text) {
  $text = [regex]::Replace($Text, "\u3000", "")
  $text = [regex]::Replace($text, "…+", "、")
  $text = [regex]::Replace($text, "[—―─]+", "、")
  $text = [regex]::Replace($text, "、{2,}", "、")
  $text = [regex]::Replace($text, "\s{2,}", " ")
  $text = [regex]::Replace($text, "\r?\n", " ")
  return $text.Trim()
}

function Get-ChapterHead([object]$Chapter) {
  $title = [string]$Chapter.title
  if ($Chapter.layer -eq "coda") {
    return "回顧談。ケイの言葉。"
  }
  if ($Chapter.layer -eq "old") {
    $oldTitle = [regex]::Replace($title, "\u3000", "。")
    return ("古い層。" + (Normalize-Text $oldTitle))
  }
  return Normalize-Text $title
}

function Split-TextChunks([string]$Text) {
  $pieces = @($Text -split "(?<=。)|(?<=！)|(?<=？)|\r?\n" | Where-Object { $_.Trim() })
  $chunks = New-Object System.Collections.Generic.List[string]
  $buffer = ""
  foreach ($piece in $pieces) {
    if ($buffer.Length -gt 0 -and ($buffer.Length + $piece.Length) -gt 120) {
      $chunks.Add($buffer)
      $buffer = ""
    }
    $buffer += $piece
  }
  if ($buffer.Length -gt 0) {
    $chunks.Add($buffer)
  }
  return @($chunks)
}

function Invoke-WithRetry([scriptblock]$Action, [string]$Label, [int]$RetryCount = 3) {
  for ($attempt = 1; $attempt -le $RetryCount; $attempt++) {
    try {
      return & $Action
    } catch {
      if ($attempt -eq $RetryCount) {
        throw "$Label の生成に失敗しました: $($_.Exception.Message)"
      }
      Write-Warning "$Label の再試行 ($attempt/$RetryCount)"
      Start-Sleep -Seconds 1
    }
  }
}

function Get-OutputName([int]$Index, [string]$Title) {
  if ($Index -eq 0) {
    return "00_序.mp3"
  }
  $stem = [regex]::Replace($Title, "\u3000", "_")
  $stem = [regex]::Replace($stem, '[\\/:*?"<>|]', "_")
  $stem = [regex]::Replace($stem, "_+", "_").Trim("_")
  return ("{0:D2}_{1}.mp3" -f $Index, $stem)
}

function Get-BgmPath([string]$Layer) {
  if (-not (Test-Path -LiteralPath $BgmDirectory)) {
    return $null
  }
  $files = @(Get-ChildItem -LiteralPath $BgmDirectory -Filter "*.mp3" -File | Sort-Object Name)
  $layerPrefix = switch ($Layer) {
    "present" { "現代_" }
    "old" { "古い層_" }
    "coda" { "回顧談_" }
    default { "現代_" }
  }
  $match = @($files | Where-Object { $_.Name.StartsWith($layerPrefix) } | Select-Object -First 1)
  if ($match.Count -gt 0) {
    return $match[0].FullName
  }
  if ($Layer -ne "present") {
    $modern = @($files | Where-Object { $_.Name.StartsWith("現代_") } | Select-Object -First 1)
    if ($modern.Count -gt 0) {
      return $modern[0].FullName
    }
  }
  $generic = @($files | Where-Object {
    -not $_.Name.StartsWith("現代_") -and
    -not $_.Name.StartsWith("古い層_") -and
    -not $_.Name.StartsWith("回顧談_")
  } | Select-Object -First 1)
  if ($generic.Count -gt 0) {
    return $generic[0].FullName
  }
  return $null
}

function Get-VoicePart([string]$Text, [string]$PartPath, [object]$Settings) {
  Invoke-WithRetry {
    $encoded = [Uri]::EscapeDataString($Text)
    $query = Invoke-RestMethod -Method Post -Uri "$ApiBase/audio_query?text=$encoded&speaker=$SpeakerId" -TimeoutSec 60
    $query.speedScale = [double]$Settings.speed
    $query.pitchScale = [double]$Settings.pitch
    $queryJson = $query | ConvertTo-Json -Depth 100
    Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$ApiBase/synthesis?speaker=$SpeakerId" -ContentType "application/json" -Body ([Text.Encoding]::UTF8.GetBytes($queryJson)) -OutFile $PartPath -TimeoutSec 300 | Out-Null
    if (-not (Test-Path -LiteralPath $PartPath) -or (Get-Item -LiteralPath $PartPath).Length -lt 100) {
      throw "VOICEVOXのWAVが空です。"
    }
  } "VOICEVOX"
}

function Add-Mp3Metadata([string]$OutputPath, [string]$Title, [int]$Track) {
  $args = @(
    "-y", "-loglevel", "error", "-i", $OutputPath,
    "-codec:a", "copy",
    "-metadata", "title=$Title",
    "-metadata", "album=灯りのつく階段",
    "-metadata", "track=$Track",
    "-metadata", "artist=",
    ($OutputPath + ".tagged.mp3")
  )
  & $ffmpeg.Source @args
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath ($OutputPath + ".tagged.mp3"))) {
    throw "ID3タグの追加に失敗しました。"
  }
  Move-Item -LiteralPath ($OutputPath + ".tagged.mp3") -Destination $OutputPath -Force
}

function Get-VolumeStats([string]$Path) {
  $output = & $ffmpeg.Source -hide_banner -i $Path -af volumedetect -vn -f null NUL 2>&1
  $text = $output -join "`n"
  $mean = [regex]::Match($text, "mean_volume:\s*(-?[\d.]+|-inf)\s*dB")
  $max = [regex]::Match($text, "max_volume:\s*(-?[\d.]+|-inf)\s*dB")
  if (-not $mean.Success -or -not $max.Success) {
    throw "volumedetectの結果を解析できませんでした: $Path"
  }
  return [pscustomobject]@{
    MeanDb = if ($mean.Groups[1].Value -eq "-inf") { -999.0 } else { [double]$mean.Groups[1].Value }
    MaxDb = if ($max.Groups[1].Value -eq "-inf") { -999.0 } else { [double]$max.Groups[1].Value }
  }
}

$RepoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "..\..")).Path
$InputJson = Join-Path $RepoRoot "docs\reader-ref\akari-kaidan-v13.json"
$ICloudRoot = Find-ICloudRoot
$BgmDirectory = Join-Path $ICloudRoot "小説BGM"
$OutputDirectory = Join-Path $ICloudRoot "灯りのつく階段_音声"
$TempDirectory = Join-Path ([IO.Path]::GetTempPath()) ("quick-ref-audiobook-" + [guid]::NewGuid().ToString("N"))

New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
New-Item -ItemType Directory -Force -Path $TempDirectory | Out-Null

try {
  $ffmpeg = Get-Command ffmpeg -ErrorAction SilentlyContinue
  $ffprobe = Get-Command ffprobe -ErrorAction SilentlyContinue
  if (-not $ffmpeg -or -not $ffprobe) {
    throw "ffmpeg と ffprobe が必要です。"
  }

  $version = Invoke-RestMethod -Uri "$ApiBase/version" -TimeoutSec 3
  $speakers = Invoke-RestMethod -Uri "$ApiBase/speakers" -TimeoutSec 15
  $selectedVoice = $null
  foreach ($speaker in $speakers) {
    foreach ($style in $speaker.styles) {
      if ([int]$style.id -eq $SpeakerId) {
        $selectedVoice = [pscustomobject]@{
          Name = [string]$speaker.name
          Style = [string]$style.name
        }
        break
      }
    }
    if ($selectedVoice) { break }
  }
  if (-not $selectedVoice) {
    throw "VOICEVOXの話者ID $SpeakerId が見つかりません。"
  }

  if (-not (Test-Path -LiteralPath $InputJson)) {
    throw "入力JSONが見つかりません: $InputJson"
  }
  $data = Get-Content -LiteralPath $InputJson -Raw -Encoding UTF8 | ConvertFrom-Json
  $chapters = @($data.chapters)
  $targetCount = if ($All) { $chapters.Count } else { [Math]::Min(2, $chapters.Count) }
  $settings = @{
    present = @{ speed = 1.00; pitch = 1.00; gap = 0.380 }
    old = @{ speed = 0.92; pitch = 0.96; gap = 0.620 }
    coda = @{ speed = 0.94; pitch = 0.92; gap = 0.700 }
  }

  Write-Host ("VOICEVOX {0} / 話者 {1} / {2} (ID {3})" -f $version, $selectedVoice.Name, $selectedVoice.Style, $SpeakerId)
  Write-Host ("対象章: {0}章 / 出力先: {1}" -f $targetCount, $OutputDirectory)

  $report = New-Object System.Collections.Generic.List[object]
  for ($chapterIndex = 0; $chapterIndex -lt $targetCount; $chapterIndex++) {
    $chapter = $chapters[$chapterIndex]
    $title = [string]$chapter.title
    $layer = [string]$chapter.layer
    $outputName = Get-OutputName $chapterIndex $title
    $outputPath = Join-Path $OutputDirectory $outputName
    if ((Test-Path -LiteralPath $outputPath) -and (Get-Item -LiteralPath $outputPath).Length -gt 1000) {
      Write-Host ("[{0}/{1}] 既存ファイルをスキップ: {2}" -f ($chapterIndex + 1), $targetCount, $outputName)
      continue
    }

    $chapterTemp = Join-Path $TempDirectory ("chapter-" + $chapterIndex.ToString("D2"))
    New-Item -ItemType Directory -Force -Path $chapterTemp | Out-Null
    $layerSettings = $settings[$layer]
    if (-not $layerSettings) {
      throw "未対応の層です: $layer"
    }

    $gapPath = Join-Path $chapterTemp ("gap-" + $layer + ".wav")
    & $ffmpeg.Source -y -loglevel error -f lavfi -i "anullsrc=r=44100:cl=mono" -t ([string]$layerSettings.gap) -c:a pcm_s16le $gapPath
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $gapPath)) {
      throw "無音の間の作成に失敗しました。"
    }

    $concatItems = New-Object System.Collections.Generic.List[string]
    $head = Get-ChapterHead $chapter
    $headChunks = @(Split-TextChunks $head)
    foreach ($chunk in $headChunks) {
      $partNo = $concatItems.Count + 1
      $partPath = Join-Path $chapterTemp ("part-{0:D3}.wav" -f $partNo)
      Get-VoicePart $chunk $partPath $layerSettings
      $normalizedPath = Join-Path $chapterTemp ("norm-{0:D3}.wav" -f $partNo)
      & $ffmpeg.Source -y -loglevel error -i $partPath -ar 44100 -ac 1 -c:a pcm_s16le $normalizedPath
      if ($LASTEXITCODE -ne 0) {
        throw "VOICEVOXのWAV変換に失敗しました。"
      }
      $concatItems.Add($normalizedPath)
    }
    $concatItems.Add($gapPath)

    foreach ($paragraph in @($chapter.paragraphs)) {
      $normalizedParagraph = Normalize-Text ([string]$paragraph)
      if (-not $normalizedParagraph) { continue }
      foreach ($chunk in @(Split-TextChunks $normalizedParagraph)) {
        $partNo = $concatItems.Count + 1
        $partPath = Join-Path $chapterTemp ("part-{0:D3}.wav" -f $partNo)
        Get-VoicePart $chunk $partPath $layerSettings
        $normalizedPath = Join-Path $chapterTemp ("norm-{0:D3}.wav" -f $partNo)
        & $ffmpeg.Source -y -loglevel error -i $partPath -ar 44100 -ac 1 -c:a pcm_s16le $normalizedPath
        if ($LASTEXITCODE -ne 0) {
          throw "VOICEVOXのWAV変換に失敗しました。"
        }
        $concatItems.Add($normalizedPath)
      }
      $concatItems.Add($gapPath)
    }

    $listPath = Join-Path $chapterTemp "concat.txt"
    $listLines = @($concatItems | ForEach-Object { "file '" + ($_ -replace '\\', '/') + "'" })
    [IO.File]::WriteAllLines($listPath, $listLines, (New-Object Text.UTF8Encoding($false)))
    $voicePath = Join-Path $chapterTemp "voice.wav"
    & $ffmpeg.Source -y -loglevel error -f concat -safe 0 -i $listPath -c:a pcm_s16le -ar 44100 -ac 1 $voicePath
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $voicePath)) {
      throw "章の音声連結に失敗しました。"
    }

    $normalizedVoicePath = Join-Path $chapterTemp "voice-normalized.wav"
    & $ffmpeg.Source -y -loglevel error -i $voicePath -af "loudnorm=I=-16:LRA=11:TP=-1.5" -ar 44100 -ac 1 -c:a pcm_s16le $normalizedVoicePath
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $normalizedVoicePath)) {
      throw "声の音量整えに失敗しました。"
    }

    $voiceStats = Get-VolumeStats $normalizedVoicePath
    if ($voiceStats.MeanDb -lt -60 -or $voiceStats.MaxDb -lt -50) {
      throw "VOICEVOXの声が無音です。mean=$($voiceStats.MeanDb)dB max=$($voiceStats.MaxDb)dB"
    }

    $voiceOnlyName = $outputName -replace "\.mp3$", "_声のみ.mp3"
    $voiceOnlyPath = Join-Path $OutputDirectory $voiceOnlyName
    & $ffmpeg.Source -y -loglevel error -i $normalizedVoicePath -vn -codec:a libmp3lame -b:a "$($BitrateKbps)k" -ar 44100 -ac 1 $voiceOnlyPath
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $voiceOnlyPath)) {
      throw "声だけのMP3の作成に失敗しました。"
    }
    Add-Mp3Metadata $voiceOnlyPath $title ($chapterIndex + 1)

    $bgmPath = Get-BgmPath $layer
    $tempOutput = Join-Path $chapterTemp "output.mp3"
    if ($bgmPath) {
      $durationRaw = & $ffprobe.Source -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 $voicePath
      $duration = [double]([string]$durationRaw).Trim()
      $fadeStart = [Math]::Max(0, $duration - 3)
      $filter = "[0:a]volume=0.10,afade=t=in:st=0:d=1.5,afade=t=out:st=${fadeStart}:d=3[a];[1:a][a]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]"
      & $ffmpeg.Source -y -loglevel error -stream_loop -1 -i $bgmPath -i $normalizedVoicePath -filter_complex $filter -map "[aout]" -c:a libmp3lame -b:a "$($BitrateKbps)k" -ar 44100 -ac 1 -shortest $tempOutput

      $bgmOnlyPath = Join-Path $chapterTemp "bgm-only.mp3"
      $bgmOnlyFilter = "[0:a]volume=0.10,afade=t=in:st=0:d=1.5,afade=t=out:st=${fadeStart}:d=3[a];[1:a]volume=0[b];[a][b]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]"
      & $ffmpeg.Source -y -loglevel error -stream_loop -1 -i $bgmPath -i $normalizedVoicePath -filter_complex $bgmOnlyFilter -map "[aout]" -c:a libmp3lame -b:a "$($BitrateKbps)k" -ar 44100 -ac 1 -t ([string]$duration) $bgmOnlyPath
    } else {
      & $ffmpeg.Source -y -loglevel error -i $normalizedVoicePath -vn -codec:a libmp3lame -b:a "$($BitrateKbps)k" -ar 44100 -ac 1 $tempOutput
    }
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $tempOutput)) {
      throw "MP3の書き出しに失敗しました。"
    }

    Move-Item -LiteralPath $tempOutput -Destination $outputPath -Force
    Add-Mp3Metadata $outputPath $title ($chapterIndex + 1)

    $mixedStats = Get-VolumeStats $outputPath
    $bgmStats = if ($bgmPath) { Get-VolumeStats $bgmOnlyPath } else { [pscustomobject]@{ MeanDb = -999.0; MaxDb = -999.0 } }
    if ($bgmPath -and $mixedStats.MeanDb -lt ($bgmStats.MeanDb + 1.0)) {
      throw "混ぜたMP3に声が入っていません。voice=$($voiceStats.MeanDb)dB bgm=$($bgmStats.MeanDb)dB mixed=$($mixedStats.MeanDb)dB"
    }

    $durationRaw = & $ffprobe.Source -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 $outputPath
    $seconds = [double]([string]$durationRaw).Trim()
    $bytes = (Get-Item -LiteralPath $outputPath).Length
    $report.Add([pscustomobject]@{
      Chapter = ($chapterIndex + 1)
      Title = $title
      Layer = $layer
      DurationSeconds = [Math]::Round($seconds, 1)
      Bytes = $bytes
      Bgm = if ($bgmPath) { [IO.Path]::GetFileName($bgmPath) } else { "なし" }
      VoiceMeanDb = $voiceStats.MeanDb
      VoiceMaxDb = $voiceStats.MaxDb
      BgmMeanDb = $bgmStats.MeanDb
      BgmMaxDb = $bgmStats.MaxDb
      MixedMeanDb = $mixedStats.MeanDb
      MixedMaxDb = $mixedStats.MaxDb
      MixedMinusBgmDb = [Math]::Round($mixedStats.MeanDb - $bgmStats.MeanDb, 1)
    })
    Write-Host ("[{0}/{1}] 完了: {2} ({3:N1}秒 / {4:N1}MB / BGM {5})" -f ($chapterIndex + 1), $targetCount, $outputName, $seconds, ($bytes / 1MB), $(if ($bgmPath) { [IO.Path]::GetFileName($bgmPath) } else { "なし" }))
    Write-Host ("音量: 声 mean={0}dB max={1}dB / BGM mean={2}dB max={3}dB / 混ぜ mean={4}dB max={5}dB / 差={6}dB" -f $voiceStats.MeanDb, $voiceStats.MaxDb, $bgmStats.MeanDb, $bgmStats.MaxDb, $mixedStats.MeanDb, $mixedStats.MaxDb, ($mixedStats.MeanDb - $bgmStats.MeanDb))
  }

  Write-Host ""
  Write-Host "=== 試作結果 ==="
  $report | Format-Table Chapter,Title,Layer,DurationSeconds,Bytes,Bgm,VoiceMeanDb,VoiceMaxDb,BgmMeanDb,BgmMaxDb,MixedMeanDb,MixedMaxDb,MixedMinusBgmDb -AutoSize
  Write-Host ("話者: {0} / {1} (ID {2})" -f $selectedVoice.Name, $selectedVoice.Style, $SpeakerId)
  Write-Host ("出力先: {0}" -f $OutputDirectory)
} finally {
  if (Test-Path -LiteralPath $TempDirectory) {
    Remove-Item -LiteralPath $TempDirectory -Recurse -Force
  }
}
