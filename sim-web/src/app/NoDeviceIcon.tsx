/**
 * No device on the cable end now (its device was taken off): a device outline with a slash, in
 * grey, beside the end's name; `title` says so on hover ("No device now · result kept"). The same
 * in the app, the simulator and the portal (keep the copies alike).
 */
export function NoDeviceIcon({ title, size = 16, className = '' }: { title: string; size?: number; className?: string }) {
  return (
    <svg
      role="img"
      aria-label={title}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`inline-block shrink-0 text-gray-600 dark:text-gray-300 ${className}`}
    >
      <title>{title}</title>
      <rect x="7" y="9" width="10" height="12" rx="2" />
      <path d="M9 9V6.5a3 3 0 0 1 6 0V9" />
      <path d="M4 4l16 16" />
    </svg>
  );
}
