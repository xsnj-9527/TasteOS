import { createRoot } from "react-dom/client"
import type { ArmComparison, HoldoutManifest, HoldoutReport } from "../src/holdout"
import "./m34-report.css"

type ReportPayload = {
  report: HoldoutReport
  manifest: HoldoutManifest
  images: Record<string, string>
}

const { report, manifest, images }: ReportPayload = JSON.parse(
  document.getElementById("report-data")!.textContent!,
)

const pairMap = new Map(manifest.pairs.map((p) => [p.id, p]))
const pct = (n: number) => `${(n * 100).toFixed(1)}%`
const ciText = ([lo, hi]: [number, number]) => `[${pct(lo)}, ${pct(hi)}]`
const choiceName = (c: "a" | "b" | "abstain" | null) =>
  c === "a" ? "图 A" : c === "b" ? "图 B" : c === "abstain" ? "弃答" : "失败"

const focusComparisons: ArmComparison[] = report.comparisons.filter(
  (c) => (c.baseArm === "B" && c.targetArm === "C") || (c.baseArm === "C" && c.targetArm === "D"),
)

function ReportApp() {
  return (
    <>
      <header>
        <div className="review-top">
          <strong>TasteOS</strong>
          <small>
            M3.4 留出预测实验对比报告　/　{manifest.version}（{report.totalPairs} 组）
          </small>
        </div>
      </header>

      <main className="m34-rep">
        <section className="m34-banner">
          <small className="accent">双向 SHA-256 封存校验已通过 · 已按同一留出集盲测揭示</small>
          <p>{report.disclaimer}</p>
          <div className="m34-seals">
            <span>holdoutDigest: {report.holdoutDigest.slice(0, 16)}…</span>
            <span>profileDigest: {report.profileDigest.slice(0, 16)}…</span>
            <span>answerSeal: {report.answerSeal.slice(0, 16)}…</span>
            <span>predictionSeal: {report.predictionSeal.slice(0, 16)}…</span>
          </div>
        </section>

        <section>
          <h2>人类答案分布（随机猜测 50% 基线仅适用于明确二选一）</h2>
          <div className="m34-breakdown">
            <strong>明确二选一：{report.humanBreakdown.explicit} 组</strong>
            <span>仅相对更好（不收藏）：{report.humanBreakdown.relativeOnly} 组</span>
            <span>都喜欢：{report.humanBreakdown.both} 组</span>
            <span>都不喜欢：{report.humanBreakdown.neither} 组</span>
            <span>跳过：{report.humanBreakdown.skip} 组</span>
          </div>
        </section>

        <section>
          <h2>A / B / C / D 对照指标对比</h2>
          <div className="m34-table-wrap">
            <table className="m34-table">
              <thead>
                <tr>
                  <th>实验组</th>
                  <th>模型实际版本</th>
                  <th>二选一命中 / 总数</th>
                  <th>总准确率（95% Wilson CI）</th>
                  <th>已答准确率（95% Wilson CI）</th>
                  <th>预测覆盖率</th>
                  <th>弃答 / 失败</th>
                  <th>仅相对更好辅助命中</th>
                  <th>Token（输入/命中/输出）与估算</th>
                </tr>
              </thead>
              <tbody>
                {report.arms.map((arm) => (
                  <tr key={arm.arm}>
                    <td>
                      <strong>Arm {arm.arm}</strong>
                    </td>
                    <td>{arm.reportedModels.join(", ") || "—"}</td>
                    <td>
                      {arm.explicitHits} / {arm.explicitTotal}
                    </td>
                    <td>
                      <strong>{pct(arm.accuracyAllExplicit)}</strong>{" "}
                      <small>{ciText(arm.wilsonAllExplicit)}</small>
                    </td>
                    <td>
                      {pct(arm.accuracyAnswered)} <small>{ciText(arm.wilsonAnswered)}</small>
                    </td>
                    <td>{pct(arm.coverage)}</td>
                    <td>
                      {arm.abstainCount} / {arm.errorCount}
                    </td>
                    <td>
                      {arm.relativeOnlyTotal
                        ? `${arm.relativeOnlyHits} / ${arm.relativeOnlyTotal} (${pct(arm.relativeOnlyAccuracy)})`
                        : "0 / 0"}
                    </td>
                    <td>
                      <small>
                        {arm.totalInputTokens} / {arm.totalHitTokens} / {arm.totalOutputTokens} · ¥
                        {arm.totalHighCny.toFixed(4)}
                      </small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section>
          <h2>关键配对对比（McNemar 精确检验）</h2>
          <div className="m34-comp-grid">
            {report.comparisons.map((c) => (
              <article key={`${c.baseArm}-${c.targetArm}`} className="m34-comp-card">
                <small className="accent">{c.label}</small>
                <div className="m34-delta">
                  净变化 {c.deltaHits >= 0 ? `+${c.deltaHits}` : c.deltaHits} 组（
                  {c.deltaAccuracy >= 0 ? "+" : ""}
                  {pct(c.deltaAccuracy)}）
                </div>
                <p>
                  改进 +{c.improved} 组 · 退步 -{c.regressed} 组 · 同对 {c.bothRight} · 同错{" "}
                  {c.bothWrong}
                </p>
                <small>双侧 McNemar 精确 p = {c.mcnemarP}</small>
              </article>
            ))}
          </div>
        </section>

        <section>
          <h2>保留的退步案例（{focusComparisons.map((c) => `${c.targetArm} vs ${c.baseArm}`).join(" · ")}）</h2>
          {focusComparisons.map((comp) => (
            <div key={`${comp.baseArm}-${comp.targetArm}`} style={{ marginTop: 18 }}>
              <h3>
                {comp.label}：退步 {comp.regressed} 例
              </h3>
              {comp.regressionCases.length === 0 ? (
                <p>本组对照无退步案例。</p>
              ) : (
                comp.regressionCases.map((rc) => {
                  const pair = pairMap.get(rc.pairId)
                  return (
                    <article key={rc.pairId} className="m34-case">
                      <div className="m34-case-imgs">
                        {pair &&
                          (["a", "b"] as const).map((side) => (
                            <figure key={side}>
                              <img
                                src={images[pair[side].sha256]}
                                alt=""
                                className={rc.humanChoice === side ? "chosen" : ""}
                              />
                              <figcaption>
                                图 {side.toUpperCase()}
                                {rc.humanChoice === side ? " · 人类选择" : ""}
                              </figcaption>
                            </figure>
                          ))}
                      </div>
                      <div className="stack">
                        <strong>
                          组别 {rc.pairId}（{rc.medium}）· 人类选择：{choiceName(rc.humanChoice)}
                        </strong>
                        <p>
                          <strong>Arm {comp.baseArm}（命中）</strong>：{choiceName(rc.baseChoice)} —{" "}
                          {rc.baseRationale}
                        </p>
                        <p>
                          <strong>Arm {comp.targetArm}（退步）</strong>：{choiceName(rc.targetChoice)} —{" "}
                          {rc.targetRationale}
                        </p>
                      </div>
                    </article>
                  )
                })
              )}
            </div>
          ))}
        </section>
      </main>
    </>
  )
}

createRoot(document.getElementById("root")!).render(<ReportApp />)
