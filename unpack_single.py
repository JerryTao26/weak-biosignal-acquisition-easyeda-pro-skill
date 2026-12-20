#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
unpack_single.py —— 把 biosignal-afe-skill.single.md 切分落盘成一个完整技能目录。

为什么需要它：单文件版把几十个文件内嵌在一个 md 里，让 AI 逐字手抄既慢又容易抄错
（尤其是 JS 里的引号和换行）。有了解包脚本，AI 只要跑一条命令。

用法：
    python unpack_single.py                       # 解到 ./biosignal-afe-lceda/
    python unpack_single.py --dst /path/to/dir    # 解到指定目录
    python unpack_single.py --verify              # 只校验，不落盘

安全说明：
    - 只写文本文件，不执行任何内容
    - 拒绝绝对路径和含 ".." 的路径（防目录穿越）
    - 已存在的同名文件会被覆盖（加 --keep 可跳过）
"""
import argparse
import os
import re
import sys

MARK = re.compile(r'^<<<<FILE: (.+?)<<<<[ \t]*$', re.M)
# 结束标记必须独占一行且前后无其它内容。
# INSTALL.md 正文里有一处用行内代码提到这个字面量（解释分块格式），
# 若用宽松的 find() 会把那句话当成结束标记，把文件截断成 572 字节。
END_RE = re.compile(r'^<<<<END FILE<<<<[ \t]*$', re.M)


def parse(text):
    """返回 [(相对路径, 内容)]，保持原顺序。

    生成器在每个块的内容末尾补了一个换行，好让 `<<<<END FILE<<<<` 独占一行；
    这里剥掉那一个换行，保证解包结果与原文件逐字节一致。
    """
    out = []
    for m in MARK.finditer(text):
        path = m.group(1).strip()
        start = m.end() + 1          # 跳过标记行后的换行
        em = END_RE.search(text, start)
        if not em:
            raise ValueError('文件块未闭合：%s' % path)
        content = text[start:em.start()]
        if content.endswith('\n'):
            content = content[:-1]
        out.append((path, content))
    return out


def safe_join(root, rel):
    """拒绝绝对路径与目录穿越。"""
    rel = rel.replace('\\', '/')
    if rel.startswith('/') or (len(rel) > 1 and rel[1] == ':'):
        raise ValueError('拒绝绝对路径：%s' % rel)
    if '..' in rel.split('/'):
        raise ValueError('拒绝目录穿越：%s' % rel)
    return os.path.join(root, *rel.split('/'))


def main():
    ap = argparse.ArgumentParser(description='切分 biosignal-afe-skill.single.md')
    ap.add_argument('--src', default='biosignal-afe-skill.single.md', help='单文件版路径')
    ap.add_argument('--dst', default='biosignal-afe-lceda', help='目标技能目录')
    ap.add_argument('--verify', action='store_true', help='只解析校验，不写文件')
    ap.add_argument('--keep', action='store_true', help='已存在的文件不覆盖')
    args = ap.parse_args()

    if not os.path.isfile(args.src):
        sys.exit('找不到：%s' % args.src)

    with open(args.src, encoding='utf-8') as fh:
        text = fh.read()

    try:
        blocks = parse(text)
    except ValueError as e:
        sys.exit('解析失败：%s' % e)

    if not blocks:
        sys.exit('没有解析到任何文件块 —— 这份 single.md 可能是坏的')

    print('解析到 %d 个文件' % len(blocks))

    if args.verify:
        for path, content in blocks:
            print('  %-42s %6d 字节' % (path, len(content.encode('utf-8'))))
        print('\n校验通过（未写盘）')
        return

    written = skipped = 0
    for path, content in blocks:
        try:
            target = safe_join(args.dst, path)
        except ValueError as e:
            print('跳过：%s' % e)
            skipped += 1
            continue
        if args.keep and os.path.exists(target):
            skipped += 1
            continue
        os.makedirs(os.path.dirname(target) or '.', exist_ok=True)
        with open(target, 'w', encoding='utf-8', newline='') as fh:
            fh.write(content)
        written += 1

    print('写入 %d 个文件到 %s' % (written, os.path.abspath(args.dst)))
    if skipped:
        print('跳过 %d 个' % skipped)
    print('\n下一步：读 INSTALL.md，按 0–8 步装完并自检。')


if __name__ == '__main__':
    main()
