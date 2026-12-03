import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { en } from './en'
import { zh } from './zh'

const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('lang') : null

void i18n.use(initReactI18next).init({
  resources: { zh: { translation: zh }, en: { translation: en } },
  lng: saved ?? (navigator.language.startsWith('zh') ? 'zh' : 'en'),
  fallbackLng: 'zh',
  interpolation: { escapeValue: false }, // React 本身已经转义
})

export default i18n
