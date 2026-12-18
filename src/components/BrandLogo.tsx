export function BrandLogo({ size = 26 }: { readonly size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <defs>
        <linearGradient id="chn-logo-bg" x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1e2233" />
          <stop offset="100%" stopColor="#11131d" />
        </linearGradient>
        <linearGradient id="chn-logo-violet" x1="14" y1="48" x2="40" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#8b5cf6" />
          <stop offset="100%" stopColor="#c084fc" />
        </linearGradient>
        <linearGradient id="chn-logo-cyan" x1="24" y1="42" x2="50" y2="14" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#06b6d4" />
          <stop offset="100%" stopColor="#67e8f9" />
        </linearGradient>
        <linearGradient id="chn-logo-wire" x1="10" y1="22" x2="54" y2="42" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#a855f7" />
          <stop offset="100%" stopColor="#22d3ee" />
        </linearGradient>
      </defs>
      <circle cx="32" cy="32" r="30" fill="url(#chn-logo-bg)" stroke="#3b4261" strokeWidth="2.5" />
      <path
        d="M12 23 C24 23, 40 41, 52 41"
        stroke="url(#chn-logo-wire)"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <circle cx="12" cy="23" r="3.5" fill="#181b28" stroke="#c084fc" strokeWidth="2" />
      <circle cx="52" cy="41" r="3.5" fill="#181b28" stroke="#67e8f9" strokeWidth="2" />
      <path
        d="M27.5 36.5 L22 42 C18.7 45.3 18.7 50.7 22 54 C25.3 57.3 30.7 57.3 34 54 L41 47 C44.3 43.7 44.3 38.3 41 35"
        stroke="url(#chn-logo-violet)"
        strokeWidth="5.2"
        strokeLinecap="round"
        transform="translate(-3,-7)"
      />
      <path
        d="M36.5 27.5 L42 22 C45.3 18.7 45.3 13.3 42 10 C38.7 6.7 33.3 6.7 30 10 L23 17 C19.7 20.3 19.7 25.7 23 29"
        stroke="url(#chn-logo-cyan)"
        strokeWidth="5.2"
        strokeLinecap="round"
        transform="translate(3,7)"
      />
    </svg>
  );
}
