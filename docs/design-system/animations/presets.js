/**
 * =============================================================================
 * GSAP ANIMATION PRESETS
 * =============================================================================
 *
 * Standardised animation presets for use across all projects.
 * Foundation: GSAP v3 — https://gsap.com/docs/v3/
 *
 * Each preset is a plain object with { from, to, duration, ease } properties
 * designed to be spread into gsap.fromTo() calls.
 *
 * Usage:
 *   import { ENTRANCE, EXIT, HOVER, applyPreset } from "./presets";
 *   gsap.fromTo(element, ENTRANCE.fadeIn.from, ENTRANCE.fadeIn.to);
 *   // — or —
 *   applyPreset(element, "fadeIn");
 *
 * IMPORTANT: All presets respect prefers-reduced-motion via the
 * getReducedMotionDuration() helper. Use applyPreset() for automatic handling.
 * =============================================================================
 */

// ---------------------------------------------------------------------------
// Reduced motion helper
// ---------------------------------------------------------------------------

function prefersReducedMotion() {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function getReducedMotionDuration(normalDuration) {
  return prefersReducedMotion() ? 0 : normalDuration;
}

// ---------------------------------------------------------------------------
// ENTRANCE PRESETS — elements appearing on screen
// ---------------------------------------------------------------------------

export const ENTRANCE = {
  fadeIn: {
    from: { opacity: 0 },
    to: { opacity: 1, duration: 0.3, ease: "power2.out" },
  },

  slideInUp: {
    from: { y: 24, opacity: 0 },
    to: { y: 0, opacity: 1, duration: 0.4, ease: "power2.out" },
  },

  slideInDown: {
    from: { y: -24, opacity: 0 },
    to: { y: 0, opacity: 1, duration: 0.4, ease: "power2.out" },
  },

  slideInLeft: {
    from: { x: -24, opacity: 0 },
    to: { x: 0, opacity: 1, duration: 0.4, ease: "power2.out" },
  },

  slideInRight: {
    from: { x: 24, opacity: 0 },
    to: { x: 0, opacity: 1, duration: 0.4, ease: "power2.out" },
  },

  scaleIn: {
    from: { scale: 0.95, opacity: 0 },
    to: { scale: 1, opacity: 1, duration: 0.3, ease: "back.out(1.7)" },
  },

  expandIn: {
    from: { scaleY: 0, opacity: 0, transformOrigin: "top" },
    to: { scaleY: 1, opacity: 1, duration: 0.3, ease: "power2.out" },
  },
};

// ---------------------------------------------------------------------------
// EXIT PRESETS — elements leaving the screen
// ---------------------------------------------------------------------------

export const EXIT = {
  fadeOut: {
    from: { opacity: 1 },
    to: { opacity: 0, duration: 0.2, ease: "power2.in" },
  },

  slideOutUp: {
    from: { y: 0, opacity: 1 },
    to: { y: -24, opacity: 0, duration: 0.3, ease: "power2.in" },
  },

  slideOutDown: {
    from: { y: 0, opacity: 1 },
    to: { y: 24, opacity: 0, duration: 0.3, ease: "power2.in" },
  },

  slideOutLeft: {
    from: { x: 0, opacity: 1 },
    to: { x: -24, opacity: 0, duration: 0.3, ease: "power2.in" },
  },

  slideOutRight: {
    from: { x: 0, opacity: 1 },
    to: { x: 24, opacity: 0, duration: 0.3, ease: "power2.in" },
  },

  scaleOut: {
    from: { scale: 1, opacity: 1 },
    to: { scale: 0.95, opacity: 0, duration: 0.2, ease: "power2.in" },
  },
};

// ---------------------------------------------------------------------------
// HOVER / INTERACTION PRESETS
// ---------------------------------------------------------------------------

export const HOVER = {
  lift: {
    to: { y: -4, duration: 0.2, ease: "power2.out" },
    reset: { y: 0, duration: 0.2, ease: "power2.out" },
  },

  press: {
    to: { scale: 0.97, duration: 0.1, ease: "power2.out" },
    reset: { scale: 1, duration: 0.1, ease: "power2.out" },
  },

  glow: {
    // Brand grass-green (#3DC683) glow — use on brand-colored elements
    to: {
      boxShadow: "0 0 20px 4px rgba(61, 198, 131, 0.35)",
      duration: 0.2,
      ease: "power2.out",
    },
    reset: {
      boxShadow: "0 0 0px 0px rgba(61, 198, 131, 0)",
      duration: 0.2,
      ease: "power2.out",
    },
  },
};

// ---------------------------------------------------------------------------
// SCROLL-TRIGGERED PRESETS (use with ScrollTrigger — see scroll-triggers.js)
// ---------------------------------------------------------------------------

export const SCROLL = {
  revealUp: {
    from: { y: 40, opacity: 0 },
    to: { y: 0, opacity: 1, duration: 0.6, ease: "power2.out" },
    trigger: { start: "top 85%", toggleActions: "play none none none" },
  },

  revealLeft: {
    from: { x: -40, opacity: 0 },
    to: { x: 0, opacity: 1, duration: 0.6, ease: "power2.out" },
    trigger: { start: "top 85%", toggleActions: "play none none none" },
  },

  revealRight: {
    from: { x: 40, opacity: 0 },
    to: { x: 0, opacity: 1, duration: 0.6, ease: "power2.out" },
    trigger: { start: "top 85%", toggleActions: "play none none none" },
  },

  parallax: {
    from: { y: 0 },
    to: { y: -50 },
    trigger: { start: "top bottom", end: "bottom top", scrub: true },
  },

  staggerReveal: {
    from: { y: 30, opacity: 0 },
    to: { y: 0, opacity: 1, duration: 0.5, ease: "power2.out", stagger: 0.08 },
    trigger: { start: "top 85%", toggleActions: "play none none none" },
  },
};

// ---------------------------------------------------------------------------
// LOGO REVEAL — timeline factory
// ---------------------------------------------------------------------------

/**
 * Creates a GSAP timeline that reveals a logo with icon + wordmark.
 *
 * Expected DOM structure:
 *   <div class="logo">
 *     <span class="logo-icon">...</span>
 *     <span class="logo-wordmark">...</span>
 *   </div>
 *
 * @param {object} gsap - The gsap instance
 * @param {object} [options] - Override defaults
 * @returns {gsap.core.Timeline}
 */
export function createLogoReveal(gsap, options = {}) {
  const defaults = {
    iconSelector: ".logo-icon",
    wordmarkSelector: ".logo-wordmark",
    delay: 0.2,
    iconDuration: 0.5,
    wordmarkDuration: 0.4,
  };
  const config = { ...defaults, ...options };

  const tl = gsap.timeline({ delay: config.delay });

  if (prefersReducedMotion()) {
    // Instant reveal — no motion
    tl.set(config.iconSelector, { opacity: 1, scale: 1 });
    tl.set(config.wordmarkSelector, { opacity: 1, x: 0 });
    return tl;
  }

  tl.from(config.iconSelector, {
    scale: 0,
    opacity: 0,
    duration: config.iconDuration,
    ease: "back.out(1.7)",
  }).from(
    config.wordmarkSelector,
    {
      x: -12,
      opacity: 0,
      duration: config.wordmarkDuration,
      ease: "power2.out",
    },
    "-=0.1"
  );

  return tl;
}

// ---------------------------------------------------------------------------
// HELPER — apply a named preset to a target
// ---------------------------------------------------------------------------

/**
 * Apply a preset animation to a target element.
 * Automatically handles reduced motion.
 *
 * @param {object} gsap - The gsap instance
 * @param {string|Element} target - GSAP target (selector or element)
 * @param {string} presetName - Name from ENTRANCE, EXIT, or SCROLL (e.g. "fadeIn", "slideOutUp")
 * @param {object} [overrides] - Properties to override in the preset's `to` object
 * @returns {gsap.core.Tween}
 */
export function applyPreset(gsap, target, presetName, overrides = {}) {
  // Search all categories for the preset
  const categories = [ENTRANCE, EXIT, SCROLL];
  let preset = null;

  for (const category of categories) {
    if (category[presetName]) {
      preset = category[presetName];
      break;
    }
  }

  if (!preset) {
    console.warn(`[design-system] Unknown animation preset: "${presetName}"`);
    return null;
  }

  const duration = getReducedMotionDuration(preset.to.duration || 0.3);
  const toProps = { ...preset.to, ...overrides, duration };

  if (preset.from) {
    return gsap.fromTo(target, { ...preset.from }, toProps);
  }
  return gsap.to(target, toProps);
}

// ===========================================================================
// CASE-STUDY MOTION — three sanctioned additions for the case-study system.
//
// These cover the only motion the case-study templates need that the object
// presets above can't express: a number count-up, an SVG stroke draw
// (the DrawSVG-free showpiece), and a true height-auto expand for SkimBlocks.
//
// Each animates a property outside the transform/opacity contract
// (text value · stroke-dashoffset · height) and is a documented exception —
// keep their use to the spots the spec calls out. All three degrade to the
// final/resting state under prefers-reduced-motion.
// ===========================================================================

/**
 * countUp — animate a number from `from` to `to`, writing it into an element's
 * text. The caller fires this when the element scrolls into view (BigNumber
 * uses ScrollTrigger / IntersectionObserver). Reduced motion → final value.
 *
 * @param {object} gsap
 * @param {string|Element} target - element whose textContent receives the number
 * @param {object} [options] - { from, to, duration, ease, decimals, prefix, suffix, format }
 * @returns {gsap.core.Tween|null}
 */
export function countUp(gsap, target, options = {}) {
  const config = {
    from: 0,
    to: 100,
    duration: 1, // 1000ms — motion token `slowest`
    ease: "power2.out",
    decimals: 0,
    prefix: "",
    suffix: "",
    format: null, // optional (value) => string, overrides prefix/suffix/decimals
    ...options,
  };

  const el =
    typeof target === "string" ? document.querySelector(target) : target;
  if (!el) return null;

  const render = (val) => {
    if (config.format) {
      el.textContent = config.format(val);
      return;
    }
    const num =
      config.decimals > 0
        ? Number(val).toFixed(config.decimals)
        : String(Math.round(val));
    el.textContent = `${config.prefix}${num}${config.suffix}`;
  };

  if (prefersReducedMotion()) {
    render(config.to);
    return null;
  }

  const state = { val: config.from };
  render(config.from);
  return gsap.to(state, {
    val: config.to,
    duration: config.duration,
    ease: config.ease,
    onUpdate: () => render(state.val),
  });
}

/**
 * strokeDraw — draw an SVG stroke by tweening stroke-dashoffset to 0. The
 * DrawSVG-free showpiece (decision-log options→outcome line; venture-arc
 * TimelineSpine when passed a scrubbing scrollTrigger). Reduced motion →
 * rendered fully drawn, no tween.
 *
 * @param {object} gsap
 * @param {string|Element|Element[]} target - SVG path(s) with getTotalLength()
 * @param {object} [options] - { duration, ease, delay, scrollTrigger }
 * @returns {gsap.core.Tween|null}
 */
export function strokeDraw(gsap, target, options = {}) {
  const config = {
    duration: 0.6, // 600ms — matches the SCROLL reveal presets
    ease: "power2.out",
    delay: 0,
    scrollTrigger: null, // pass a ScrollTrigger config (e.g. { scrub: true }) to scrub-link
    ...options,
  };

  let els;
  if (typeof target === "string") {
    els = Array.from(document.querySelectorAll(target));
  } else if (Array.isArray(target)) {
    els = target;
  } else {
    els = [target];
  }
  els = els.filter(Boolean);
  if (!els.length) return null;

  const reduce = prefersReducedMotion();
  els.forEach((el) => {
    const len =
      typeof el.getTotalLength === "function" ? el.getTotalLength() : 0;
    el.style.strokeDasharray = `${len}`;
    el.style.strokeDashoffset = reduce ? "0" : `${len}`;
  });

  if (reduce) return null;

  const tween = {
    strokeDashoffset: 0,
    duration: config.duration,
    ease: config.ease,
    delay: config.delay,
  };
  if (config.scrollTrigger) tween.scrollTrigger = config.scrollTrigger;
  return gsap.to(els, tween);
}

/**
 * skimExpand — open/close a panel with a true height-auto tween (the sanctioned
 * height exception for SkimBlocks). Measures the natural height, animates
 * height + the inner content's opacity/offset, and restores `height: auto`
 * after opening so embedded media never clips. Reduced motion → instant toggle.
 *
 * @param {object} gsap
 * @param {string|Element} panel - the collapsible wrapper (height is animated)
 * @param {boolean} open - target state
 * @param {object} [options] - { duration, ease, easeClose, inner }
 * @returns {gsap.core.Timeline|null}
 */
export function skimExpand(gsap, panel, open, options = {}) {
  const config = {
    duration: 0.4, // 400ms — spec expand band, snapped to a single value
    ease: "power2.out", // ease-out opening
    easeClose: "power2.in", // ease-in closing
    inner: null, // inner content element for the opacity/offset shift
    ...options,
  };

  const el = typeof panel === "string" ? document.querySelector(panel) : panel;
  if (!el) return null;
  const inner = config.inner || el.firstElementChild || el;

  if (prefersReducedMotion()) {
    gsap.set(el, {
      height: open ? "auto" : 0,
      overflow: open ? "visible" : "hidden",
    });
    gsap.set(inner, { opacity: open ? 1 : 0, y: 0 });
    el.setAttribute("data-state", open ? "open" : "closed");
    return null;
  }

  if (open) {
    gsap.set(el, { display: "block", overflow: "hidden", height: "auto" });
    const target = el.offsetHeight;
    const tl = gsap.timeline({
      onComplete: () => {
        el.style.height = "auto"; // let embedded media reflow without clipping
        el.style.overflow = "visible";
        el.setAttribute("data-state", "open");
      },
    });
    tl.fromTo(
      el,
      { height: 0 },
      { height: target, duration: config.duration, ease: config.ease },
      0
    ).fromTo(
      inner,
      { opacity: 0, y: -8 },
      { opacity: 1, y: 0, duration: config.duration, ease: config.ease },
      0
    );
    return tl;
  }

  const start = el.offsetHeight;
  gsap.set(el, { overflow: "hidden", height: start });
  const tl = gsap.timeline({
    onComplete: () => {
      el.style.overflow = "hidden";
      el.setAttribute("data-state", "closed");
    },
  });
  tl.to(
    inner,
    {
      opacity: 0,
      y: -8,
      duration: config.duration * 0.6,
      ease: config.easeClose,
    },
    0
  ).to(
    el,
    { height: 0, duration: config.duration, ease: config.easeClose },
    0
  );
  return tl;
}
