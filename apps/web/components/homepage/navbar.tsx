"use client";

import Link from "next/link";
import { Button } from "../ui/button";
import { usePathname } from "next/navigation";
import ProductsDropdown from "./products-dropdown";
import { useEffect, useState } from "react";
import { GithubStarLink } from "./github-star-link";

const DOCS_URL =
  process.env.NEXT_PUBLIC_DOCS_URL || "http://localhost:3001/docs/intro";

function GithubStars() {
  const [stars, setStars] = useState<number | null>(null);

  useEffect(() => {
    fetch("https://api.github.com/repos/yashdev9274/superCli")
      .then((res) => res.json())
      .then((data) => setStars(data.stargazers_count))
      .catch(() => {});
  }, []);

  if (stars === null) return null;

  return (
    <span className="ml-1.5 text-[15px] text-[#A1A1AA]">
      [{stars >= 1000 ? `${(stars / 1000).toFixed(1)}k` : stars}]
    </span>
  );
}

const PixelLogo = () => (
  <svg
    width="108"
    height="18"
    viewBox="0 0 108 18"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className="shrink-0"
  >
    <rect x="0" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="3" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="6" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="0" y="3" width="3" height="3" fill="#71717a" />
    <rect x="0" y="6" width="3" height="3" fill="#71717a" />
    <rect x="3" y="6" width="3" height="3" fill="#71717a" />
    <rect x="6" y="6" width="3" height="3" fill="#71717a" />
    <rect x="6" y="9" width="3" height="3" fill="#52525b" />
    <rect x="0" y="12" width="3" height="3" fill="#52525b" />
    <rect x="3" y="12" width="3" height="3" fill="#52525b" />
    <rect x="6" y="12" width="3" height="3" fill="#52525b" />
    <rect x="12" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="18" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="12" y="3" width="3" height="3" fill="#71717a" />
    <rect x="18" y="3" width="3" height="3" fill="#71717a" />
    <rect x="12" y="6" width="3" height="3" fill="#71717a" />
    <rect x="18" y="6" width="3" height="3" fill="#71717a" />
    <rect x="12" y="9" width="3" height="3" fill="#52525b" />
    <rect x="18" y="9" width="3" height="3" fill="#52525b" />
    <rect x="12" y="12" width="3" height="3" fill="#52525b" />
    <rect x="15" y="12" width="3" height="3" fill="#52525b" />
    <rect x="18" y="12" width="3" height="3" fill="#52525b" />
    <rect x="24" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="27" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="30" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="36" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="39" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="42" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="48" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="51" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="54" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="62" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="65" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="68" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="74" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="77" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="80" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="86" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="89" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="92" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="98" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="101" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="104" y="0" width="3" height="3" fill="#a1a1aa" />
    <rect x="24" y="3" width="3" height="3" fill="#71717a" />
    <rect x="30" y="3" width="3" height="3" fill="#71717a" />
    <rect x="36" y="3" width="3" height="3" fill="#71717a" />
    <rect x="48" y="3" width="3" height="3" fill="#71717a" />
    <rect x="54" y="3" width="3" height="3" fill="#71717a" />
    <rect x="62" y="3" width="3" height="3" fill="#71717a" />
    <rect x="74" y="3" width="3" height="3" fill="#71717a" />
    <rect x="80" y="3" width="3" height="3" fill="#71717a" />
    <rect x="86" y="3" width="3" height="3" fill="#71717a" />
    <rect x="92" y="3" width="3" height="3" fill="#71717a" />
    <rect x="98" y="3" width="3" height="3" fill="#71717a" />
    <rect x="24" y="6" width="3" height="3" fill="#71717a" />
    <rect x="27" y="6" width="3" height="3" fill="#71717a" />
    <rect x="30" y="6" width="3" height="3" fill="#71717a" />
    <rect x="36" y="6" width="3" height="3" fill="#71717a" />
    <rect x="39" y="6" width="3" height="3" fill="#71717a" />
    <rect x="48" y="6" width="3" height="3" fill="#71717a" />
    <rect x="51" y="6" width="3" height="3" fill="#71717a" />
    <rect x="54" y="6" width="3" height="3" fill="#71717a" />
    <rect x="62" y="6" width="3" height="3" fill="#71717a" />
    <rect x="74" y="6" width="3" height="3" fill="#71717a" />
    <rect x="80" y="6" width="3" height="3" fill="#71717a" />
    <rect x="86" y="6" width="3" height="3" fill="#71717a" />
    <rect x="92" y="6" width="3" height="3" fill="#71717a" />
    <rect x="98" y="6" width="3" height="3" fill="#71717a" />
    <rect x="101" y="6" width="3" height="3" fill="#71717a" />
    <rect x="24" y="9" width="3" height="3" fill="#52525b" />
    <rect x="36" y="9" width="3" height="3" fill="#52525b" />
    <rect x="48" y="9" width="3" height="3" fill="#52525b" />
    <rect x="51" y="9" width="3" height="3" fill="#52525b" />
    <rect x="62" y="9" width="3" height="3" fill="#52525b" />
    <rect x="74" y="9" width="3" height="3" fill="#52525b" />
    <rect x="80" y="9" width="3" height="3" fill="#52525b" />
    <rect x="86" y="9" width="3" height="3" fill="#52525b" />
    <rect x="92" y="9" width="3" height="3" fill="#52525b" />
    <rect x="98" y="9" width="3" height="3" fill="#52525b" />
    <rect x="24" y="12" width="3" height="3" fill="#52525b" />
    <rect x="36" y="12" width="3" height="3" fill="#52525b" />
    <rect x="39" y="12" width="3" height="3" fill="#52525b" />
    <rect x="42" y="12" width="3" height="3" fill="#52525b" />
    <rect x="48" y="12" width="3" height="3" fill="#52525b" />
    <rect x="54" y="12" width="3" height="3" fill="#52525b" />
    <rect x="62" y="12" width="3" height="3" fill="#52525b" />
    <rect x="65" y="12" width="3" height="3" fill="#52525b" />
    <rect x="68" y="12" width="3" height="3" fill="#52525b" />
    <rect x="74" y="12" width="3" height="3" fill="#52525b" />
    <rect x="77" y="12" width="3" height="3" fill="#52525b" />
    <rect x="80" y="12" width="3" height="3" fill="#52525b" />
    <rect x="86" y="12" width="3" height="3" fill="#52525b" />
    <rect x="89" y="12" width="3" height="3" fill="#52525b" />
    <rect x="98" y="12" width="3" height="3" fill="#52525b" />
    <rect x="101" y="12" width="3" height="3" fill="#52525b" />
    <rect x="104" y="12" width="3" height="3" fill="#52525b" />
  </svg>
);

