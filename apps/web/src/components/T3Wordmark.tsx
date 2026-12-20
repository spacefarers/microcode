import type { SVGProps } from "react";

// microcode: the Microcode glyph ("µ" and a block cursor), drawn by scripts/fork/brand/mark.ts.
// Callers pair it with a "Code" label, which reads as µCode. The box spans the x-height, so the
// label's baseline lines up; the µ's stem hangs below it like a descender.
export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="0 0 60 37" overflow="visible" xmlns="http://www.w3.org/2000/svg">
      <path
        d="M0 0H9V51H0ZM26 0H35V37H26ZM9 19.5A8.5 8.5 0 0 0 26 19.5H35A17.5 17.5 0 0 1 0 19.5ZM26 30H39V37H26ZM46 0H60V37H46Z"
        fill="currentColor"
      />
    </svg>
  );
}
