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

  const opening = document.querySelector(".curtain").getAnimations();
  await Promise.allSettled(opening.map((animation) => animation.finished));

  let preview, timer;

  const hide = () => {
    clearTimeout(timer);
    if (!preview) return;
    const old = preview;
    preview = null;
    old.classList.remove("ready");
    const fades = old.getAnimations().map((fade) => fade.finished);
    Promise.allSettled(fades).then(() => old.remove());
  };

  const show = (link) => {
    if (!enabled.matches || preview?.src === link.href) return;
    hide();
    const frame = document.createElement("iframe");
    preview = frame;
    frame.className = "preview";
    frame.inert = true;
    frame.src = link.href;
    frame.onload = () => {
      if (frame !== preview) return;
      if (!frame.contentDocument?.querySelector("main")) return hide();
      frame.contentDocument.documentElement.style.scrollbarWidth = "none";
      frame.classList.add("ready");
    };
    // Start the next page as the last fades, without flashing the alphabet.
    const pause = hero.querySelector(".preview") ? 0 : 140;
    timer = setTimeout(() => hero.append(frame), pause);
  };

  for (const link of hero.querySelectorAll("a.link")) {
    const leave = () => {
      if (preview?.src === link.href) hide();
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

  const resting = hero.querySelector("a.link:focus-visible, a.link:hover");
  if (resting) show(resting);
  enabled.addEventListener("change", hide);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hide();
  });
})();
