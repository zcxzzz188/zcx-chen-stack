import { describe, it, expect, vi, beforeEach, afterEach } from 'vite-plus/test'
import { mount, flushPromises } from '@vue/test-utils'
import ElementPlus from 'element-plus'
import Wiki from '@/views/wiki/index.vue'
import { wikiApi } from '@/api/wiki'
import { knowledgeApi } from '@/api/knowledge'

vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }), useRoute: () => ({ query: {} }) }))
vi.mock('@/api/knowledge', () => ({ knowledgeApi: { status: vi.fn() } }))

vi.mock('@/api/wiki', () => ({ wikiApi: Object.fromEntries(['access', 'sources', 'inspect', 'authorize', 'revoke', 'jobs', 'compile', 'cancel', 'draft', 'affected', 'pages', 'pageDetail', 'createManualPage', 'editPage', 'versions', 'revision', 'submit', 'approve', 'publish', 'withdraw', 'restore'].map((key) => [key, vi.fn()])) }))
const source = { type: 'ARTICLE', id: '7', title: 'Redis 缓存说明', text: '缓存 TTL 为 60 秒', fingerprint: 'a'.repeat(64), originVersion: 'v1', parserVersion: 'p1', active: false }
const job = { requestId: 'synthetic-wiki-1', state: 'DRAFT_READY', maxCalls: 32, usedCalls: 2, maxUnits: 500000, usedUnits: 800, createdAt: '2026-10-26' }
let wrapper
beforeEach(() => {
  vi.clearAllMocks()
  knowledgeApi.status.mockResolvedValue({ data: { capabilities: { wikiRead: true, wikiSourceManage: true, wikiCompile: true, wikiEdit: true, wikiReview: true, wikiPublish: true } } })
  wikiApi.sources.mockResolvedValue({ data: { items: [source], total: 1 } })
  wikiApi.jobs.mockResolvedValue({ data: { items: [], total: 0 } })
  wikiApi.pages.mockResolvedValue({ data: [] })
  wikiApi.inspect.mockResolvedValue({ data: source })
  wikiApi.authorize.mockResolvedValue({ data: { ...source, active: true, snapshotId: 10, generation: 1 } })
})
afterEach(() => { wrapper?.unmount(); document.body.innerHTML = '' })
async function open(section = 'jobs') { wrapper?.unmount(); wrapper = mount(Wiki, { props: { section }, attachTo: document.body, global: { plugins: [ElementPlus] } }); await flushPromises(); return wrapper }
function button(text) { return wrapper.findAll('button').find((item) => item.text() === text) }
function dialogButton(text) { return [...document.body.querySelectorAll('button')].find((item) => item.textContent.trim() === text) }
function dialogButtonIn(dialog, text) { return [...dialog.querySelectorAll('button')].find((item) => item.textContent.trim() === text) }

