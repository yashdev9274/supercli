import { ArrowDown, ArrowUpRight } from "lucide-react"

import styles from "@/app/(landing)/nova-landing.module.css"
import { GithubStarLink } from "./github-star-link"

export default function HeroSection() {
  return (
    <section className={styles.hero} aria-labelledby="hero-title">
      <div className={styles.heroMedia} aria-hidden="true">
        <video
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
          poster="/homepage/nova-hero-poster.jpg"
        >
          <source src="/homepage/nova-hero.mp4" type="video/mp4" />
        </video>
      </div>
      <div className={styles.heroShade} />
      <div className={styles.heroContent}>
        <a href="#agents" className={styles.announcement}>
          <span>YOUR AGENTS. YOUR WORKSPACE.</span> Bring your coding
          subscriptions <ArrowUpRight size={14} />
        </a>
        <h1 id="hero-title">
          Your next idea.
          <br />
          <span>Already in motion.</span>
        </h1>
        <p>
          Meet Nova, your AI engineering workspace.
          <br />
          Bring your agents. Keep your context. Build what’s next.
        </p>
        <div className={styles.heroActions}>
          <a
            className={styles.primaryButton}
            href="https://nova.supercodeai.tech"
          >
            <span className="inline-flex items-center gap-2">
              Start building
              <kbd className="inline-flex h-4 min-w-4 items-center justify-center rounded border border-black/20 bg-black/5 px-1 font-mono text-[10px] font-medium text-black/50">
                N
              </kbd>
            </span>
            <ArrowUpRight size={17} />
          </a>
          <GithubStarLink
            className={styles.secondaryButton}
          >
            <span className="inline-flex items-center gap-2">
              Explore on GitHub
              <kbd className="inline-flex h-4 min-w-4 items-center justify-center rounded border border-white/25 bg-white/10 px-1 font-mono text-[10px] font-medium text-white/60">
                G
              </kbd>
            </span>
            <ArrowUpRight size={16} />
          </GithubStarLink>
        </div>
      </div>
      <div className={styles.heroBottom}>
        <a href="#workspace">
          MEET YOUR WORKSPACE <ArrowDown size={14} />
        </a>
      </div>
    </section>
  )
}
