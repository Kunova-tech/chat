// 界面上的所有文字都放在这里，不要直接写在组件里
export const zh = {
  app: { name: 'Chat' },
  sidebar: { teams: '团队', chats: '聊天', empty: '还没有团队' },
  main: { placeholder: '选择左边的频道或聊天开始' },
  status: { checking: '正在连接服务器…', up: '服务器正常', down: '连不上服务器' },
}

export type Messages = typeof zh
