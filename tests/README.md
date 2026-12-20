# 测试用例

三个案例都能在任意已打开的 .eprj3/.eprj2 工程上跑。运行方式统一：

```powershell
$exe = "G:\lceda-pro\lceda-pro.exe"
$sid = (自己的 sessionId)
$tmp = "$env:TEMP\t.js"
$nonce = [guid]::NewGuid().ToString('N').Substring(0,10)
("// nonce=$nonce`r`n" + (Get-Content .\t1_smoke.js -Raw)) | Set-Content $tmp -Encoding UTF8
& "C:\Windows\System32\cmd.exe" /c "`"$exe`" invoke --session $sid --ext-uuid eda --code-file `"$tmp`" --timeout 240000 > `"$env:TEMP\t.out`" 2>&1"
Get-Content "$env:TEMP\t.out" -Raw
```

> 不注 nonce 会命中缓存，第二次跑结果与第一次逐字相同——那不是通过，是没执行。

## T1 CLI 通路冒烟（`t1_smoke.js`）

预期输出（字段齐全即通过）：

```json
{"ok":true,"value":{"app":"lceda-pro","session":"...","projects":1,"pcbUuid":"...","comps":41,"lines":406}}
```

判定：`projects ≥ 1`、`pcbUuid` 非空、`comps > 0`。任何一项为 0 或 null → 连接/工程状态有问题，先修 W0。

## T2 EEG 前端原理图生成并回读（`t2_eeg_frontend.js`）

做三件小事（不破坏现有图）：在当前原理图页放置 1 个器件 + 1 条网络标签，然后回读：

```json
{"ok":true,"value":{"placed":"R900","nets":["EEG_TEST"],"readback":{"comps":42,"wires":...,"netOk":true}}}
```

判定：放置后回读到的元件数 = 放置前 +1，且回读里能找到 `EEG_TEST` 网络。
这项通过 → 说明"放置 + 命名 + 回读校验"这条链路可用，完整 AFE 就可以按模板批量生成。

## T3 增量改版（`t3_incremental.js`）

读取当前 BOM 快照 → 模拟一次"新增一个器件"的改版 → 回读确认旧位号没变、新位号接着编：

```json
{"ok":true,"value":{"before":41,"after":42,"renumbered":[],"newRef":"C901"}}
```

判定：`renumbered` 为空数组（没有重排），`after = before + 1`。

## 跨工程验证

同一套脚本在第二个工程上跑 T1（必须）与 T2（建议），把两次输出贴进 `docs/case-ecg.md`，作为"跨工程可复用"的证据。
