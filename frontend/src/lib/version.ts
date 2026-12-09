// 网页现在是哪个版本：打包时由 vite.config.ts 写进来（提交号和打包时间），「设置 → 关于」里显示
declare const __APP_COMMIT__: string
declare const __APP_BUILT_AT__: string

export const appVersion = {
  /** 提交号前 7 位；本机问不到 git 时是 dev */
  commit: typeof __APP_COMMIT__ === 'string' ? __APP_COMMIT__ : 'dev',
  /** 打包时间（ISO）；开发时是启动 Vite 的时间 */
  builtAt: typeof __APP_BUILT_AT__ === 'string' ? __APP_BUILT_AT__ : '',
}
