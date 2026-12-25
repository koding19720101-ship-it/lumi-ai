interface LumiLogoProps {
  size?: number;
  className?: string;
}

export function LumiLogo({ size = 28, className = '' }: LumiLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="36" height="36" rx="10" fill="#EA580C" />
      <circle cx="18" cy="18" r="7.5" stroke="#FFFCFA" strokeWidth="2.4" />
      <path
        d="M18 6.5V10M18 26V29.5M6.5 18H10M26 18H29.5M9.87 9.87L12.34 12.34M23.66 23.66L26.13 26.13M26.13 9.87L23.66 12.34M12.34 23.66L9.87 26.13"
        stroke="#FFFCFA"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <circle cx="18" cy="18" r="2.75" fill="#FFEDD5" />
    </svg>
  );
}
