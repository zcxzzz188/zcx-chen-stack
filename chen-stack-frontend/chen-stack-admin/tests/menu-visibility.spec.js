import { describe, it, expect, vi } from 'vite-plus/test'
import { createPinia, setActivePinia } from 'pinia'
import { filterVisibleMenus, formatMenu } from '@/utils/Menu'
import { useUserStore } from '@/stores/userStore'
import { getMenuList } from '@/api/menu'

vi.mock('@/api/menu', () => ({ getMenuList: vi.fn() }))

const logMenus = [
  { id: 22, parentId: 2, path: '/system/loginLog', component: '/system/loginLog', name: '登录日志', sort: 5 },
  { id: 23, parentId: 2, path: '/system/visitorLog', component: '/system/visitorLog', name: '访客日志', sort: 6 },
  { id: 24, parentId: 2, path: '/system/operationLog', component: '/system/operationLog', name: '操作日志', sort: 7 },
]
const menuData = () => [
  { id: 2, parentId: 0, path: '/system', name: '系统管理', sort: 1 },
  { id: 3, parentId: 2, path: '/system/menu', component: '/system/menu', name: '菜单管理', sort: 0 },
  { id: 4, parentId: 2, path: '/system/user', component: '/system/user', name: '用户管理', sort: 1 },
  ...logMenus.map((menu) => ({ ...menu })),
  { id: 10, parentId: 0, path: '/article', name: '文章管理', sort: 2 },
]

describe('日志菜单仅在展示层隐藏', () => {
  it('导航和菜单管理树均只过滤三个指定路径，不修改原始数据', () => {
    const tree = formatMenu(menuData())
    const original = structuredClone(tree)
    const visible = filterVisibleMenus(tree)
    expect(visible.map((menu) => menu.path)).toEqual(['/system', '/article'])
    expect(visible[0].children.map((menu) => menu.path)).toEqual(['/system/menu', '/system/user'])
    expect(tree).toEqual(original)
    expect(tree[0].children.filter((menu) => logMenus.some((log) => log.path === menu.path))).toHaveLength(3)
  })

  it('搜索结果也隐藏，其他相近路径和菜单不受影响', () => {
    expect(filterVisibleMenus(formatMenu([
      { id: 2, parentId: 0, path: '/system', sort: 0 }, ...logMenus,
    ]))[0].children).toEqual([])
    const otherMenus = [{ path: '/system/loginLogArchive' }, { path: '/other/log' }]
    expect(filterVisibleMenus(otherMenus)).toEqual(otherMenus)
    expect(filterVisibleMenus([])).toEqual([])
  })

  it('实际菜单 Store 仍保留三个日志路由及其页面组件', async () => {
    setActivePinia(createPinia())
    vi.mocked(getMenuList).mockResolvedValue({ data: menuData() })
    const store = useUserStore()
    const routes = await store.loadMenusAndRoutes(true)
    const systemRoute = routes.find((route) => route.path === '/system')
    for (const menu of logMenus) {
      const route = systemRoute.children.find((route) => route.path === menu.path)
      expect(route).toBeDefined()
      expect(route.component).toBeTypeOf('function')
      expect(filterVisibleMenus(store.menus)[0].children.some((item) => item.path === menu.path)).toBe(false)
    }
  })
})
