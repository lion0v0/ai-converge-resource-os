export type EntryChapterId = 'discover' | 'review' | 'relay' | 'manifest'

export type EntryChapter = {
  id: EntryChapterId
  index: string
  eyebrow: string
  title: string
  description: string
  signals: readonly string[]
}

export const entryChapters: readonly EntryChapter[] = [
  {
    id: 'discover',
    index: '01',
    eyebrow: '发现',
    title: '从分散来源，汇入同一条候选流。',
    description: '关键词、公开网页、代码仓库、课程、PDF 与本地目录被组织为可追踪的资源候选，而不是一堆失去上下文的链接。',
    signals: ['公开网页', 'GitHub 仓库', '课程与视频', '本地目录'],
  },
  {
    id: 'review',
    index: '02',
    eyebrow: '审查',
    title: '每一项资源，都先回答能不能信。',
    description: '来源、授权、风险、重复信号和下一步获取方式在执行前集中呈现。异常不会藏在日志深处，而会停在你面前。',
    signals: ['来源可信度', '授权范围', '重复依据', '风险说明'],
  },
  {
    id: 'relay',
    index: '03',
    eyebrow: '人工接力',
    title: '敏感步骤暂停，控制权回到你手里。',
    description: '登录、2FA、验证码、公众号和网盘保持人工完成。系统只在授权后的链接与下载处继续，不保存密码、Cookie 或长期会话。',
    signals: ['登录确认', '公众号路径', '网盘授权', '脱敏审计'],
  },
  {
    id: 'manifest',
    index: '04',
    eyebrow: '归档与交接',
    title: '从文件，变成可验证的学习输入。',
    description: '哈希、来源链、去重依据与授权说明随资源一同归档，最终导出干净的 Manifest，交给独立的 408 学习系统。',
    signals: ['完整性校验', '来源链', '归档去重', 'Manifest 就绪'],
  },
]
