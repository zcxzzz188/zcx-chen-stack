import { beforeEach, afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { mount, flushPromises } from '@vue/test-utils'
import ElementPlus, { ElMessage, ElMessageBox } from 'element-plus'
import MenuManagement from '@/views/system/menu/index.vue'
import { getMenuPage, updateMenu } from '@/api/menu'
import { refreshDynamicRoutes } from '@/router'

vi.mock('@/api/menu', () => ({ getAllMenuList: vi.fn(), getMenuPage: vi.fn(), addMenu: vi.fn(), updateMenu: vi.fn(), deleteMenu: vi.fn(), queryMenuPage: vi.fn() }))
vi.mock('@/api/role-menu', () => ({ addRoleMenu: vi.fn(), getRolesByMenu: vi.fn() }))
vi.mock('@/api/role', () => ({ getRoleList: vi.fn() }))
vi.mock('@/router', () => ({ refreshDynamicRoutes: vi.fn() }))

let wrapper
let menus
beforeEach(() => {
  menus = [
    { id: 9300, parentId: 0, name: 'AI知识管理', path: '/ai', sort: 0, status: 0 },
    { id: 9305, parentId: 9300, name: '检索验证', path: '/ai/search', sort: 0, status: 0 },
    { id: 9306, parentId: 9300, name: 'AI配置', path: '/ai/config', sort: 1, status: 0 },
  ]
  vi.mocked(getMenuPage).mockImplementation(async () => ({ data: { data: structuredClone(menus), total: 1 } }))
  vi.mocked(updateMenu).mockImplementation(async ({ id, status }) => {
    menus.find((menu) => menu.id === id).status = status
    return { code: 200 }
  })
  vi.mocked(refreshDynamicRoutes).mockResolvedValue()
  vi.spyOn(ElMessageBox, 'confirm').mockResolvedValue('confirm')
  for (const type of ['success', 'error', 'warning', 'info']) vi.spyOn(ElMessage, type).mockImplementation(() => {})
})
afterEach(() => {
  wrapper?.unmount()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

async function openPage() {
  wrapper = mount(MenuManagement, {
    global: {
      plugins: [ElementPlus],
      stubs: {
        ManagementCard: { template: '<main><slot name="table-view" /></main>' },
        KeywordSearch: true, SearchButtons: true, CommonSelect: true, ElDialog: true,
      },
    },
  })
  await flushPromises()
}
function statusSwitch(path) {
  const row = wrapper.findAll('tr').find((row) => row.text().includes(path))
  expect(row).toBeDefined()
  return row.get('[role="switch"]')
}

describe('菜单状态开关与接口结果同步', () => {
  it('两行反复开关后立即显示接口状态，重新加载后保持一致', async () => {
    await openPage()
    for (const path of ['/ai/search', '/ai/config']) {
      for (const expected of [1, 0, 1, 0]) {
        await statusSwitch(path).trigger('click')
        await flushPromises()
        expect(statusSwitch(path).attributes('aria-checked')).toBe(String(expected === 0))
        expect(menus.find((menu) => menu.path === path).status).toBe(expected)
      }
    }
    wrapper.unmount()
    await openPage()
    expect(statusSwitch('/ai/search').attributes('aria-checked')).toBe('true')
    expect(statusSwitch('/ai/config').attributes('aria-checked')).toBe('true')
  })

  it('接口成功后立即更新，不等待路由刷新完成；刷新后不再次翻转', async () => {
    let finishRefresh
    vi.mocked(refreshDynamicRoutes).mockImplementationOnce(() => new Promise((resolve) => { finishRefresh = resolve }))
    await openPage()
    await statusSwitch('/ai/search').trigger('click')
    await flushPromises()
    expect(statusSwitch('/ai/search').attributes('aria-checked')).toBe('false')
    finishRefresh()
    await flushPromises()
    expect(statusSwitch('/ai/search').attributes('aria-checked')).toBe('false')
  })

  it('接口失败保持原状态并提示错误，不刷新路由', async () => {
    vi.mocked(updateMenu).mockRejectedValueOnce(new Error('synthetic update failure'))
    await openPage()
    await statusSwitch('/ai/search').trigger('click')
    await flushPromises()
    expect(statusSwitch('/ai/search').attributes('aria-checked')).toBe('true')
    expect(menus.find((menu) => menu.id === 9305).status).toBe(0)
    expect(ElMessage.error).toHaveBeenCalledWith('停用失败')
    expect(refreshDynamicRoutes).not.toHaveBeenCalled()
  })

  it('取消确认不调用更新接口', async () => {
    vi.mocked(ElMessageBox.confirm).mockRejectedValueOnce('cancel')
    await openPage()
    await statusSwitch('/ai/search').trigger('click')
    await flushPromises()
    expect(statusSwitch('/ai/search').attributes('aria-checked')).toBe('true')
    expect(updateMenu).not.toHaveBeenCalled()
  })
})
