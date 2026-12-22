// 网页现在是哪个版本：打包时由 vite.config.ts 写进 index.html 的 <meta name="app-version">，「设置 → 关于」里显示。
// 不写进代码里：写进去的话每次部署主文件都变，代码没改用户也要把几个大文件重新下载一遍
const content = typeof document === 'undefined' ? '' : (document.querySelector('meta[name="app-version"]')?.getAttribute('content') ?? '')
const [commit, builtAt] = content.split(' ')

export const appVersion = {
  /** 提交号前 7 位；本机问不到 git 时是 dev */
  commit: commit || 'dev',
  /** 打包时间（ISO）；开发时是启动 Vite 的时间 */
  builtAt: builtAt ?? '',
}
