<#
.SYNOPSIS
  安装 biosignal-afe-lceda 技能到本机 AI 客户端的 skills 目录。

.DESCRIPTION
  只做四件事：挑技能目录 → 复制文件 → 定位/回填嘉立创EDA 路径 → 打印自检命令。
  不联网、不写注册表、不下载任何东西。可重复执行（覆盖同名技能）。

.EXAMPLE
  pwsh -File .\install\install.ps1

.EXAMPLE
  pwsh -File .\install\install.ps1 -SkillsDir "C:\Users\me\.claude\skills" -LcedaExe "G:\lceda-pro\lceda-pro.exe"
#>
[CmdletBinding()]
param(
  [string]$SkillsDir,
  [string]$LcedaExe,
  [switch]$KeepOutDir
)

$ErrorActionPreference = 'Stop'
$name = 'biosignal-afe-lceda'
$src  = Split-Path -Parent $PSScriptRoot

function Write-Step($msg) { Write-Host "[install] $msg" -ForegroundColor Cyan }
function Write-Warn2($msg) { Write-Host "[install] $msg" -ForegroundColor Yellow }
function Write-Ok($msg)   { Write-Host "[install] $msg" -ForegroundColor Green }

# ---------- 1. 选技能目录 ----------
if (-not $SkillsDir) {
  $home_ = $env:USERPROFILE
  $candidates = @(
    (Join-Path $home_ '.claude\skills'),
    (Join-Path $home_ '.codex\skills'),
    (Join-Path $home_ '.agents\skills'),
    (Join-Path $env:LOCALAPPDATA 'Doubao\User Data\Profile 1\.doubao\agent_mode\workspace\.user_skills')
  )
  $existing = $candidates | Where-Object { Test-Path -LiteralPath $_ }
  if ($existing) {
    $SkillsDir = $existing | Select-Object -First 1
    Write-Step "检测到已存在的技能目录：$SkillsDir"
    if ($existing.Count -gt 1) {
      Write-Warn2 ("另有： " + (($existing | Select-Object -Skip 1) -join ' ; '))
      Write-Warn2 "如需装到别处，用 -SkillsDir 指定。"
    }
  } else {
    $SkillsDir = $candidates[0]
    Write-Warn2 "没找到任何已有技能目录，默认使用：$SkillsDir"
  }
}
if (-not (Test-Path -LiteralPath $SkillsDir)) {
  New-Item -ItemType Directory -Force -Path $SkillsDir | Out-Null
}

$dest = Join-Path $SkillsDir $name
Write-Step "目标：$dest"

# ---------- 2. 复制文件 ----------
if (Test-Path -LiteralPath $dest) {
  Write-Step "目标已存在，覆盖更新。"
}

$files = @(
  'SKILL.md', 'README.md', 'LICENSE', 'INSTALL.md',
  'references\cli-and-api.md',
  'references\export-and-deliver.md',
  'references\design-checklist.md',
  'references\pcb-layout-routing.md',
  'references\ai-routing.md',
  'scripts\probe_project.js',
  'scripts\add_doc_pages.js',
  'scripts\fix_pcb_outline.js',
  'scripts\route_grid.js',
  'scripts\export_sch_png.js'
)

foreach ($rel in $files) {
  $from = Join-Path $src $rel
  if (-not (Test-Path -LiteralPath $from)) { throw "源文件缺失：$from" }
  $to = Join-Path $dest $rel
  $toDir = Split-Path -Parent $to
  if (-not (Test-Path -LiteralPath $toDir)) { New-Item -ItemType Directory -Force -Path $toDir | Out-Null }
  Copy-Item -LiteralPath $from -Destination $to -Force
}
Write-Ok "已复制 $($files.Count) 个文件。"

