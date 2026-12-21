import { createRouter, createWebHistory } from 'vue-router'

import Login from '@views/login/index.vue'
import Container from '@views/index.vue'
import Terminal from '@views/terminal/index.vue'
import File from '@views/file/index.vue'
import Setting from '@views/setting/index.vue'
import OpsDashboard from '@views/ops/dashboard.vue'
import OpsActions from '@views/ops/actions.vue'
import OpsTasks from '@views/ops/tasks.vue'
import OpsServersHub from '@views/ops/servers-hub.vue'
import OpsKomari from '@views/ops/komari.vue'
import OpsInit from '@views/ops/init.vue'
import OpsScriptsHub from '@views/ops/scripts-hub.vue'
import OpsAudit from '@views/ops/audit.vue'
import ChangePassword from '@views/ops/change-password.vue'


const routes = [
  { path: '/login', component: Login },
  { path: '/change-password', component: ChangePassword },
  {
    path: '/',
    component: Container,
    children: [
      { path: '/dashboard', component: OpsDashboard },
      { path: '/ops-servers', component: OpsServersHub },
      { path: '/actions', component: OpsActions },
      { path: '/tasks', component: OpsTasks },
      { path: '/init', component: OpsInit },
      { path: '/komari', component: OpsKomari },
      { path: '/templates', component: OpsScriptsHub },
      { path: '/audit', component: OpsAudit },
      { path: '/terminal', component: Terminal },
      { path: '/file', component: File },
      { path: '/setting', component: Setting },
      // 已合并页面的旧地址
      { path: '/credentials', redirect: to => ({ path: '/ops-servers', query: { ...to.query, tab: 'credentials' } }) },
      { path: '/server', redirect: to => ({ path: '/ops-servers', query: { ...to.query, tab: 'config' } }) },
      { path: '/scripts', redirect: to => ({ path: '/templates', query: { ...to.query, tab: 'scripts' } }) },
      { path: '/ops-settings', redirect: { path: '/setting', query: { tabKey: 'ops' } } },
      { path: '', redirect: 'dashboard' },
    ]
  },
  {
    path: '/:pathMatch(.*)*',
    redirect: '/dashboard'
  },
]

const router = createRouter({
  history: createWebHistory(process.env.basePath + '/'),
  routes
})

// 首次登录必须先修改密码
router.beforeEach((to) => {
  if (localStorage.getItem('mustChangePassword') === '1' && !['/change-password', '/login'].includes(to.path)) return '/change-password'
})

export default router
