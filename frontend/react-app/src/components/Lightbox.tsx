import React, { useEffect } from "react";
import { createPortal } from "react-dom";

type Props = {
  open: boolean;
  src: string;
  alt?: string;
  onClose: () => void;
};

export default function Lightbox({ open, src, alt = "", onClose }: Props) {
  /* ----- inline body scroll lock (handles iOS properly) ----- */
  useEffect(() => {
    if (!open) return;

    const body = document.body;
    const scrollY =
      window.scrollY ||
      document.documentElement.scrollTop ||
      0;

    const prev = {
      position: body.style.position,
      top: body.style.top,
      left: body.style.left,
      right: body.style.right,
      width: body.style.width,
      overflow: body.style.overflow,
    };

    // lock the page underneath
    body.style.position = "fixed";
    body.style.top = `-${scrollY}px`;
    body.style.left = "0";
    body.style.right = "0";
    body.style.width = "100%";
    body.style.overflow = "hidden";
    body.classList.add("no-scroll"); // harmless if you don't use it elsewhere

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);

    return () => {
      window.removeEventListener("keydown", onKey);
      body.classList.remove("no-scroll");
      body.style.position = prev.position;
      body.style.top = prev.top;
      body.style.left = prev.left;
      body.style.right = prev.right;
      body.style.width = prev.width;
      body.style.overflow = prev.overflow;
      // restore scroll position
      window.scrollTo(0, scrollY);
    };
  }, [open, onClose]);

  if (!open) return null;

  const node = (
    <div
      className="lightbox"
      role="dialog"
      aria-modal="true"
      aria-label="Media viewer"
      onClick={onClose}
    >
      <button className="lightbox__close" aria-label="Close" onClick={onClose}>
        ✕
      </button>

      {/* Stop backdrop-click closing when interacting with content */}
      <div className="lightbox__scroller" onClick={(e) => e.stopPropagation()}>
        <div className="lightbox__content">
          <img className="lightbox__img" src={src} alt={alt} />
        </div>
      </div>
    </div>
  );

  return createPortal(node, document.body);
}
