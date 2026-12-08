# Pump.fun 6H Paper Bot — 工作笔记

## 比赛
- slug `u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8`，奖池 $2（1/0.6/0.4），3 付费名额，免费入场。
- 报名截止 2026-12-09T05:45Z；终局窗口是截止后才冻结的未来 6h 链上数据；dev 窗口是 2026-11-02~03 的 24h 数据（128,058 events，1,222 mints，63,369 个有事件的 slot）。
- 评分：net PnL（SOL），护栏：≥20 个不同币、每币 ≥0.01 SOL 往返、最大回撤 ≤50%；净 PnL 必须 >0 才有奖；house bot 占位不让位。
- Harness pumpfun-replay/v2：10 SOL，≤5 持仓，禁做空/杠杆；费用 95bps 协议 + 30bps creator + 5000 + 100000 lamports/笔；失败交易 200bps；延迟 2 slot；每回复每币买入 ≤ 其真实 SOL 储备的 1%；每批 ≤16 单；两次执行 action log 逐字节一致。

## Dev 窗口基线（本地 sim，failKey 默认）
| 策略 | net PnL | trips | wins | dd | 备注 |
|---|---|---|---|---|---|
| hold-cash | 0 | 0 | — | 0 | 基线 |
| equal-weight | -0.019 | 5 | 0 | 0.009 | 只买到 5 个币就占满仓位、永不卖 |
| sniper pilot | -0.489 | 354 | 45 | 0.053 | 最好 pilot：3 slot 内入场，+15% TP / -12% SL，10 slot 最大持有；分窗 Q1 -0.06 / Q2 -0.11 / Q3 -0.25 / Q4 -0.16，全负 |
| reversion pilot | -4.016 | 424 | 111 | 0.489 | |
| momentum pilot | -9.387 | 80 | 5 | 0.950 | 回撤超护栏；31,162 笔 insufficient_cash 拒单 |
| 自研最终版 | **+3.863** | 231 | 37 | 0.105 | grade-local 官方：+3.639 SOL，232 币，dd 0.110，2x 费用 +3.06；分窗 Q1 -0.28 / Q2 -0.58 / Q3 +1.28 / Q4 +3.06，均值 +0.87/窗；多 fail key（11/22/33/44）均值 +1.46/窗、FULL +3.62 |

