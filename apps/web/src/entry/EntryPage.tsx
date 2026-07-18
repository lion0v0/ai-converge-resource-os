import {
  ArrowDown,
  ArrowRight,
  Box,
  Check,
  CircleAlert,
  Database,
  FileCheck2,
  Fingerprint,
  GitBranch,
  Globe2,
  Link2,
  LockKeyhole,
  Orbit,
  Radio,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Waypoints,
} from 'lucide-react'
import ResourceUniverse from './ResourceUniverse'
import { entryChapters, type EntryChapterId } from './entryContent'
import './entry.css'

const chapterIcons = {
  discover: Radio,
  review: ShieldCheck,
  relay: Fingerprint,
  manifest: FileCheck2,
} satisfies Record<EntryChapterId, typeof Radio>

const chapterStage = {
  discover: 0,
  review: 1,
  relay: 2,
  manifest: 3,
} satisfies Record<EntryChapterId, number>

const previewRows = [
  { title: '王道操作系统课程资料', source: '公开课程', tone: 'warning', status: '待授权确认' },
  { title: 'Operating Systems: Three Easy Pieces', source: '公开教材', tone: 'success', status: '可信来源' },
  { title: '408 组成原理课程仓库', source: 'GitHub', tone: 'info', status: '解析完成' },
  { title: '计算机网络复习讲义', source: '本地目录', tone: 'success', status: '已匹配归档' },
] as const

export default function EntryPage() {
  return (
    <div className="entry-page">
      <ResourceUniverse />
      <a className="entry-skip-link" href="#entry-main">跳到主要内容</a>

      <header className="entry-nav" aria-label="进入页导航">
        <a className="entry-brand" href="/" aria-label="AI Resource OS 进入页">
          <span className="entry-brand-mark" aria-hidden="true"><Waypoints size={18} /></span>
          <span><strong>AI Resource OS</strong><small>PRIVATE RESOURCE FLOW</small></span>
        </a>
        <nav aria-label="页面章节">
          <a href="#discover">发现</a>
          <a href="#review">审查</a>
          <a href="#relay">接力</a>
          <a href="#manifest">交接</a>
        </nav>
        <a className="entry-nav-workbench" href="/app" aria-label="进入工作台"><span>进入工作台</span><ArrowRight size={15} /></a>
      </header>

      <main id="entry-main">
        <section className="entry-hero" aria-labelledby="entry-title" data-entry-stage="0">
          <div className="entry-hero-copy">
            <p className="entry-kicker"><i /> 私人资源获取系统</p>
            <h1 id="entry-title">AI Resource OS</h1>
            <p className="entry-hero-statement">让散落的资源，形成一条可信的知识流。</p>
            <p className="entry-hero-body">搜索公开与已授权资源，确认风险，在敏感步骤交还控制权，最终沉淀为可验证的 Manifest。</p>
            <div className="entry-hero-actions">
              <a className="entry-primary-action" href="/app">进入工作台 <ArrowRight size={18} /></a>
              <a className="entry-text-action" href="#discover">查看资源流 <ArrowDown size={16} /></a>
            </div>
            <ul className="entry-live-signals" aria-label="资源流状态">
              <li><span className="trusted" />公开来源</li>
              <li><span className="relay" />人工接力</li>
              <li><span className="archive" />Manifest 就绪</li>
            </ul>
          </div>

          <HeroSpatialStatus />
          <div className="entry-hero-coordinate" aria-hidden="true"><span>RESOURCE UNIVERSE</span><b>3D / LIVE</b></div>
          <a className="entry-scroll-cue" href="#discover" aria-label="继续查看发现流程"><ArrowDown size={18} /></a>
        </section>

        <div className="entry-chapter-stack">
          {entryChapters.map((chapter) => {
            const ChapterIcon = chapterIcons[chapter.id]
            return (
              <section
                className={`entry-chapter entry-chapter-${chapter.id}`}
                id={chapter.id}
                key={chapter.id}
                aria-labelledby={`${chapter.id}-title`}
                data-entry-stage={chapterStage[chapter.id]}
              >
                <div className="entry-chapter-index" aria-hidden="true">{chapter.index}</div>
                <div className="entry-chapter-copy">
                  <p className="entry-chapter-kicker"><ChapterIcon size={16} />{chapter.eyebrow}</p>
                  <h2 id={`${chapter.id}-title`}>{chapter.title}</h2>
                  <p>{chapter.description}</p>
                </div>
                <div className="entry-signal-list" aria-label={`${chapter.eyebrow}状态`}>
                  <div className="entry-stage-track" aria-hidden="true">
                    {entryChapters.map((item) => <i className={item.id === chapter.id ? 'active' : ''} key={item.id} />)}
                  </div>
                  {chapter.signals.map((signal, index) => (
                    <div className="entry-signal-row" key={signal}>
                      <span>{String(index + 1).padStart(2, '0')}</span>
                      <strong>{signal}</strong>
                      {chapter.id === 'review' && index === 1 ? <CircleAlert size={16} /> : <Check size={16} />}
                    </div>
                  ))}
                </div>
              </section>
            )
          })}
        </div>

        <section className="entry-product" aria-labelledby="entry-product-title">
          <div className="entry-product-intro">
            <p><ScanLine size={16} /> 实际工作台</p>
            <h2 id="entry-product-title">信号最终落进一张可执行的资源队列。</h2>
            <span>候选、授权、风险、归档与交接保持在同一条任务上下文里。</span>
          </div>
          <EntryWorkbenchPreview />
        </section>

        <section className="entry-final" aria-labelledby="entry-final-title" data-entry-stage="3">
          <div className="entry-final-mark" aria-hidden="true"><Orbit size={38} /></div>
          <p>RESOURCE FLOW READY</p>
          <h2 id="entry-final-title">下一份资源，从这里进入系统。</h2>
          <a className="entry-primary-action" href="/app">进入工作台 <ArrowRight size={18} /></a>
        </section>
      </main>

      <footer className="entry-footer">
        <span>AI Resource OS</span>
        <span>仅处理公开或已授权资源</span>
      </footer>
    </div>
  )
}

