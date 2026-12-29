import type { RouteRecordRaw } from 'vue-router'
import App from '@/pages/app.vue'
import { preferenceCategories } from '@/prefComponents/categories'

// Only settings windows need the preferences views. Vue Router resolves the
// initial category before it reports that the route is ready.
const Preference = () => import('@/pages/preference.vue')
const CategoryPage = () => import('@/prefComponents/categoryPage.vue')
const Markdown = () => import('@/prefComponents/markdown/index.vue')
const Keybindings = () => import('@/prefComponents/keybindings/index.vue')

const parseSettingsPage = (type: string | null | undefined): string => {
  const category = type?.split('/')[1]
  return `/preference/${preferenceCategories.find(item => item.id === category)?.id ?? 'general'}`
}

const routes = (type: string | null | undefined): RouteRecordRaw[] => [
  {
    path: '/',
    redirect: type === 'editor' ? '/editor' : parseSettingsPage(type)
  },
  { path: '/editor', component: App },
  {
    path: '/preference',
    component: Preference,
    children: [
      { path: '', redirect: '/preference/general' },
      ...preferenceCategories.map(category => ({
        path: category.id,
        name: category.id,
        component: category.id === 'markdown' ? Markdown : category.id === 'keybindings' ? Keybindings : CategoryPage,
        props: { category: category.id }
      }))
    ]
  }
]

export default routes