## 数据结构发现
- 1,222 个币中仅 35 个完成迁移（complete）；≥5 笔交易的 840 个币里，峰值 ≥2x 占 21.9%，≥3x 占 11.8%，≥5x 占 7.1%，≥10x 占 4.0%；买第 0 笔持有到最后：中位 0.94x、均值 1.24x（肥尾驱动）。
- 跑赢币的早期信号（前 10 笔交易）：价格已涨 ≥50% → P(峰值≥3x)=0.41（基准 0.12）；前 10 笔 0 卖出 → 0.41；净流入中位 12.7 SOL（其余 2.8）；前 10 笔跨中位 3 slot（其余 38）；但 creator 买入大是坏信号（跑赢币中位 0.10 SOL vs 其余 0.79）。
- 跑到 2x 中位 7 slot、到 3x 中位 28 slot——赢家动得非常快；p90 到 3x 是 1350 slot。
- 关键教训：买在涨幅之后（+15~50%）等于买在初始尖峰顶部，多数币随后回落到开盘价 → 从入场价看 -13~-33%，止损被打穿。sniper 赢在“涨之前买、成本就是开盘价”。
- Sweep1（v1 动量入场，按 6h 四分窗均值）：全部组合为负；最好 mean -0.40/窗（minRunup 0.5, stake 0.1, stop 0.4）；minNetSol 几乎无影响；宽止损优于窄止损；Q3 最差、Q4 接近打平——区间制度差异大，防过拟合必须看多窗。
- Sweep2a（早期入场 age≤10）：最好 mean -0.375/窗，略优于 sweep1。
- 关键修正（逐笔竞价分析）：信号本身就是涨幅——等看到 +50% 再入场时涨幅多半已走完（入场后先到 +100% 的概率仅 20-47%，先到 -20% 的 47-100%）。真正有效的入场是开盘价附近、涨之前买。
- Sweep3（开盘附近无过滤买入、0.02 SOL 首笔、金字塔加仓到 0.1、止损 -25%、跟踪止损 35%、最长持有 200 slot）：最好 mean -0.147/窗（Q1 -0.30 / Q2 -0.46 / Q3 -0.27 / Q4 +0.44），dd 0.048。maxDevBuySol 0.5 远优于 2.5（币数 46 vs 85，均值更好——dev 大额买入是强负信号）；maxHold 200 远优于 1000；trail 0.35 优于 0.2。
- Sweep4（maxSells 0、buySlip 500）：最好 mean -0.073/窗；maxSells=0 明确更好；buySlip 500 > 1500；maxBuyers=3 最稳（worst -0.24）但均值略低。
- Sweep5（addStep 0.2、tpMult 0）：最好 mean -0.011/窗，基本打平；addStep 0.2 >> 0.05（加仓要更挑）；不做部分止盈更好；earlyInitialSol 0.02 >> 0.05。
- Sweep6（stake 0.15、addSol 0.1、maxHold 150）：最好 mean +0.062/窗，首次转正（Q1 -0.18 / Q2 -0.37 / Q3 -0.05 / Q4 +0.84）；但 exBest -0.266，均值靠 Q4 大赢家驱动。
- Sweep7（stake 0.4、addSol 0.2）：最好 mean +0.313/窗（Q1 -0.19 / Q2 -0.55 / Q3 +0.18 / Q4 +1.82），dd 0.083；大仓位明显更好，但方差也大，exBest -0.353，Q2 仍 -0.55。
- Sweep8b（stake 1.0、addSol 0.3、maxHold 120、holdIfUp 0.2）：最好 mean +0.756/窗。
- Sweep9（stake 1.5）：最好 mean +0.871/窗（Q1 -0.28 / Q2 -0.58 / Q3 +1.28 / Q4 +3.06），dd 0.111；动量分支（maxEntryAge 300）无增益，已关闭（maxEntryAge 5）。
- Sweep10（放宽入场门槛、stake 2.0）：无提升，参数面已收敛。最终参数：earlyAge 5、stake 1.5、addSol 0.3、addStep 0.2、stopLoss 0.25、trail 0.35、trailArm 0.2、maxHold 120、holdIfUp 0.2、maxDevBuySol 0.5、maxSells 0、buySlipBps 500、minBuySol 0.01、earlyInitialSol 0.02。
- 最终验证：grade-local 官方 +3.639 SOL（90% 区间 -1.64..+10.14），232 币 ≥0.01 SOL 往返，dd 0.110，护栏通过，2x 费用 +3.06；L1 regrade 逐字节复现（确定性通过）；全窗 sim +3.86 SOL，exBest +1.36（去掉最好一笔仍为正）；多 fail key 均值 +1.46/窗。
- 风险画像：肥尾策略——3 个币贡献 94% 收益，去掉它们全窗 -2.05 SOL；单窗胜负取决于是否抓到可交易的 10x+ 跑赢币（Q3/Q4 抓到，Q1/Q2 没抓到）。相对 house bot（sniper 全窗 -0.49、分窗全负）仍是明显优势。
- 深度反推第 3 轮（按用户 2026-12-08 15:25 定义：整轮深读找全问题）：strategy.ts 全文重读。确认两点：① maxEntries=2 只卡首次入场次数（加仓不计 entries），stake 1.5 靠 0.02+5×0.3 加仓可达，设计自洽、无需改；② 动量分支（minRunup/minNetSol/minBuyers）在 maxEntryAge=5 下不可达，是死代码（sweep10 已验证开它无增益），运行时无影响，保留作参数面，不修。未发现逻辑问题，本轮零改动，循环到头。
- grade-local --stress 20 份已跑完（exit 0，约 57 分钟），但 per-copy 表被 `tail -12` 截掉、临时目录已清理，未能取回 20 份分数；基础 grade 与之前逐字节一致（同一 result_sha256）。稳健性结论以多 fail key（4 钥匙 × 5 窗口，均值 +1.46/窗）、walk-forward 分窗、2x 费用 +3.06 为据。
- 安全检查（bug-hunter）：无发现；密钥扫描命中全是 token_amount 等字段名误报；无 eval/child_process/fetch/fs/env/随机数/时钟；vendor shim 与 kit SDK sha256 一致；订单数上限三处均有守卫；确定性已由 grade-local L1 regrade 证实。
- 提交状态：本地 git 已提交 60fa29c（未 push）；GitHub 仓库尚未建——MCP create_repository 报 403（App 无权建仓库），需主代理在 github.com 上建公开仓库 TvvT0712-nb/pump-fun-6h-paper-bot 并加进 Muse GitHub App 后再推；README 徽章、.makefun/owner.json、MIT LICENSE 已就绪。

## 获胜标准（数字版）
1. 终局净 PnL > 0（扣全部费用），且打败 hold-cash。
2. 护栏：≥20 币各 ≥0.01 SOL 往返；dd ≤ 50%（目标 ≤15%，留足余量）。
3. 多窗口稳定：4 个 6h 分窗里多数为正、最差窗不太负；exBest（去掉最好一笔后）仍为正或接近正；多个 fail key 下稳定。
4. 打败 3 个 pilot + equal-weight + hold-cash，且有 margin（目标 dev 全窗净 PnL > +0.5 SOL，单窗均值 > +0.1 SOL）。
5. 费用后赚钱：2x 费用下仍不亏大钱。
