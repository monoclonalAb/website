// Load only the page the reader pauses on. A fresh frame for each link keeps
// switching previews out of the browser's Back history.
"use strict";

(async () => {
  const hero = document.querySelector(".hero");
  const enabled = matchMedia(
    "screen and (min-width: 600px) and (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference) and (forced-colors: none)",
  );
  // Land the masthead links on the open alphabet, not behind the curtain.
  window.addEventListener(
    "pagereveal",
    (event) => {
      if (!event.viewTransition) return;
      for (const animation of hero.getAnimations({ subtree: true })) {
        animation.finish();
      }
    },
    { once: true },
  );

  // The pointer can be previewing a different link from the one opened
  // with Enter, or the next preview may still be loading.
  window.addEventListener("pageswap", (event) => {
    if (!event.viewTransition) return;
    const frame = hero.querySelector(".preview.ready");
    if (frame) {
      frame.style.viewTransitionName =
        frame.src === event.activation?.entry?.url ? "" : "none";
    }
  });

  const opening = document.querySelector(".curtain").getAnimations();
  await Promise.allSettled(opening.map((animation) => animation.finished));

  let active, pending, timer;

  const fadeOut = (old) => {
    if (!old) return;
    old.classList.remove("ready");
    const fades = old.getAnimations().map((fade) => fade.finished);
    Promise.allSettled(fades).then(() => old.remove());
  };

  const show = (link) => {
    if (!enabled.matches) link = null;
    if (link === active) return;
    active = link;
    clearTimeout(timer);
    pending?.remove();
    pending = null;

    const old = hero.querySelector(".preview.ready");
    if (!link) return fadeOut(old);
    if (old?.src === link.href) return;
    const frame = document.createElement("iframe");
    pending = frame;
    frame.className = "preview";
    frame.inert = true;
    frame.src = link.href;
    frame.onload = () => {
      if (frame !== pending) return;
      const page = frame.contentDocument;
      if (!page?.querySelector("main")) return show(null);
      page.documentElement.style.overflow = "hidden";
      // Keep Home's split and waves. Leave room for its words to land.
      page.documentElement.style.colorScheme = "normal";
      page.body.style.background = "transparent";
      for (const wave of page.querySelectorAll(".waves")) wave.hidden = true;
      for (const word of page.querySelectorAll(".masthead, .main h1")) {
        word.style.visibility = "hidden";
      }
      pending = null;
      frame.classList.add("ready");
      fadeOut(old);
    };
    timer = setTimeout(() => hero.append(frame), old ? 0 : 24);
  };

  const resting = () => hero.querySelector("a.link:focus-visible, a.link:hover");
  for (const link of hero.querySelectorAll("a.link")) {
    // Give the next link a chance to take over before restoring Home.
    const leave = () => {
      requestAnimationFrame(() => {
        if (active === link) show(resting());
      });
    };
    link.addEventListener("pointerenter", (event) => {
      if (event.pointerType !== "touch") show(link);
    });
    link.addEventListener("pointerleave", leave);
    link.addEventListener("focus", () => {
      if (link.matches(":focus-visible")) show(link);
    });
    link.addEventListener("blur", leave);
  }

  show(resting());
  enabled.addEventListener("change", () => show(null));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") show(null);
  });
})();
