#!/usr/bin/env bash
# 安装 biosignal-afe-lceda 技能到本机 AI 客户端的 skills 目录（macOS / Linux）。
# 只做：挑目录 → 复制 → 定位/回填嘉立创EDA 路径 → 打印自检命令。不联网、不写系统配置。
#
# 用法：
#   bash ./install/install.sh
#   SKILLS_DIR="$HOME/.claude/skills" LCEDA_EXE="/Applications/LCEDA-Pro.app/Contents/MacOS/lceda-pro" bash ./install/install.sh
set -euo pipefail

NAME="biosignal-afe-lceda"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

say()  { printf '\033[36m[install]\033[0m %s\n' "$*"; }
warn() { printf '\033[33m[install]\033[0m %s\n' "$*"; }
ok()   { printf '\033[32m[install]\033[0m %s\n' "$*"; }

# ---------- 1. 选技能目录 ----------
SKILLS_DIR="${SKILLS_DIR:-}"
if [ -z "$SKILLS_DIR" ]; then
  for c in "$HOME/.claude/skills" "$HOME/.codex/skills" "$HOME/.agents/skills"; do
    if [ -d "$c" ]; then SKILLS_DIR="$c"; break; fi
  done
fi
if [ -z "$SKILLS_DIR" ]; then
  SKILLS_DIR="$HOME/.claude/skills"
  warn "没找到已有技能目录，默认使用 $SKILLS_DIR"
else
  say "技能目录：$SKILLS_DIR"
fi
mkdir -p "$SKILLS_DIR"
DEST="$SKILLS_DIR/$NAME"
mkdir -p "$DEST"

# ---------- 2. 复制文件 ----------
FILES=(
  SKILL.md README.md LICENSE INSTALL.md
  references/cli-and-api.md
  references/export-and-deliver.md
  references/design-checklist.md
  references/pcb-layout-routing.md
  references/ai-routing.md
  scripts/probe_project.js
  scripts/add_doc_pages.js
  scripts/fix_pcb_outline.js
  scripts/route_grid.js
  scripts/export_sch_png.js
)
for f in "${FILES[@]}"; do
  if [ ! -f "$SRC/$f" ]; then echo "源文件缺失：$SRC/$f" >&2; exit 1; fi
  mkdir -p "$DEST/$(dirname "$f")"
  cp -f "$SRC/$f" "$DEST/$f"
done
ok "已复制 ${#FILES[@]} 个文件到 $DEST"

# ---------- 3. 定位嘉立创EDA ----------
LCEDA_EXE="${LCEDA_EXE:-}"
if [ -z "$LCEDA_EXE" ]; then
  if command -v lceda-pro >/dev/null 2>&1; then
    LCEDA_EXE="$(command -v lceda-pro)"
  fi
fi
if [ -z "$LCEDA_EXE" ]; then
  for c in "/Applications/LCEDA-Pro.app/Contents/MacOS/lceda-pro" \
           "/Applications/EasyEDA Pro.app/Contents/MacOS/lceda-pro" \
           "/opt/lceda-pro/lceda-pro" "/usr/local/bin/lceda-pro"; do
    if [ -x "$c" ]; then LCEDA_EXE="$c"; break; fi
  done
fi
if [ -z "$LCEDA_EXE" ] && [ -d /opt ]; then
  found="$(find /opt -maxdepth 3 -name lceda-pro -type f 2>/dev/null | head -n1 || true)"
  [ -n "$found" ] && LCEDA_EXE="$found"
fi

if [ -n "$LCEDA_EXE" ] && [ -x "$LCEDA_EXE" ]; then
  ok "嘉立创EDA：$LCEDA_EXE"
else
  warn "未自动找到 lceda-pro，占位符 <lceda-pro.exe> 保持原样。"
  warn "请重跑并指定：LCEDA_EXE='/绝对路径/lceda-pro' bash ./install/install.sh"
  LCEDA_EXE=""
fi

# ---------- 4. 回填占位符 ----------
if [ -n "$LCEDA_EXE" ]; then
  for f in SKILL.md references/cli-and-api.md references/export-and-deliver.md; do
    [ -f "$DEST/$f" ] || continue
    escaped="$(printf '%s' "$LCEDA_EXE" | sed -e 's/[\/&]/\\&/g')"
    sed -i.bak "s|<lceda-pro.exe>|$escaped|g" "$DEST/$f" && rm -f "$DEST/$f.bak"
  done
  ok "已把 <lceda-pro.exe> 替换为真实路径。"
fi

mkdir -p "$DEST/out"
sed -i.bak "s|^const OUT_DIR = .*;|const OUT_DIR = '$DEST/out/';|" "$DEST/scripts/export_sch_png.js" && rm -f "$DEST/scripts/export_sch_png.js.bak"
ok "PNG 输出目录：$DEST/out"

# ---------- 5. 下一步 ----------
echo
echo "================ 接下来的三步 ================"
echo "1) 手动打开嘉立创EDA专业版（V4.1+），并打开要操作的工程"
if [ -n "$LCEDA_EXE" ]; then
  echo "2) 连通性自检："
  echo "   \"$LCEDA_EXE\" doctor"
  echo "   \"$LCEDA_EXE\" session list"
else
  echo "2) 先用 LCEDA_EXE=... 重跑本脚本，再执行 doctor / session list"
fi
echo "3) 让 AI 读 $DEST/INSTALL.md 第 6 步：取 UUID 回填脚本并跑 probe_project.js"
echo
ok "技能已就位：$DEST"
echo "说明：UUID 是工程相关的，必须由 AI 用真实工程取值回填，本脚本无法代填。"
