export function CofferMark({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 256 256"
      className={className}
      aria-hidden="true"
    >
      <path
        fill="currentColor"
        d="M 193.05 62.95 A 92 92 0 1 0 193.05 193.05 L 164.77 164.77 A 52 52 0 1 1 164.77 91.23 Z"
      />
      <circle cx="128" cy="128" r="22" fill="currentColor" />
    </svg>
  );
}