const mobileProducts = [
  {
    label: "Supercode Agent",
    description: "AI pair programmer that ships code with you",
    href: "/download",
  },
  {
    label: "Supercode Review",
    description: "Automated code review on every pull request",
    href: "/code-review",
  },
  {
    label: "Supercode Voice Agent",
    description: "Control your system with your voice",
    href: "/download",
  },
  {
    label: "Cortex SDK",
    description: "Build custom AI tooling on top of Supercode",
    href: "https://github.com/yashdev9274/superCli",
    external: true,
  },
];

const Navbar = () => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const pathname = usePathname();
  const onLandingPage = pathname === "/";

  useEffect(() => {
    const updateScrolledState = () => {
      const nextIsScrolled = window.scrollY > 24;
      setIsScrolled((currentIsScrolled) =>
        currentIsScrolled === nextIsScrolled
          ? currentIsScrolled
          : nextIsScrolled,
      );
    };

    updateScrolledState();
    window.addEventListener("scroll", updateScrolledState, { passive: true });

    return () => window.removeEventListener("scroll", updateScrolledState);
  }, []);

  useEffect(() => {
    if (menuOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [menuOpen]);

  const navItems: Array<{
    label: string;
    href: string;
    external?: boolean;
    accent?: boolean;
  }> = [
    {
      label: "GitHub",
      href: "https://github.com/yashdev9274/superCli",
      external: true,
    },
    // { label: "Partnerships", href: "/partnerships" },
    // { label: "Compare", href: "/compare" },
    { label: "Docs", href: DOCS_URL, external: true },
    { label: "Changelog", href: "/changelog" },
    { label: "Blog", href: "/blog" },
    // { label: "Waitlist", href: "/waitlist", accent: true },
  ];

  return (
    <>
      <header
        className={`fixed left-0 right-0 z-100 transition-[top] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] ${
          isScrolled
            ? "top-3"
            : onLandingPage
              ? "top-9 sm:top-10"
              : "top-0"
        }`}
      >
        <div
          className={`mx-auto border transition-[width,max-width,border-color,border-radius,background-color,box-shadow,backdrop-filter] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] ${
            isScrolled
              ? "w-[calc(100%-24px)] max-w-[1320px] rounded-2xl border-white/12 bg-background/80 shadow-[0_18px_60px_rgba(0,0,0,0.28)] backdrop-blur-xl"
              : onLandingPage
                ? "w-full max-w-none rounded-none border-transparent bg-transparent"
                : "w-full max-w-none rounded-none border-transparent bg-background/95 backdrop-blur-sm"
          }`}
        >
          <div className="relative h-[70px] flex items-center px-5 md:px-12 max-w-[1400px] mx-auto w-full">
            <div className="flex items-center gap-4 shrink-0">
              <button
                onClick={() => setMenuOpen(!menuOpen)}
                className="md:hidden relative w-8 h-8 flex items-center justify-center text-foreground/80 hover:text-foreground transition-colors after:absolute after:-inset-1.5 after:content-['']"
                aria-label={menuOpen ? "Close menu" : "Open menu"}
              >
                <div className="relative w-5 h-4">
                  <span
                    className={`absolute left-0 block w-5 h-[1.5px] bg-current rounded-full transition-[transform,top] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] ${
                      menuOpen ? "top-1/2 -translate-y-1/2 rotate-45" : "top-0"
                    }`}
                  />
                  <span
                    className={`absolute left-0 block w-5 h-[1.5px] bg-current rounded-full transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] ${
                      menuOpen
                        ? "opacity-0 translate-x-2"
                        : "top-1/2 -translate-y-1/2 opacity-100"
                    }`}
                  />
                  <span
                    className={`absolute left-0 block w-5 h-[1.5px] bg-current rounded-full transition-[transform,top] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] ${
                      menuOpen
                        ? "top-1/2 -translate-y-1/2 -rotate-45"
                        : "bottom-0"
                    }`}
                  />
                </div>
              </button>
              <Link href="/" className="flex items-center shrink-0">
                <PixelLogo />
              </Link>
            </div>

            <nav className="hidden md:flex absolute left-1/2 -translate-x-1/2 pr-16 items-center gap-8">
              <ProductsDropdown />
              {navItems.map((item) => {
                const baseClasses =
                  "relative text-[15px] font-medium text-white after:absolute after:bottom-[-3px] after:left-0 after:h-px after:w-0 after:bg-foreground after:transition-[width] after:duration-200 hover:text-foreground hover:after:w-full";

                return item.label === "GitHub" ? (
                  <GithubStarLink key={item.label} className={`${baseClasses} transition-colors ease-[cubic-bezier(0.23,1,0.32,1)]`}>
                    GitHub <GithubStars />
                  </GithubStarLink>
                ) : item.external ? (
                  <a
                    key={item.label}
                    href={item.href}
                    className={`${baseClasses} transition-colors ease-[cubic-bezier(0.23,1,0.32,1)]`}
                  >
                    {item.label}
                  </a>
                ) : (
                  <Link
                    key={item.label}
                    href={item.href}
                    className={`${baseClasses} transition-colors ease-[cubic-bezier(0.23,1,0.32,1)]`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>

            <div className="flex items-center gap-4 ml-auto">
              {/* <Link href="/download">
                <Button className="group bg-white text-black hover:bg-white/90 active:scale-[0.97] cursor-pointer transition-[transform,background-color] ease-[cubic-bezier(0.23,1,0.32,1)] rounded-lg">
                  <svg
                    className="w-4 h-4 transition-transform duration-160 ease-[cubic-bezier(0.23,1,0.32,1)]"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="7 10 12 15 17 10" />
                    <line x1="12" y1="15" x2="12" y2="3" />
                  </svg>
                  Download
                </Button>
              </Link> */}
              <a
                href="https://supercodeai.vercel.app/dashboard"
                target="_blank"
                rel="noopener noreferrer"
                className="group hidden md:inline-flex items-center gap-1.5 h-9 px-4 rounded-lg text-[13px] font-medium bg-white text-black hover:bg-white/90 transition-[transform,background-color,border-color] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97]"
              >
                Supercode Review
                <kbd className="inline-flex h-4 min-w-4 items-center justify-center rounded border border-black/15 bg-black/5 px-1 font-mono text-[10px] font-medium text-black/60">
                  S
                </kbd>
                <svg
                  className="w-3.5 h-3.5 transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M7 7h10v10" />
                  <path d="M17 7 7 17" />
                </svg>
              </a>
            </div>
          </div>
        </div>

        <div
          className={`fixed inset-0 z-40 transition-[top,opacity] duration-400 ease-[cubic-bezier(0.23,1,0.32,1)] ${
            isScrolled
              ? "top-[82px]"
              : onLandingPage
                ? "top-[106px] sm:top-[110px]"
                : "top-[70px]"
          } ${
            menuOpen
              ? "opacity-100 pointer-events-auto"
              : "opacity-0 pointer-events-none"
          }`}
        >
          <div className="absolute inset-0 bg-background/70 backdrop-blur-xl" />

          <nav className="relative z-10 flex flex-col items-center justify-center h-full px-6">
            <div className="w-full max-w-sm space-y-1">
              <div
                className={`transition-[opacity,transform] duration-400 ease-[cubic-bezier(0.23,1,0.32,1)] ${
                  menuOpen
                    ? "opacity-100 translate-y-0"
                    : "opacity-0 translate-y-4"
                }`}
                style={{ transitionDelay: menuOpen ? "0ms" : "0ms" }}
              >
                <div className="px-5 py-2">
                  <span className="text-sm uppercase tracking-tight font-medium text-muted-foreground">
                    Products
                  </span>
                </div>
              </div>

              {mobileProducts.map((item, i) => (
                <div
                  key={item.label}
                  className={`transition-[opacity,transform] duration-400 ease-[cubic-bezier(0.23,1,0.32,1)] ${
                    menuOpen
                      ? "opacity-100 translate-y-0"
                      : "opacity-0 translate-y-4"
                  }`}
                  style={{
                    transitionDelay: menuOpen ? `${(i + 1) * 60}ms` : "0ms",
                  }}
                >
                  {item.external ? (
                    <a
                      href={item.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-3 px-5 py-3 rounded-xl text-[15px] text-foreground/80 hover:text-foreground hover:bg-accent/30 transition-[background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]"
                    >
                      <span className="text-primary/60 text-sm w-5">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      <div>
                        <div>{item.label}</div>
                        <div className="text-xs text-muted-foreground/50 mt-0.5">
                          {item.description}
                        </div>
                      </div>
                      <span className="ml-auto text-muted-foreground/40 text-sm">
                        ↗
                      </span>
                    </a>
                  ) : (
                    <Link
                      href={item.href}
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-3 px-5 py-3 rounded-xl text-[15px] text-foreground/80 hover:text-foreground hover:bg-accent/30 transition-[background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]"
                    >
                      <span className="text-primary/60 text-sm w-5">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      <div>
                        <div>{item.label}</div>
                        <div className="text-xs text-muted-foreground/50 mt-0.5">
                          {item.description}
                        </div>
                      </div>
                    </Link>
                  )}
                </div>
              ))}

              <div
                className={`my-2 mx-5 h-px bg-white/6 transition-opacity duration-300 ${
                  menuOpen ? "opacity-100" : "opacity-0"
                }`}
                style={{ transitionDelay: menuOpen ? "300ms" : "0ms" }}
              />

              {navItems.map((item, i) => (
                <div
                  key={item.label}
                  className={`transition-[opacity,transform] duration-400 ease-[cubic-bezier(0.23,1,0.32,1)] ${
                    menuOpen
                      ? "opacity-100 translate-y-0"
                      : "opacity-0 translate-y-4"
                  }`}
                  style={{
                    transitionDelay: menuOpen
                      ? `${(mobileProducts.length + i + 1) * 60}ms`
                      : "0ms",
                  }}
                >
                  {item.label === "GitHub" ? (
                    <GithubStarLink
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-3 px-5 py-4 rounded-xl text-[17px] text-foreground/80 hover:text-foreground hover:bg-accent/30 transition-[background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]"
                    >
                      <span className="text-primary/60 text-sm w-5">{String(i + 1).padStart(2, "0")}</span>
                      GitHub
                      <span className="ml-auto text-muted-foreground/40 text-sm">↗</span>
                    </GithubStarLink>
                  ) : item.external ? (
                    <a
                      href={item.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setMenuOpen(false)}
                      className="flex items-center gap-3 px-5 py-4 rounded-xl text-[17px] text-foreground/80 hover:text-foreground hover:bg-accent/30 transition-[background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]"
                    >
                      <span className="text-primary/60 text-sm w-5">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      {item.label}
                      <span className="ml-auto text-muted-foreground/40 text-sm">
                        ↗
                      </span>
                    </a>
                  ) : (
                    <Link
                      href={item.href}
                      onClick={() => setMenuOpen(false)}
                      className={`flex items-center gap-3 px-5 py-4 rounded-xl text-[17px] transition-[background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] ${
                        item.accent
                          ? "text-primary bg-primary/5 hover:bg-primary/10"
                          : "text-foreground/80 hover:text-foreground hover:bg-accent/30"
                      }`}
                    >
                      <span className="text-primary/60 text-sm w-5">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      {item.label}
                    </Link>
                  )}
                </div>
              ))}
            </div>
          </nav>
        </div>
      </header>

      {/* <div className="fixed top-[114px] left-0 right-0 z-50 flex items-center justify-center px-4">
      <div className="flex items-center gap-2 px-4 py-2.5 rounded-full bg-amber-500/10 border border-amber-500/20 text-amber-400 text-[13px] font-mono animate-in fade-in slide-in-from-top-2 duration-500">
        <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse shrink-0" />
        <span>
          Unexpected spike in user growth &amp; Opus usage — Opus is temporarily down.
          We&apos;re working on it. Use{" "}
          <span className="text-amber-300 font-semibold">frontier open models</span> through Concentrate AI in the
          meantime.
        </span>
      </div>
    </div> */}
    </>
  );
};

export default Navbar;
