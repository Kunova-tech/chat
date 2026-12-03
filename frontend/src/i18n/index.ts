import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { en } from './en'
import { zh } from './zh'

export type Lang = 'zh' | 'en'

const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('lang') : null

void i18n.use(initReactI18next).init({
  resources: { zh: { translation: zh }, en: { translation: en } },
  lng: saved ?? (navigator.language.startsWith('zh') ? 'zh' : 'en'),
  fallbackLng: 'zh',
  interpolation: { escapeValue: false }, // React 本身已经转义
  returnObjects: true,
})

i18n.on('languageChanged', (lng) => {
  document.documentElement.lang = lng === 'zh' ? 'zh-CN' : 'en'
})
document.documentElement.lang = i18n.language === 'zh' ? 'zh-CN' : 'en'

/** 界面语言和后端 users.locale 的对应关系 */
export const toLocale = (lang: string) => (lang === 'en' ? 'en' : 'zh-CN')
export const fromLocale = (locale: string): Lang => (locale === 'en' ? 'en' : 'zh')

export function setLanguage(lang: Lang) {
  localStorage.setItem('lang', lang)
  return i18n.changeLanguage(lang)
}

export default i18n