# ---------- 3. 定位嘉立创EDA ----------
if (-not $LcedaExe) {
  $cmd = Get-Command lceda-pro -ErrorAction SilentlyContinue
  if ($cmd) { $LcedaExe = $cmd.Source }

  if (-not $LcedaExe) {
    $probe = @(
      "$env:ProgramFiles\LCEDA-Pro\lceda-pro.exe",
      "${env:ProgramFiles(x86)}\LCEDA-Pro\lceda-pro.exe",
      "$env:LOCALAPPDATA\Programs\lceda-pro\lceda-pro.exe",
      "$env:LOCALAPPDATA\Programs\LCEDA-Pro\lceda-pro.exe"
    ) | Where-Object { Test-Path -LiteralPath $_ }
    if ($probe) { $LcedaExe = $probe | Select-Object -First 1 }
  }

  if (-not $LcedaExe) {
    $roots = @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall',
               'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall',
               'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall')
    foreach ($r in $roots) {
      if (-not (Test-Path $r)) { continue }
      $hit = Get-ItemProperty "$r\*" -ErrorAction SilentlyContinue |
             Where-Object { $_.DisplayName -match 'EDA|立创|EasyEDA|LCEDA' } |
             ForEach-Object { $_.InstallLocation, ($_.DisplayIcon -replace ',\d+$','') } |
             Where-Object { $_ } |
             ForEach-Object { Join-Path $_ 'lceda-pro.exe' } |
             Where-Object { Test-Path -LiteralPath $_ } |
             Select-Object -First 1
      if ($hit) { $LcedaExe = $hit; break }
    }
  }

  if (-not $LcedaExe) {
    # 非系统盘安装（很常见）：浅扫各盘符根目录
    foreach ($d in (Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Name -match '^[A-Z]$' })) {
      $hit = Get-ChildItem -LiteralPath "$($d.Name):\" -Filter 'lceda-pro.exe' -Depth 2 -ErrorAction SilentlyContinue |
             Select-Object -First 1 -ExpandProperty FullName
      if ($hit) { $LcedaExe = $hit; break }
    }
  }
}

if ($LcedaExe -and (Test-Path -LiteralPath $LcedaExe)) {
  Write-Ok "嘉立创EDA：$LcedaExe"
} else {
  Write-Warn2 "未自动找到 lceda-pro.exe，占位符 <lceda-pro.exe> 保持原样。"
  Write-Warn2 "请手动定位后重跑： -LcedaExe '<绝对路径>\lceda-pro.exe'"
  $LcedaExe = $null
}

# ---------- 4. 回填占位符 ----------
if ($LcedaExe) {
  $targets = @('SKILL.md', 'references\cli-and-api.md', 'references\export-and-deliver.md')
  foreach ($rel in $targets) {
    $p = Join-Path $dest $rel
    if (-not (Test-Path -LiteralPath $p)) { continue }
    $txt = Get-Content -LiteralPath $p -Raw -Encoding UTF8
    $txt = $txt.Replace('<lceda-pro.exe>', $LcedaExe)
    Set-Content -LiteralPath $p -Value $txt -Encoding UTF8 -NoNewline
  }
  Write-Ok "已把 <lceda-pro.exe> 替换为真实路径。"
}

# 输出目录
$outDir = Join-Path $dest 'out'
if (-not (Test-Path -LiteralPath $outDir)) { New-Item -ItemType Directory -Force -Path $outDir | Out-Null }
$pngScript = Join-Path $dest 'scripts\export_sch_png.js'
$txt = Get-Content -LiteralPath $pngScript -Raw -Encoding UTF8
$txt = $txt -replace "const OUT_DIR = '[^']*';", ("const OUT_DIR = '" + ($outDir -replace '\\','/') + "/';")
Set-Content -LiteralPath $pngScript -Value $txt -Encoding UTF8 -NoNewline
Write-Ok "PNG 输出目录：$outDir"

# ---------- 5. 下一步 ----------
Write-Host ''
Write-Host '================ 接下来的三步 ================' -ForegroundColor White
Write-Host '1) 手动打开嘉立创EDA专业版（V4.1+），并打开要操作的工程'
if ($LcedaExe) {
  Write-Host "2) 连通性自检："
  Write-Host "   & `"$LcedaExe`" doctor"
  Write-Host "   & `"$LcedaExe`" session list"
} else {
  Write-Host '2) 先用 -LcedaExe 重跑本脚本，再执行 doctor / session list'
}
Write-Host "3) 让 AI 读 $dest\INSTALL.md 的「第 6 步」，取 UUID 回填脚本并跑 probe_project.js"
Write-Host ''
Write-Ok "技能已就位：$dest"
Write-Host '说明：UUID 是工程相关的，必须由 AI 用真实工程取值回填，本脚本无法代填。'
