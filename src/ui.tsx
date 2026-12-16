import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";

export function BrandEmblem({ size = 24 }: { size?: number }) {
  const gradId = useId();
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className="brand-emblem"
    >
      <path
        d="M22.8 5.2A11.5 11.5 0 1 0 26.8 22.5 9.2 9.2 0 0 1 22.8 5.2Z"
        fill="currentColor"
        fillOpacity="0.22"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M17.5 9.6C17.5 9.6 13.3 14.9 13.3 17.8A4.2 4.2 0 0 0 21.7 17.8C21.7 14.9 17.5 9.6 17.5 9.6Z"
        fill={`url(#${gradId})`}
        stroke="currentColor"
        strokeWidth="1.35"
      />
      <defs>
        <linearGradient
          id={gradId}
          x1="13.3"
          y1="10"
          x2="21.7"
          y2="22"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#65e6b3" stopOpacity="0.85" />
          <stop offset="0.52" stopColor="#63cbff" stopOpacity="0.85" />
          <stop offset="1" stopColor="#d4a6eb" stopOpacity="0.9" />
        </linearGradient>
      </defs>
    </svg>
  );
}
export function Modal({
  title,
  subtitle,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const el = ref.current;
    el?.showModal();
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      el?.close();
      document.body.style.overflow = previous;
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={`modal ${wide ? "modal-wide" : ""}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="modal-inner">
        <header className="modal-header">
          <div>
            <h2 id={titleId}>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button
            className="icon-button"
            aria-label="关闭对话框"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </dialog>
  );
}
export function ErrorMessage({ message }: { message: string }) {
  return message ? (
    <p role="alert" className="error-message">
      {message}
    </p>
  ) : null;
}
export function Avatar({
  name,
  anonymous = false,
  index = 0,
  src,
}: {
  name: string;
  anonymous?: boolean;
  index?: number;
  src?: string | null;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  return (
    <span className={`avatar avatar-${index % 4}`}>
      {anonymous ? (
        <BrandEmblem size={17} />
      ) : src && src !== failedSrc ? (
        <img
          src={src}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setFailedSrc(src)}
        />
      ) : (
        Array.from(name)[0]
      )}
    </span>
  );
}