function HeroSpatialStatus() {
  return (
    <div className="entry-spatial-status" aria-label="实时资源流概览">
      <div className="entry-core-label" aria-hidden="true">
        <span>LIVE RESOURCE GRAPH</span>
        <strong>3,000</strong>
        <small>SEMANTIC SIGNALS</small>
      </div>

      <article className="entry-float-panel entry-float-panel--source">
        <header><Globe2 size={14} /><span>资源汇入</span><i className="trusted" /></header>
        <strong>12 个候选</strong>
        <p>公开网页 · GitHub · PDF</p>
      </article>

      <article className="entry-float-panel entry-float-panel--relay">
        <header><LockKeyhole size={14} /><span>授权检查</span><i className="relay" /></header>
        <strong>1 项暂停</strong>
        <p>等待人工接力，不托管凭据</p>
      </article>

      <article className="entry-float-panel entry-float-panel--archive">
        <header><Database size={14} /><span>Manifest</span><i className="archive" /></header>
        <strong>9 项就绪</strong>
        <p>来源链与 SHA-256 已校验</p>
      </article>
    </div>
  )
}

function EntryWorkbenchPreview() {
  return (
    <div className="entry-preview-stage" data-entry-preview="true" aria-label="工作台功能预览">
      <div className="entry-preview-shell">
        <div className="entry-preview-topbar">
          <span><Sparkles size={13} /> AI Resource OS</span>
          <div><i className="trusted" />连接器正常</div>
          <div><i className="relay" />待接力 4</div>
          <div><i className="archive" />Manifest 9</div>
        </div>
        <div className="entry-preview-body">
          <aside aria-hidden="true">
            <span className="active"><Radio size={13} />候选队列</span>
            <span><ShieldCheck size={13} />风险审查</span>
            <span><Box size={13} />资源归档</span>
            <span><Link2 size={13} />交接导出</span>
          </aside>
          <section className="entry-preview-ledger" aria-label="候选资源预览">
            <header><span>资源候选队列</span><small>8 项待审</small></header>
            {previewRows.map((row) => (
              <div className="entry-preview-row" key={row.title}>
                <i className={row.tone} />
                <strong>{row.title}</strong>
                <span>{row.source}</span>
                <em className={row.tone}>{row.status}</em>
              </div>
            ))}
            <footer>
              <span><i className="trusted" />09:28 来源解析完成</span>
              <span><i className="relay" />09:29 等待人工授权</span>
            </footer>
          </section>
          <aside className="entry-preview-inspector">
            <p>资源检查</p>
            <strong>王道操作系统课程资料</strong>
            <dl>
              <div><dt>来源</dt><dd>公开课程</dd></div>
              <div><dt>授权</dt><dd>需要人工确认</dd></div>
              <div><dt>风险</dt><dd>中风险</dd></div>
              <div><dt>下一步</dt><dd>打开人工接力</dd></div>
            </dl>
          </aside>
        </div>
      </div>
      <div className="entry-preview-caption" aria-hidden="true"><GitBranch size={15} /> SEARCH → REVIEW → RELAY → ARCHIVE → MANIFEST</div>
    </div>
  )
}
