// 标志：两个错开的对话气泡。实心的是「你」，描边的是「同事」。
export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <linearGradient id="logo-fill" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#A78BFA" />
          <stop offset="1" stopColor="#6650CB" />
        </linearGradient>
      </defs>
      <path
        d="M13 6h12a5 5 0 0 1 5 5v6a5 5 0 0 1-5 5h-1v4l-5-4h-6a5 5 0 0 1-5-5v-6a5 5 0 0 1 5-5Z"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.55"
        strokeWidth="1.8"
      />
      <path d="M7 2h10a5 5 0 0 1 5 5v5a5 5 0 0 1-5 5h-6l-5 4v-4.2A5 5 0 0 1 2 12V7a5 5 0 0 1 5-5Z" fill="url(#logo-fill)" />
    </svg>
  )
}

export function Logo() {
  return (
    <span className="logo">
      <LogoMark />
      <span className="logo-word">Chat</span>
    </span>
  )
}
