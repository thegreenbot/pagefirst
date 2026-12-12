import Link from "next/link";

/**
 * Editor wordmark. Defaults to `/library`, which the app host redirects to `/`
 * and a single-host deploy serves as the page list.
 */
export function BrandLink({ href = "/library", className = "", prefetch }: { href?: string; className?: string; prefetch?: boolean }) {
  return (
    <Link
      href={href}
      prefetch={prefetch}
      className={`inline-flex shrink-0 items-center gap-2 text-ink ${className}`.trim()}
    >
      {/* Transparent mark so the paper background shows through the cutout "1". */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/brand/mark.png"
        alt=""
        width={28}
        height={28}
        className="h-7 w-7"
        decoding="async"
      />
      <span className="font-serif text-lg tracking-tight">pagefirst</span>
    </Link>
  );
}
