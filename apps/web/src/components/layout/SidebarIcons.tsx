export type SidebarIconKind =
  | 'logo'
  | 'dashboard'
  | 'play'
  | 'analysis'
  | 'import'
  | 'games'
  | 'puzzles'
  | 'explore'
  | 'guide'
  | 'settings';

export function SidebarIcon({ kind }: { kind: SidebarIconKind }) {
  switch (kind) {
    case 'logo':
      return (
        <svg viewBox="0 0 36 36" className="h-9 w-9 shrink-0 drop-shadow-md">
          <defs>
            <linearGradient id="cl-logo-bg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#95cc5e" />
              <stop offset="100%" stopColor="#5d8a32" />
            </linearGradient>
          </defs>
          <rect x="2" y="2" width="32" height="32" rx="8" fill="url(#cl-logo-bg)" />
          <rect
            x="2.5"
            y="2.5"
            width="31"
            height="31"
            rx="7.5"
            fill="none"
            stroke="#b8e38a"
            strokeOpacity="0.45"
          />
          <path
            d="M23.5 27H12c0-4.5 3.5-5.5 4.8-7.5-1.3.4-3 .2-3.8-.7-.6-.7-.3-1.8.4-2.8l2.5-3.4c.5-.7.5-1.6.2-2.4l1.9.9c.7-.8 1.8-1.1 2.7-.8.5 1 .4 2.1-.2 2.9 3.2 1.2 4.8 4.8 4.5 10.8H23.5z"
            fill="#ffffff"
          />
          <rect x="11" y="27" width="14" height="2.4" rx="1.2" fill="#e6f2d8" />
        </svg>
      );

    case 'dashboard':
      return (
        <svg viewBox="0 0 32 32" className="h-7 w-7 shrink-0 drop-shadow">
          <defs>
            <linearGradient id="cl-dash-pawn" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="100%" stopColor="#d4d4d4" />
            </linearGradient>
          </defs>
          <rect x="3" y="4" width="26" height="24" rx="5" fill="#769656" />
          <rect x="3" y="4" width="13" height="12" rx="5" fill="#eeeed2" />
          <rect x="16" y="16" width="13" height="12" rx="5" fill="#eeeed2" />
          <rect x="11" y="4" width="5" height="12" fill="#eeeed2" />
          <rect x="3" y="11" width="13" height="5" fill="#eeeed2" />
          <rect x="16" y="16" width="5" height="12" fill="#eeeed2" />
          <rect x="16" y="16" width="13" height="5" fill="#eeeed2" />
          <path
            d="M16 8.5a3.2 3.2 0 0 0-3.2 3.2c0 1.1.5 2 1.3 2.6-2.1 1-3.6 3.2-3.8 6.2h11.4c-.2-3-1.7-5.2-3.8-6.2.8-.6 1.3-1.5 1.3-2.6A3.2 3.2 0 0 0 16 8.5z"
            fill="url(#cl-dash-pawn)"
            stroke="#1f2916"
            strokeWidth="1.4"
          />
          <rect x="9.5" y="21" width="13" height="2.6" rx="1.3" fill="#ffffff" stroke="#1f2916" strokeWidth="1.2" />
        </svg>
      );

    case 'analysis':
      return (
        <svg viewBox="0 0 32 32" className="h-7 w-7 shrink-0 drop-shadow">
          <defs>
            <linearGradient id="cl-lens" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#7dd3fc" />
              <stop offset="100%" stopColor="#0284c7" />
            </linearGradient>
          </defs>
          <path
            d="M19.5 19.5l7.5 7.5"
            stroke="#94a3b8"
            strokeWidth="4.2"
            strokeLinecap="round"
          />
          <path
            d="M21 21l6 6"
            stroke="#475569"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <circle cx="13.5" cy="13.5" r="9.5" fill="#1e293b" stroke="#cbd5e1" strokeWidth="2.2" />
          <circle cx="13.5" cy="13.5" r="7.2" fill="url(#cl-lens)" />
          <path
            d="M9.5 10.5a5.5 5.5 0 0 1 6.5-1.2"
            stroke="#ffffff"
            strokeWidth="1.8"
            strokeLinecap="round"
            fill="none"
            opacity="0.75"
          />
        </svg>
      );

    case 'import':
      return (
        <svg viewBox="0 0 32 32" className="h-7 w-7 shrink-0 drop-shadow">
          <defs>
            <linearGradient id="cl-imp" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#34d399" />
              <stop offset="100%" stopColor="#059669" />
            </linearGradient>
          </defs>
          <rect x="4" y="18" width="24" height="9" rx="3" fill="#1f2937" stroke="#34d399" strokeWidth="1.5" />
          <path
            d="M16 4v13m0 0l-5-5m5 5l5-5"
            stroke="url(#cl-imp)"
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
          <circle cx="23" cy="22.5" r="1.5" fill="#34d399" />
        </svg>
      );

    case 'games':
      return (
        <svg viewBox="0 0 32 32" className="h-7 w-7 shrink-0 drop-shadow">
          <defs>
            <linearGradient id="cl-games" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fde047" />
              <stop offset="100%" stopColor="#d97706" />
            </linearGradient>
          </defs>
          <rect x="4" y="5" width="24" height="22" rx="4" fill="#292524" stroke="#f59e0b" strokeWidth="1.4" />
          <rect x="4" y="5" width="24" height="6" rx="3" fill="url(#cl-games)" />
          <rect x="8" y="14.5" width="16" height="2.2" rx="1.1" fill="#e5e7eb" />
          <rect x="8" y="19" width="11" height="2.2" rx="1.1" fill="#9ca3af" />
          <circle cx="22.5" cy="20" r="2.2" fill="#81b64c" />
        </svg>
      );

    case 'puzzles':
      return (
        <svg viewBox="0 0 32 32" className="h-7 w-7 shrink-0 drop-shadow">
          <defs>
            <linearGradient id="cl-puz" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#fb923c" />
              <stop offset="100%" stopColor="#c2410c" />
            </linearGradient>
          </defs>
          <path
            d="M19 5a3 3 0 0 1 3 3v2h2.2a2.5 2.5 0 0 1 0 5H22v6a2 2 0 0 1-2 2h-4.5v-2a2.5 2.5 0 0 0-5 0v2H6a2 2 0 0 1-2-2v-4.5h2a2.5 2.5 0 0 0 0-5H4V8a2 2 0 0 1 2-2h4.5v2a2.5 2.5 0 0 0 5 0V6H19z"
            fill="url(#cl-puz)"
            stroke="#fed7aa"
            strokeWidth="1"
            strokeOpacity="0.5"
          />
        </svg>
      );

    case 'explore':
      return (
        <svg viewBox="0 0 32 32" className="h-7 w-7 shrink-0 drop-shadow">
          <defs>
            <linearGradient id="cl-exp" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#60a5fa" />
              <stop offset="100%" stopColor="#1d4ed8" />
            </linearGradient>
          </defs>
          <circle cx="16" cy="16" r="12" fill="url(#cl-exp)" stroke="#bfdbfe" strokeWidth="1.5" />
          <circle cx="16" cy="16" r="9" fill="#0f172a" fillOpacity="0.35" />
          <polygon points="21.5,10.5 18,18 14,14" fill="#ef4444" />
          <polygon points="10.5,21.5 14,14 18,18" fill="#ffffff" />
          <circle cx="16" cy="16" r="1.6" fill="#fde047" />
        </svg>
      );

    case 'play':
      return (
        <svg viewBox="0 0 32 32" className="h-7 w-7 shrink-0 drop-shadow">
          <defs>
            <linearGradient id="cl-play-bot" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#a3e635" />
              <stop offset="100%" stopColor="#4d7c0f" />
            </linearGradient>
          </defs>
          <rect x="6" y="7" width="20" height="17" rx="5" fill="url(#cl-play-bot)" stroke="#ecfccb" strokeWidth="1.3" />
          <line x1="16" y1="3" x2="16" y2="7" stroke="#bef264" strokeWidth="2" strokeLinecap="round" />
          <circle cx="16" cy="3" r="1.8" fill="#fde047" />
          <circle cx="12" cy="14.5" r="2.2" fill="#111827" />
          <circle cx="20" cy="14.5" r="2.2" fill="#111827" />
          <rect x="11" y="19" width="10" height="2.2" rx="1.1" fill="#111827" />
        </svg>
      );

    case 'guide':
      return (
        <svg viewBox="0 0 32 32" className="h-7 w-7 shrink-0 drop-shadow">
          <defs>
            <linearGradient id="cl-guide" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#94a3b8" />
              <stop offset="100%" stopColor="#475569" />
            </linearGradient>
          </defs>
          <path
            d="M6 7.5a3 3 0 0 1 3-3h6.5a2.5 2.5 0 0 1 2.5 2.5v18.5a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2z"
            fill="url(#cl-guide)"
            stroke="#cbd5e1"
            strokeWidth="1.2"
          />
          <path
            d="M26 7.5a3 3 0 0 0-3-3h-6.5a2.5 2.5 0 0 0-2.5 2.5v18.5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"
            fill="#27323f"
            stroke="#94a3b8"
            strokeWidth="1.2"
          />
          <line x1="16" y1="7" x2="16" y2="25" stroke="#e2e8f0" strokeWidth="1.2" strokeOpacity="0.6" />
          <line x1="9" y1="11" x2="13.5" y2="11" stroke="#e2e8f0" strokeWidth="1.6" strokeLinecap="round" />
          <line x1="9" y1="15" x2="13.5" y2="15" stroke="#e2e8f0" strokeWidth="1.6" strokeLinecap="round" strokeOpacity="0.7" />
          <line x1="18.5" y1="11" x2="23" y2="11" stroke="#96bc4b" strokeWidth="1.6" strokeLinecap="round" />
          <line x1="18.5" y1="15" x2="22" y2="15" stroke="#cbd5e1" strokeWidth="1.6" strokeLinecap="round" strokeOpacity="0.7" />
        </svg>
      );

    case 'settings':
      return (
        <svg viewBox="0 0 32 32" className="h-7 w-7 shrink-0 drop-shadow">
          <defs>
            <linearGradient id="cl-gear" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#d1d5db" />
              <stop offset="100%" stopColor="#6b7280" />
            </linearGradient>
          </defs>
          <path
            d="M14 3h4l.8 3.1a9.5 9.5 0 0 1 2.4 1l2.7-1.7 2.8 2.8-1.7 2.7c.4.8.8 1.6 1 2.4L29 14v4l-3.1.8a9.5 9.5 0 0 1-1 2.4l1.7 2.7-2.8 2.8-2.7-1.7c-.8.4-1.6.8-2.4 1L18 29h-4l-.8-3.1a9.5 9.5 0 0 1-2.4-1l-2.7 1.7-2.8-2.8 1.7-2.7a9.5 9.5 0 0 1-1-2.4L3 18v-4l3.1-.8a9.5 9.5 0 0 1 1-2.4L5.4 8.1l2.8-2.8 2.7 1.7c.8-.4 1.6-.8 2.4-1L14 3z"
            fill="url(#cl-gear)"
            stroke="#f3f4f6"
            strokeWidth="0.8"
            strokeOpacity="0.5"
          />
          <circle cx="16" cy="16" r="5" fill="#111111" stroke="#9ca3af" strokeWidth="1.5" />
        </svg>
      );
  }
}