describe('Wiki 管理端（合成 API 数据）', () => {
  it('保留 Wiki 页面与查询，移除通向已退役来源和整理入口的跳转', async () => {
    await open('pages')
    expect(wrapper.text()).toContain('Wiki页面')
    expect(wikiApi.pages).toHaveBeenCalled()
    await open('jobs')
    expect(button('管理来源')).toBeUndefined()
    await open('sources')
    expect(button('AI整理选中知识')).toBeUndefined()
    expect(wikiApi.sources).toHaveBeenCalled()
  })
  it('按任务填充编译标题与摘要，保留手工摘要并要求确认改动后的正文', async () => {
    const second = { ...job, requestId: 'synthetic-wiki-2' }
    const markdown = '## AI 编译标题\n\n缓存默认保留 60 秒。'
    wikiApi.jobs.mockResolvedValue({ data: { items: [job, second], total: 2 } })
    wikiApi.pages.mockResolvedValue({ data: [{ id: 2, title: '已有页面', summary: '历史摘要' }] })
    wikiApi.draft.mockImplementation(async (id) => ({ data: {
      requestId: id, bodyHash: id, markdown, title: 'AI 编译标题',
      summary: id === job.requestId ? '缓存默认保留 60 秒。' : '另一个任务的摘要。',
      sources: [], topics: ['缓存'], conflicts: [],
    } }))
    wikiApi.revision.mockResolvedValue({ data: { pageId: 2 } })
    wikiApi.versions.mockResolvedValue({ data: [] })
    await open()
    const preview = async (index) => {
      await wrapper.findAll('button').filter((item) => item.text() === '预览草稿')[index].trigger('click')
      await flushPromises()
      return [...document.body.querySelectorAll('[role=dialog]')].find((item) => item.querySelector('textarea'))
    }
    const setText = async (input, value) => {
      input.value = value
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await flushPromises()
    }
    const close = async (dialog) => {
      dialog.querySelector('.el-dialog__headerbtn').click()
      await flushPromises()
    }

    let dialog = await preview(0)
    expect(dialog.querySelector('input').value).toBe('AI 编译标题')
    expect(dialog.querySelector('textarea').value).toBe('缓存默认保留 60 秒。')
    expect(dialogButtonIn(dialog, '创建待审版本').disabled).toBe(false)
    await setText(dialog.querySelector('textarea'), '手工审核后的摘要。')
    await close(dialog)
    dialog = await preview(1)
    expect(dialog.querySelector('textarea').value).toBe('另一个任务的摘要。')
    await close(dialog)
    dialog = await preview(0)
    expect(dialog.querySelector('textarea').value).toBe('手工审核后的摘要。')

    dialog.querySelector('.el-select__wrapper').click()
    await flushPromises()
    ;[...document.body.querySelectorAll('.el-select-dropdown__item')]
      .find((item) => item.textContent.trim() === '已有页面').click()
    await flushPromises()
    expect(dialog.querySelector('textarea').value).toBe('手工审核后的摘要。')
    dialog.querySelector('input[type=checkbox]').click()
    await flushPromises()
    await setText(dialog.querySelectorAll('textarea')[1], '缓存参数取决于部署配置。')
    expect(dialogButtonIn(dialog, '创建待审版本').disabled).toBe(true)
    expect(dialog.querySelector('textarea').value).toBe('手工审核后的摘要。')
    dialog.querySelectorAll('input[type=checkbox]')[1].click()
    await flushPromises()
    expect(dialogButtonIn(dialog, '创建待审版本').disabled).toBe(false)
    dialog.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()
    expect(wikiApi.revision).toHaveBeenCalledWith({
      requestId: job.requestId, title: 'AI 编译标题', pageId: 2,
      summary: '手工审核后的摘要。', markdown: '缓存参数取决于部署配置。',
    })
  })

  it('读取失败不声称没有发布页，刷新恢复后显示真实发布状态', async () => {
    knowledgeApi.status.mockRejectedValueOnce(new Error('知识或索引状态已变化，请重新读取后重试'))
    wikiApi.pages.mockResolvedValue({ data: [{ id: 2, title: '已有发布知识', currentVersion: 1, publicEligible: true, withdrawn: false }] })
    await open('pages')
    expect(wrapper.text()).toContain('知识页面暂未加载，请刷新重试')
    expect(wrapper.text()).not.toContain('暂无 Wiki 页面')
    expect(wrapper.find('.el-pagination').exists()).toBe(false)
    expect(wikiApi.pages).not.toHaveBeenCalled()
    await button('刷新').trigger('click'); await flushPromises()
    expect(wrapper.text()).toContain('已有发布知识')
    expect(wrapper.text()).toContain('已发布')
    expect(wrapper.find('.el-pagination').exists()).toBe(true)
  })
  it('服务端未授予来源管理能力时禁止授权和撤权操作', async () => {
    knowledgeApi.status.mockResolvedValue({ data: { capabilities: { wikiRead: true } } })
    await open('sources')
    expect(button('检查并授权').attributes('disabled')).toBeDefined()
    expect(button('撤销授权').attributes('disabled')).toBeDefined()
    expect(wikiApi.authorize).not.toHaveBeenCalled()
  })
  it('显示空任务、空页面状态，并不自动授权任何来源', async () => {
    await open('sources')
    expect(wrapper.text()).toContain('Redis 缓存说明')
    expect(wrapper.find('.el-tabs').exists()).toBe(false)
    expect(wikiApi.jobs).not.toHaveBeenCalled()
    await open('jobs')
    expect(wrapper.text()).toContain('暂无整理记录')
    await open('pages')
    expect(wrapper.text()).toContain('暂无 Wiki 页面')
    expect(wikiApi.authorize).not.toHaveBeenCalled()
  })
  it('Wiki 页面取消独立新增知识入口，仅保留既有页面的编辑与审核发布', async () => {
    wikiApi.pages.mockResolvedValue({ data: [{ id: 9, title: '已有知识', currentVersion: 1, publicEligible: true, withdrawn: false }] })
    await open('pages')
    expect(wrapper.text()).toContain('Wiki页面')
    expect(wrapper.text()).not.toContain('新增知识')
    expect(button('新增知识')).toBeUndefined()
    // 既有页面仍可阅读、编辑、审核发布与撤回
    expect(button('阅读正文')).toBeTruthy()
    expect(button('审核与历史版本')).toBeTruthy()
    expect(button('停止使用知识')).toBeTruthy()
    expect(wikiApi.createManualPage).not.toHaveBeenCalled()
  })
  it('已保留发布指针但来源失效时显示重新编译核查', async () => {
    wikiApi.pages.mockResolvedValue({ data: [{ id: 2, title: '失效知识', currentVersion: 1, withdrawn: false, publicEligible: false }] })
    await open('pages')
    expect(wrapper.text()).toContain('待更新')
  })
  it('检查来源后必须主动勾选，授权绑定精确 fingerprint', async () => {
    await open('sources')
    await button('检查并授权').trigger('click'); await flushPromises()
    const authorizeButton = dialogButton('确认授权')
    expect(authorizeButton.disabled).toBe(true)
    const checkbox = document.body.querySelector('.el-dialog input[type="checkbox"]')
    checkbox.click(); await flushPromises()
    authorizeButton.click(); await flushPromises()
    expect(wikiApi.authorize).toHaveBeenCalledWith({ type: 'ARTICLE', id: '7', fingerprint: 'a'.repeat(64) })
    expect(wikiApi.compile).not.toHaveBeenCalled()
  })
  it('DRAFT_READY 等终态任务的取消按钮禁用', async () => {
    wikiApi.jobs.mockResolvedValue({ data: { items: [job], total: 1 } })
    await open()
    expect(button('取消').attributes('disabled')).toBeDefined()
    expect(button('预览草稿').attributes('disabled')).toBeUndefined()
    expect(wrapper.text()).not.toContain('调用 2 / 32')
    expect(wrapper.text()).not.toContain(job.requestId)
    expect(wikiApi.cancel).not.toHaveBeenCalled()
  })
  it('排队任务说明预览不可用，可以取消并显示后端更新后的状态', async () => {
    wikiApi.jobs.mockResolvedValue({ data: { items: [{ ...job, state: 'QUEUED' }], total: 1 } })
    wikiApi.cancel.mockResolvedValue({ data: null })
    await open()
    expect(wrapper.text()).toContain('等待整理')
    expect(wrapper.text()).toContain('等待整理')
    expect(button('预览草稿').attributes('disabled')).toBeDefined()
    expect(button('取消').attributes('disabled')).toBeUndefined()
    wikiApi.jobs.mockResolvedValue({ data: { items: [{ ...job, state: 'CANCELLED' }], total: 1 } })
    await button('取消').trigger('click'); await flushPromises()
    expect(wikiApi.cancel).toHaveBeenCalledExactlyOnceWith(job.requestId)
    expect(wrapper.text()).toContain('已取消')
    expect(button('取消').attributes('disabled')).toBeDefined()
  })
  it('主题不匹配时只展示中文处理建议', async () => {
    wikiApi.jobs.mockResolvedValue({ data: { items: [{ ...job, state: 'FAILED', firstStop: 'WIKI_TOPIC_SET_INVALID' }], total: 1 } })
    await open()
    expect(wrapper.text()).toContain('所选来源未生成指定主题，请调整主题或重新选择来源。')
    expect(wrapper.text()).not.toContain('WIKI_TOPIC_SET_INVALID')
    expect(button('预览草稿').attributes('disabled')).toBeDefined()
    expect(button('取消').attributes('disabled')).toBeDefined()
  })
  it('草稿以可读引用展示，不显示原始审计正文', async () => {
    const markdown = '# Wiki 编译草稿\n\n状态：DRAFT · SEMANTIC_NOT_VERIFIED\n\n任务：task-secret-details\n\n## 缓存\n\n### 关键事实与证据\n\n- TTL: 60 秒 [SEMANTIC_NOT_VERIFIED] [f1]\n  - snapshot=7 source=ARTICLE:7 selector=utf16:0-5 quote=“TTL为60秒”\n\n任务：正文中的合法内容'
    wikiApi.jobs.mockResolvedValue({ data: { items: [job], total: 1 } })
    wikiApi.draft.mockResolvedValue({ data: { requestId: job.requestId, markdown, sources: [{ ...source, snapshotId: 7 }], topics: ['缓存'], conflicts: [] } })
    await open(); await button('预览草稿').trigger('click'); await flushPromises()
    const dialog = [...document.body.querySelectorAll('.el-dialog')].find(item => item.textContent.includes('草稿预览与人工核查'))
    expect(dialog.textContent).toContain('引用 1 处')
    const preview = dialog.querySelector('.draft-preview')
    expect(preview.textContent).toContain('引用（Redis 缓存说明）：“TTL为60秒”')
    expect(preview.textContent).toContain('任务：正文中的合法内容')
    expect(preview.textContent).not.toContain('snapshot=7')
    expect(dialog.querySelector('details')).toBeNull()
    expect(dialog.textContent).not.toContain('task-secret-details')
  })
  it('预览请求失败时只显示可读提示', async () => {
    wikiApi.jobs.mockResolvedValue({ data: { items: [job], total: 1 } })
    wikiApi.draft.mockRejectedValue({ response: { data: { msg: 'WIKI_DRAFT_UNAVAILABLE' } } })
    await open(); await button('预览草稿').trigger('click'); await flushPromises()
    const alert = wrapper.get('[role="alert"]')
    expect(alert.text()).toContain('操作未完成')
    expect(alert.text()).not.toContain('WIKI_DRAFT_UNAVAILABLE')
    expect(alert.find('details').exists()).toBe(false)
  })
  it('草稿展示来源、冲突和语义核查边界，拒绝执行不可信 HTML', async () => {
    wikiApi.jobs.mockResolvedValue({ data: { items: [job], total: 1 } })
    wikiApi.draft.mockResolvedValue({ data: { requestId: job.requestId, markdown: '# 缓存\n\n<script>window.pwned=true</script>\n\n![x](https://evil.example/x)', bodyHash: 'b'.repeat(64), manifestHash: 'c'.repeat(64), compilerVersion: 'synthetic-v1', sources: [{ ...source, generation: 1 }], topics: ['缓存'], conflicts: ['TTL: 60 / 120'] } })
    await open(); await button('预览草稿').trigger('click'); await flushPromises()
    expect(document.body.textContent).not.toContain('SEMANTIC_NOT_VERIFIED')
    expect(document.body.querySelector('.el-dialog .el-alert__title').textContent).toContain('草稿需人工核查')
    expect(document.body.querySelector('.el-dialog .el-alert__title').textContent).not.toContain('SEMANTIC_NOT_VERIFIED')
    expect(document.body.textContent).toContain('TTL: 60 / 120')
    expect(document.body.textContent).toContain('Redis 缓存说明')
    expect(document.body.querySelector('.draft-preview script,.draft-preview img')).toBeNull()
    expect(wikiApi.revision).not.toHaveBeenCalled()
  })
  it('后端拒绝或未配置时显示错误并结束加载', async () => {
    wikiApi.sources.mockRejectedValue({ response: { data: { msg: 'WIKI_NOT_CONFIGURED' } } })
    await open('sources')
    expect(wrapper.get('[role="alert"]').text()).toContain('操作未完成')
    expect(wrapper.text()).not.toContain('WIKI_NOT_CONFIGURED')
    expect(wrapper.find('.is-loading').exists()).toBe(false)
  })
  it('审核通过前必须重新检查此版本的来源和冲突', async () => {
    wikiApi.pages.mockResolvedValue({ data: [{ id: 2, title: '缓存知识', currentVersion: null, withdrawn: false }] })
    wikiApi.versions.mockResolvedValue({ data: [{ id: 21, pageId: 2, version: 1, requestId: job.requestId, title: '缓存知识', summary: '缓存配置', state: 'IN_REVIEW', markdown: '# 缓存', bodyHash: 'd'.repeat(64), manifestHash: 'e'.repeat(64), current: false }] })
    wikiApi.draft.mockResolvedValue({ data: { requestId: job.requestId, markdown: '# 来源证据', bodyHash: 'f'.repeat(64), manifestHash: 'e'.repeat(64), sources: [source], topics: ['缓存'], conflicts: [] } })
    wikiApi.approve.mockResolvedValue({ data: {} })
    await open('pages'); await button('审核与历史版本').trigger('click'); await flushPromises()
    const approveButton = dialogButton('审核通过')
    expect(approveButton.disabled).toBe(true)
    dialogButton('核查来源与内容').click(); await flushPromises()
    const reviewDialog = [...document.body.querySelectorAll('.el-dialog')].find((item) => item.textContent.includes('人工审核与版本历史'))
    const checkboxes = reviewDialog.querySelectorAll('input[type="checkbox"]')
    expect(reviewDialog.textContent).toContain('已检查并处理冲突、欠证和待人工核查内容')
    checkboxes[0].click(); checkboxes[1].click(); await flushPromises()
    expect(approveButton.disabled).toBe(false)
    approveButton.click(); await flushPromises()
    expect(wikiApi.approve).toHaveBeenCalledWith(21, { bodyHash: 'd'.repeat(64), confirmEvidence: true, confirmConflicts: true })
  })
  it('正式发布携带当前指针版本，过时审批不能通过 UI 自动改写重试', async () => {
    wikiApi.pages.mockResolvedValue({ data: [{ id: 2, title: '缓存知识', currentVersion: 3, withdrawn: false }] })
    wikiApi.versions.mockResolvedValue({ data: [{ id: 24, pageId: 2, version: 4, requestId: job.requestId, title: '缓存知识', state: 'APPROVED', markdown: '# 缓存', bodyHash: 'd'.repeat(64), manifestHash: 'e'.repeat(64), current: false }] })
    wikiApi.publish.mockRejectedValue({ response: { data: { msg: 'WIKI_CURRENT_VERSION_CONFLICT' } } })
    await open('pages'); await button('审核与历史版本').trigger('click'); await flushPromises()
    dialogButton('正式发布').click(); await flushPromises()
    expect(wikiApi.publish).toHaveBeenCalledExactlyOnceWith(24, { bodyHash: 'd'.repeat(64), expectedCurrentVersion: 3 })
    expect(wrapper.get('[role="alert"]').text()).toContain('操作未完成')
    expect(wrapper.text()).not.toContain('WIKI_CURRENT_VERSION_CONFLICT')
  })
  it('撤回后保留的当前历史版本仍允许受控恢复', async () => {
    wikiApi.pages.mockResolvedValue({ data: [{ id: 2, title: '缓存知识', currentVersion: 1, withdrawn: true }] })
    wikiApi.versions.mockResolvedValue({ data: [{ id: 21, pageId: 2, version: 1, requestId: job.requestId, title: '缓存知识', state: 'PUBLISHED', markdown: '# 缓存', bodyHash: 'd'.repeat(64), manifestHash: 'e'.repeat(64), current: true }] })
    await open('pages'); await button('审核与历史版本').trigger('click'); await flushPromises()
    expect(dialogButton('恢复此历史版本').disabled).toBe(false)
  })
  it('提交审核刷新完成前不能打开证据预览', async () => {
    const version = { id: 21, pageId: 2, version: 1, requestId: job.requestId, title: '缓存知识', state: 'DRAFT', markdown: '# 缓存', bodyHash: 'd'.repeat(64), manifestHash: 'e'.repeat(64), current: false }
    wikiApi.pages.mockResolvedValue({ data: [{ id: 2, title: '缓存知识', currentVersion: null, withdrawn: true }] })
    wikiApi.versions.mockResolvedValue({ data: [version] })
    let finish
    wikiApi.submit.mockImplementation(() => new Promise((resolve) => { finish = resolve }))
    await open('pages'); await button('审核与历史版本').trigger('click'); await flushPromises()
    dialogButton('提交审核').click(); await flushPromises()
    expect(dialogButton('核查来源与内容').disabled).toBe(true)
    expect(wikiApi.draft).not.toHaveBeenCalled()
    wikiApi.versions.mockResolvedValue({ data: [{ ...version, state: 'IN_REVIEW' }] })
    finish({}); await flushPromises()
    expect(dialogButton('核查来源与内容').disabled).toBe(false)
  })

  it('管理员能阅读完整正文、引用来源与发布状态', async () => {
    wikiApi.pages.mockResolvedValue({ data: [{ id: 2, title: '缓存知识', currentVersion: 3, withdrawn: false, publicEligible: true, statusReason: 'PUBLISHED', summary: '缓存配置说明', updatedAt: '2026-11-02 10:00:00' }] })
    wikiApi.pageDetail.mockResolvedValue({ data: { id: 2, title: '缓存知识', version: 3, summary: '缓存配置说明', markdown: '# 缓存\n\nTTL 为 60 秒，修改后需重新加载。', publishedAt: '2026-11-02 10:00:00', topics: ['缓存'], citations: [{ title: 'Redis 缓存说明', url: '/user/7/article/9', version: 'v1' }], publicEligible: true, statusReason: 'PUBLISHED', statusDetail: '当前版本已发布，小辰可以使用。', versions: [] } })
    await open('pages')
    await button('阅读正文').trigger('click'); await flushPromises()
    const dialog = [...document.body.querySelectorAll('.el-dialog')].find((item) => item.textContent.includes('知识正文'))
    expect(dialog.textContent).toContain('TTL 为 60 秒')
    expect(dialog.textContent).toContain('Redis 缓存说明')
    expect(dialog.textContent).toContain('当前版本已发布，小辰可以使用。')
    expect(dialog.textContent).toContain('编辑正文并新建版本')
  })

  it('待更新页面显示真实原因而不是已发布', async () => {
    wikiApi.pages.mockResolvedValue({ data: [{ id: 2, title: 'AI 知识', currentVersion: 1, withdrawn: false, publicEligible: false, statusReason: 'SOURCE_CHANGED', updatedAt: '2026-11-02 10:00:00' }] })
    await open('pages')
    expect(wrapper.text()).toContain('待更新')
    expect(wrapper.text()).toContain('引用来源已变化，需要重新核对来源后更新')
  })

  it('从正文进入编辑并创建待审版本，不直接替换已发布正文', async () => {
    wikiApi.pages.mockResolvedValue({ data: [{ id: 2, title: '缓存知识', currentVersion: 3, withdrawn: false, publicEligible: true, statusReason: 'PUBLISHED', summary: '缓存配置说明' }] })
    wikiApi.pageDetail.mockResolvedValue({ data: { id: 2, title: '缓存知识', version: 3, summary: '缓存配置说明', markdown: '# 缓存\n\nTTL 为 60 秒。', publishedAt: '2026-11-02 10:00:00', topics: ['缓存'], citations: [], publicEligible: true, statusReason: 'PUBLISHED', statusDetail: '当前版本已发布，小辰可以使用。', versions: [] } })
    wikiApi.editPage.mockResolvedValue({ data: { id: 30, pageId: 2, version: 4, state: 'DRAFT' } })
    wikiApi.versions.mockResolvedValue({ data: [{ id: 30, pageId: 2, version: 4, state: 'DRAFT', title: '缓存知识', summary: '缓存配置说明', markdown: '# 缓存\n\nTTL 改为 120 秒。', bodyHash: 'a'.repeat(64), manifestHash: 'b'.repeat(64), requestId: job.requestId, current: false }] })
    await open('pages')
    await button('阅读正文').trigger('click'); await flushPromises()
    const detailDialog = [...document.body.querySelectorAll('.el-dialog')].find((item) => item.textContent.includes('知识正文'))
    dialogButtonIn(detailDialog, '编辑正文并新建版本').click(); await flushPromises()
    const editorDialog = [...document.body.querySelectorAll('.el-dialog')].find((item) => item.textContent.includes('编辑正文并新建版本') && item.textContent.includes('创建待审版本'))
    const textareas = editorDialog.querySelectorAll('textarea')
    expect(textareas[0].value).toContain('TTL 为 60 秒')
    textareas[0].value = '# 缓存\n\nTTL 改为 120 秒。'; textareas[0].dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()
    dialogButtonIn(editorDialog, '创建待审版本').click(); await flushPromises()
    expect(wikiApi.editPage).toHaveBeenCalledWith(2, expect.objectContaining({ title: '缓存知识', summary: '缓存配置说明', markdown: '# 缓存\n\nTTL 改为 120 秒。' }))
    expect(wikiApi.publish).not.toHaveBeenCalled()
  })
})
