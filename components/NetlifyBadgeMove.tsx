"use client";

import { useState } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";

export default function NetlifyBadgeMove() {
  const [side, setSide] = useState<"left" | "right">("right");
  const nextSide = side === "right" ? "left" : "right";
  const Arrow = nextSide === "left" ? ArrowLeft : ArrowRight;
  const label = `Move Netlify badge to the ${nextSide}`;

  return (
    <button
      type="button"
      className="netlify-badge-move h-11 w-11 items-center justify-center rounded-xl border border-primary-500/50 bg-primary-900 text-primary-100 hover:bg-primary-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-300"
      data-side={side}
      onClick={() => setSide(nextSide)}
      aria-label={label}
      title={label}
    >
      <Arrow size={18} aria-hidden="true" />
    </button>
  );
}
