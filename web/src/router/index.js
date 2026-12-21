import { createRouter, createWebHistory } from 'vue-router'

import Login from '@views/login/index.vue'
import Container from '@views/index.vue'
import Server from '@views/server/index.vue'
import Terminal from '@views/terminal/index.vue'
import Credentials from '@views/credentials/index.vue'
import File from '@views/file/index.vue'
import Scripts from '@views/scripts/index.vue'
import Setting from '@views/setting/index.vue'
import OpsDashboard from '@views/ops/dashboard.vue'
import OpsActions from '@views/ops/actions.vue'
import OpsTasks from '@views/ops/tasks.vue'
import OpsServers from '@views/ops/servers.vue'
import OpsKomari from '@views/ops/komari.vue'
import OpsInit from '@views/ops/init.vue'
import OpsTemplates from '@views/ops/templates.vue'
import OpsAudit from '@views/ops/audit.vue'
import OpsSettings from '@views/ops/settings.vue'
import ChangePassword from '@views/ops/change-password.vue'

// const Login = () => import('@views/login/index.vue')
// const Container = () => import('@views/index.vue')
// const Server = () => import('@views/server/index.vue')
// const Terminal = () => import('@views/terminal/index.vue')
// const Credentials = () => import('@views/credentials/index.vue')
// const Onekey = () => import('@views/onekey/index.vue')
// const Scripts = () => import('@views/scripts/index.vue')
// const Setting = () => import('@views/setting/index.vue')

const routes = [
  { path: '/login', component: Login },
  { path: '/change-password', component: ChangePassword },
  {
    path: '/',
    component: Container,
    children: [
      { path: '/dashboard', component: OpsDashboard },
      { path: '/ops-servers', component: OpsServers },
      { path: '/actions', component: OpsActions },
      { path: '/tasks', component: OpsTasks },
      { path: '/init', component: OpsInit },
      { path: '/komari', component: OpsKomari },
      { path: '/templates', component: OpsTemplates },
      { path: '/audit', component: OpsAudit },
      { path: '/ops-settings', component: OpsSettings },
      { path: '/server', component: Server },
      { path: '/terminal', component: Terminal },
      { path: '/credentials', component: Credentials },
      { path: '/file', component: File },
      { path: '/scripts', component: Scripts },
      { path: '/setting', component: Setting },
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
